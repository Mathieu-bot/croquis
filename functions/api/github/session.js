// POST /api/github/session: browser sign-in, silent migration, repository choice, short-lived
// repository token and sign-out. The browser never receives a long-lived GitHub token (D6, F8).
import { sameOrigin, readJson } from "../../_lib/http.js";
import { ensureSchema, allow } from "../../_lib/db.js";
import { signTicket } from "../../_lib/ticket.js";
import { CLIENT_ID, installationToken } from "../../_lib/github-app.js";
import { createUserRequest, findDrawingsRepo } from "../../_lib/github-repos.js";
import {
  SESSION_COOKIE, SETUP_COOKIE, sessionCookie, setupCookie, clearCookie, parseCookies,
  createSession, getSession, touchSession, removeSession, removeSessionByHash, signSetup, readSetup,
} from "../../_lib/github-session.js";

const GITHUB_API = "https://api.github.com";
const GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token";
const APP_BOT_NAME = "skizz-app[bot]";
const TOKENS_PER_WINDOW = 60;
const WINDOW_MS = 10 * 60 * 1000;

class HttpError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

function json(status, body, cookies = []) {
  const headers = new Headers({ "Content-Type": "application/json", "Cache-Control": "no-store" });
  for (const value of cookies) headers.append("Set-Cookie", value);
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers });
}

const configured = (env) =>
  Boolean(env?.DB && env.GITHUB_CLIENT_SECRET && env.GITHUB_APP_PRIVATE_KEY && env.TICKET_SECRET && env.GITHUB_COMMIT_NAME && env.GITHUB_COMMIT_EMAIL);

async function exchangeOAuth(env, grant) {
  let res;
  try {
    res = await fetch(GITHUB_TOKEN_URL, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", "User-Agent": "skizz" },
      body: JSON.stringify({ client_id: CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, ...grant }),
    });
  } catch {
    throw new HttpError(502, "github_unreachable");
  }
  let data;
  try { data = await res.json(); }
  catch { throw new HttpError(502, "github_unreachable"); }
  if (typeof data?.access_token !== "string" || !data.access_token) {
    throw new HttpError(401, typeof data?.error === "string" ? data.error : "exchange_failed");
  }
  return data.access_token;
}

const githubFailure = (err) => {
  if ([401, 403, 404, 422].includes(err?.status)) throw new HttpError(401, "github_auth_failed");
  throw new HttpError(502, "github_unreachable");
};

async function fetchUser(token) {
  const request = createUserRequest(token);
  let user;
  try { user = await request(`${GITHUB_API}/user`); }
  catch (err) { githubFailure(err); }
  if (!Number.isInteger(user?.id) || typeof user?.login !== "string") throw new HttpError(502, "github_unreachable");
  return { id: user.id, login: user.login };
}

async function setupWithToken(token, remembered) {
  const user = await fetchUser(token);
  let found;
  try {
    found = await findDrawingsRepo(createUserRequest(token), remembered);
  } catch (err) {
    githubFailure(err);
  }
  return { user, found };
}

async function loginWithCode(env, code, remembered) {
  const token = await exchangeOAuth(env, { code });
  return setupWithToken(token, remembered);
}

async function loginWithRefresh(env, refreshToken, remembered) {
  const token = await exchangeOAuth(env, { grant_type: "refresh_token", refresh_token: refreshToken });
  return setupWithToken(token, remembered);
}

async function migrateLegacy(env, body, remembered) {
  const accessToken = typeof body.access_token === "string" && body.access_token ? body.access_token : null;
  const refreshToken = typeof body.refresh_token === "string" && body.refresh_token ? body.refresh_token : null;
  if (!accessToken && !refreshToken) throw new HttpError(400, "bad_request");
  let accessError = null;
  if (accessToken) {
    try { return await setupWithToken(accessToken, remembered); }
    catch (err) {
      if (!(err instanceof HttpError) || err.status !== 401) throw err;
      accessError = err;
    }
  }
  if (refreshToken) return loginWithRefresh(env, refreshToken, remembered);
  throw accessError ?? new HttpError(401, "sign_in_required");
}

async function mintToken(env, repo, now) {
  try {
    return await installationToken(env, repo.installationId, repo.id, now);
  } catch (err) {
    if (err?.status === 500 || err?.status === 503) throw new HttpError(503, "server_not_configured");
    if (err?.status === 401) throw new HttpError(401, "github_auth_failed");
    throw new HttpError(502, "github_unreachable");
  }
}

async function tokenResponse(env, user, repo, minted, now) {
  const body = {
    token: minted.token,
    expiresAt: minted.expiresAt,
    repo: { owner: repo.owner, name: repo.name },
    commit: { name: env.GITHUB_COMMIT_NAME, email: env.GITHUB_COMMIT_EMAIL },
    ticket: await signTicket(env.TICKET_SECRET, { id: user.id, login: user.login }, now),
  };
  if (env.GITHUB_APP_BOT_EMAIL) body.coAuthor = { name: APP_BOT_NAME, email: env.GITHUB_APP_BOT_EMAIL };
  return body;
}

