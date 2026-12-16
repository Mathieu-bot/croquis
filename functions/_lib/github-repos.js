// Finds or creates the drawings repository on behalf of a signed-in user, on the server,
// while the user token is only alive for that request (D6).
export const NEW_REPO_NAME = "skizz-drawings";
const GITHUB_API = "https://api.github.com";
const KNOWN_NAMES = [NEW_REPO_NAME, "croquis-dessins"];
const PAGE = 100;

export class GitHubRequestError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}

export function createUserRequest(token) {
  return async (url, { method = "GET", body } = {}) => {
    let res;
    try {
      res = await fetch(url, {
        method,
        cache: "no-store",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "User-Agent": "skizz",
          "X-GitHub-Api-Version": "2022-11-28",
          ...(body && { "Content-Type": "application/json" }),
        },
        body: body && JSON.stringify(body),
      });
    } catch {
      throw new GitHubRequestError(502, "github_unreachable");
    }
    if (res.status === 204) return null;
    if (!res.ok) throw new GitHubRequestError(res.status, `github_${res.status}`);
    try { return await res.json(); }
    catch { throw new GitHubRequestError(502, "github_invalid_response"); }
  };
}

/**
 * @returns {Promise<
 *   { repo: { owner: string, name: string, id: number, installationId: number } } |
 *   { choices: { owner: string, name: string, id: number, installationId: number }[] } |
 *   { needsInstall: true, installed?: true }
 * >}
 */
export async function findDrawingsRepo(request, remembered) {
  const { installations } = await request(`${GITHUB_API}/user/installations?per_page=${PAGE}`);
  if (!installations.length) return { needsInstall: true };

  const me = (await request(`${GITHUB_API}/user`)).login;
  const own = installations.find((i) =>
    !i.suspended_at && i.repository_selection === "all" && i.account.type === "User" && i.account.login === me);
  if (own) {
    const owner = own.account.login;
    const found = (await Promise.all(KNOWN_NAMES.map((name) => existing(request, owner, name)))).filter(Boolean);
    const named = found.map((r) => ({ ...r, installationId: own.id }));
    const chosen = named.find((r) => `${r.owner}/${r.name}` === remembered);
    if (chosen || named.length === 1) return { repo: chosen ?? named[0] };
    if (named.length > 1) return { choices: named };
    const created = await createRepo(request);
    return created ? { repo: { ...created, installationId: own.id } } : { needsInstall: true, installed: true };
  }

  const repos = await reposOf(request, installations);
  const known = repos.find((r) => `${r.owner}/${r.name}` === remembered) ?? repos.find((r) => KNOWN_NAMES.includes(r.name));
  if (known) return { repo: pick(known) };
  const hidden = repos.filter((r) => !r.public);
  if (hidden.length === 1) return { repo: pick(hidden[0]) };
  if (hidden.length > 1) return { choices: hidden.map(pick) };
  const created = await createRepo(request);
  if (!created) return { needsInstall: true, installed: true };
  const reached = (await reposOf(request, installations)).find((r) => r.id === created.id || (r.owner === created.owner && r.name === created.name));
  return reached ? { repo: pick(reached) } : { needsInstall: true, installed: true };
}

async function existing(request, owner, name) {
  try {
    const r = await request(`${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`);
    return { owner: r.owner.login, name: r.name, id: r.id };
  } catch (err) {
    if (err.status === 404) return null;
    throw err;
  }
}

const pick = ({ owner, name, id, installationId }) => ({ owner, name, id, installationId });

async function reposOf(request, installations) {
  const repos = [];
  for (const installation of installations) {
    if (installation.suspended_at) continue;
    for (let page = 1; ; page++) {
      const data = await request(`${GITHUB_API}/user/installations/${installation.id}/repositories?per_page=${PAGE}&page=${page}`);
      for (const r of data.repositories) {
        if (!r.archived && r.permissions?.push !== false) {
          repos.push({ owner: r.owner.login, name: r.name, id: r.id, public: r.private === false, installationId: installation.id });
        }
      }
      if (data.repositories.length < PAGE) break;
    }
  }
  return repos;
}

async function createRepo(request) {
  try {
    const r = await request(`${GITHUB_API}/user/repos`, {
      method: "POST",
      body: { name: NEW_REPO_NAME, private: true, auto_init: false, description: "Drawings saved by Skizz" },
    });
    return { owner: r.owner.login, name: r.name, id: r.id };
  } catch (err) {
    if (err.status === 403 || err.status === 404 || err.status === 422) return null;
    throw err;
  }
}