async function establishSession(env, request, user, repo, now, cookies = []) {
  if (!Number.isInteger(repo?.id) || !Number.isInteger(repo?.installationId) || typeof repo?.owner !== "string" || typeof repo?.name !== "string") {
    throw new HttpError(502, "github_unreachable");
  }
  const minted = await mintToken(env, repo, now);
  const oldId = parseCookies(request.headers.get("Cookie"))[SESSION_COOKIE];
  if (oldId) await removeSession(env.DB, oldId);
  const id = await createSession(env.DB, { user, repo }, now);
  return json(200, await tokenResponse(env, user, repo, minted, now), [sessionCookie(id), ...cookies]);
}

async function clearPreviousSession(env, request) {
  const oldId = parseCookies(request.headers.get("Cookie"))[SESSION_COOKIE];
  if (!oldId) return [];
  await removeSession(env.DB, oldId);
  return [clearCookie(SESSION_COOKIE)];
}

async function completeSetup(env, request, setup, now) {
  const { user, found } = setup;
  if (found.needsInstall) {
    return json(200, { needsInstall: true, ...(found.installed ? { installed: true } : {}) }, await clearPreviousSession(env, request));
  }
  if (found.choices) {
    const signed = await signSetup(env.TICKET_SECRET, { user, choices: found.choices }, now);
    return json(200, { choices: found.choices.map(({ owner, name }) => ({ owner, name })) }, [
      ...(await clearPreviousSession(env, request)),
      setupCookie(signed),
    ]);
  }
  return establishSession(env, request, user, found.repo, now, [clearCookie(SETUP_COOKIE)]);
}

const rememberedOf = (body) => (typeof body?.remembered === "string" ? body.remembered.slice(0, 200) : null);

function validSetup(setup) {
  return setup && Number.isInteger(setup.user?.id) && typeof setup.user?.login === "string" &&
    Array.isArray(setup.choices) && setup.choices.every((c) =>
      typeof c.owner === "string" && typeof c.name === "string" && Number.isInteger(c.id) && Number.isInteger(c.installationId));
}

async function handleChoose({ request, env, body }, now) {
  const owner = body?.owner;
  const name = body?.name;
  if (typeof owner !== "string" || typeof name !== "string" || !owner || !name) throw new HttpError(400, "bad_request");
  const cookies = parseCookies(request.headers.get("Cookie"));
  const setup = await readSetup(env.TICKET_SECRET, cookies[SETUP_COOKIE], now);
  if (!validSetup(setup)) return json(401, { error: "sign_in_required" }, [clearCookie(SETUP_COOKIE)]);
  const choice = setup.choices.find((c) => c.owner === owner && c.name === name);
  if (!choice) throw new HttpError(400, "bad_request");
  return establishSession(env, request, setup.user, choice, now, [clearCookie(SETUP_COOKIE)]);
}

async function handleToken({ request, env }, now) {
  const cookies = parseCookies(request.headers.get("Cookie"));
  const id = cookies[SESSION_COOKIE];
  if (!id) return json(401, { error: "sign_in_required" });
  const row = await getSession(env.DB, id, now);
  if (!row) return json(401, { error: "sign_in_required" }, [clearCookie(SESSION_COOKIE)]);
  if (!(await allow(env.DB, `github-token:${row.id_hash}`, TOKENS_PER_WINDOW, now, WINDOW_MS))) {
    return json(429, { error: "too_many_requests" });
  }
  const repo = { owner: row.repo_owner, name: row.repo_name, id: row.repo_id, installationId: row.installation_id };
  let minted;
  try {
    minted = await mintToken(env, repo, now);
  } catch (err) {
    if (err instanceof HttpError && err.status === 401) {
      await removeSessionByHash(env.DB, row.id_hash);
      return json(401, { error: "sign_in_required" }, [clearCookie(SESSION_COOKIE)]);
    }
    throw err;
  }
  await touchSession(env.DB, row.id_hash, now);
  return json(200, await tokenResponse(env, { id: row.user_id, login: row.login }, repo, minted, now), [sessionCookie(id)]);
}

async function handleLogout({ request, env }) {
  const cookies = parseCookies(request.headers.get("Cookie"));
  if (cookies[SESSION_COOKIE]) await removeSession(env.DB, cookies[SESSION_COOKIE]);
  return json(204, undefined, [clearCookie(SESSION_COOKIE), clearCookie(SETUP_COOKIE)]);
}

export async function onRequestPost({ request, env }, now = Date.now()) {
  if (!sameOrigin(request)) return json(403, { error: "forbidden_origin" });
  if (!configured(env)) return json(503, { error: "server_not_configured" });
  const body = await readJson(request);
  if (!body) return json(400, { error: "bad_request" });
  try {
    await ensureSchema(env.DB);
    switch (body.action) {
      case "login": {
        if (typeof body.code !== "string" || !body.code || body.code.length > 4096) throw new HttpError(400, "bad_request");
        return await completeSetup(env, request, await loginWithCode(env, body.code, rememberedOf(body)), now);
      }
      case "migrate":
        return await completeSetup(env, request, await migrateLegacy(env, body, rememberedOf(body)), now);
      case "choose":
        return await handleChoose({ request, env, body }, now);
      case "token":
        return await handleToken({ request, env }, now);
      case "logout":
        return await handleLogout({ request, env });
      default:
        throw new HttpError(400, "bad_request");
    }
  } catch (err) {
    if (err instanceof HttpError) return json(err.status, { error: err.code });
    return json(500, { error: "server_error" });
  }
}
