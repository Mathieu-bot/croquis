import { test } from "node:test";
import assert from "node:assert/strict";
import { AuthError } from "../../src/ports/storage.js";
import { createGitHubSession } from "../../src/adapters/github-session.js";

// An in-memory localStorage, a fake session server, a manual clock, and BroadcastChannel-like links between "tabs".
function world({ page = "https://skizz.pages.dev/" } = {}) {
  const items = new Map();
  const store = { getItem: (k) => items.get(k) ?? null, setItem: (k, v) => items.set(k, String(v)), removeItem: (k) => items.delete(k) };
  const listeners = new Set();
  const channel = () => {
    // Like a real BroadcastChannel: posting on a closed channel throws.
    const link = {
      onmessage: null,
      closed: false,
      postMessage(data) {
        if (link.closed) throw new Error("InvalidStateError: postMessage on a closed BroadcastChannel");
        queueMicrotask(() => { for (const l of listeners) if (l !== link) l.onmessage?.({ data }); });
      },
      close: () => { link.closed = true; listeners.delete(link); },
    };
    listeners.add(link);
    return link;
  };
  let clock = 1_000_000;
  const exchanges = [];
  let setup = { repo: { owner: "me", name: "drawings" } };
  let answer = null;
  let cookie = false;
  let tokens = 0;
  const tokenData = (repo = setup.repo ?? { owner: "me", name: "drawings" }) => ({
    token: `t${++tokens}`,
    expiresAt: clock + 3600_000,
    ticket: `ticket-${tokens}`,
    repo,
    commit: { name: "Mathieu-bot", email: "12345+Mathieu-bot@users.noreply.github.com" },
    coAuthor: { name: "skizz-app[bot]", email: "67890+skizz-app[bot]@users.noreply.github.com" },
  });
  const defaultAnswer = (body) => {
    if (body.action === "login") {
      if (setup.choices) return { status: 200, body: { choices: setup.choices } };
      if (setup.needsInstall) return { status: 200, body: { needsInstall: true, ...(setup.installed ? { installed: true } : {}) } };
      cookie = true;
      return { status: 200, body: tokenData() };
    }
    if (body.action === "choose") {
      const repo = setup.choices?.find((c) => c.owner === body.owner && c.name === body.name);
      if (!repo) return { status: 400, body: { error: "bad_request" } };
      cookie = true;
      return { status: 200, body: tokenData({ owner: repo.owner, name: repo.name }) };
    }
    if (body.action === "migrate") {
      cookie = true;
      return { status: 200, body: tokenData() };
    }
    if (body.action === "token") {
      if (!cookie) return { status: 401, body: { error: "sign_in_required" } };
      return { status: 200, body: tokenData() };
    }
    if (body.action === "logout") {
      cookie = false;
      return { status: 204, body: null };
    }
    return { status: 400, body: { error: "bad_request" } };
  };
  const fetchFn = async (url, init) => {
    const body = JSON.parse(init.body);
    exchanges.push({ url, body, credentials: init.credentials });
    const result = answer ? answer(body) : defaultAnswer(body);
    if (result instanceof Error) throw result;
    const { status, body: data } = result;
    return { status, ok: status >= 200 && status < 300, json: async () => data };
  };
  const opened = [];
  let url = new URL(page);
  globalThis.history = { replaceState: (_, __, next) => (url = new URL(next, url)) };
  const closed = [];
  const env = (overrides = {}) => ({
    store, fetchFn, channel, now: () => clock, pageUrl: () => url,
    openPopup: (u) => (opened.push(u), {}), goTo: (u) => opened.push(`page:${u}`),
    random: () => new Uint8Array(16).fill(7), closeWindow: () => closed.push(true), ...overrides,
  });
  // The page leaves for GitHub: everything it was listening to goes with it.
  const leavePage = (u) => {
    opened.push(`page:${u}`);
    listeners.clear();
  };
  return {
    env, store, items, exchanges, opened, closed, leavePage,
    setAnswer: (fn) => (answer = fn),
    setSetup: (next) => (setup = next),
    tokenData,
    get cookie() { return cookie; },
    setCookie: (value) => (cookie = value),
    advance: (ms) => (clock += ms),
    goToCallback: (code, state) => (url = new URL(`https://skizz.pages.dev/?code=${code}${state ? `&state=${state}` : ""}#cours%2Fplan.excalidraw`)),
    get url() { return url; },
  };
}

test("signing in opens GitHub in a popup and the code comes back to the page that asked", async () => {
  const w = world();
  const main = createGitHubSession(w.env());
  const signedIn = main.signIn();
  assert.match(w.opened[0], /^https:\/\/github\.com\/login\/oauth\/authorize\?client_id=Iv23liOY7XXrUC9H2OIf&redirect_uri=https%3A%2F%2Fskizz\.pages\.dev%2F&state=0707/);
  const state = new URL(w.opened[0]).searchParams.get("state");
  w.goToCallback("c0de", state);
  const popup = createGitHubSession(w.env());
  assert.equal(await popup.receiveCallback(), "handed-off");
  assert.deepEqual(await signedIn, { repo: { owner: "me", name: "drawings" } });
  assert.equal(w.closed.length, 0, "the GitHub window waits in case Skizz must be installed");
  main.closeSignInWindow();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(w.closed.length, 1, "and closes when the page is done with it");
  assert.deepEqual(w.exchanges.map((e) => e.body), [{ action: "login", code: "c0de", remembered: null }]);
  assert.equal(w.url.search, "", "the code is removed from the address");
  assert.equal(w.url.hash, "#cours%2Fplan.excalidraw");
  assert.equal(await main.accessToken(), "t1");
  assert.equal(w.exchanges.length, 1, "the obtained token stays in memory, no extra request");
  assert.equal(w.store.getItem("skizz-github-session"), null);
  assert.equal([...w.store.getItem("skizz-session")].join(""), "1");
});

test("when Skizz is installed nowhere, the same GitHub window goes on to the install screen", async () => {
  const w = world();
  const main = createGitHubSession(w.env());
  const signedIn = main.signIn();
  w.goToCallback("c1", new URL(w.opened[0]).searchParams.get("state"));
  assert.equal(await createGitHubSession(w.env()).receiveCallback(), "handed-off");
  await signedIn;
  const installed = main.continueWithInstall();
  await new Promise((r) => setTimeout(r, 10));
  assert.match(w.opened.at(-1), /^page:https:\/\/github\.com\/apps\/skizz-app\/installations\/new\?state=/, "the GitHub window itself moves on");
  w.goToCallback("dropped", null); // GitHub drops the state after an install: the window goes to ask again
  assert.equal(await createGitHubSession(w.env()).receiveCallback(), "redirected");
  w.goToCallback("c2", new URL(w.opened.at(-1).slice("page:".length)).searchParams.get("state"));
  assert.equal(await createGitHubSession(w.env()).receiveCallback(), "handed-off");
  assert.deepEqual(await installed, { repo: { owner: "me", name: "drawings" } });
  assert.deepEqual(w.exchanges.map((e) => e.body), [
    { action: "login", code: "c1", remembered: null },
    { action: "login", code: "c2", remembered: null },
  ]);
  main.closeSignInWindow();
});

test("with no GitHub window left, continuing with the install says so instead of waiting", async () => {
  const w = world();
  assert.equal(await createGitHubSession(w.env()).continueWithInstall(), false);
});

test("installing goes to the app's installation page", async () => {
  const w = world();
  createGitHubSession(w.env()).signIn({ install: true });
  assert.match(w.opened[0], /^https:\/\/github\.com\/apps\/skizz-app\/installations\/new\?state=0707/);
});

test("with no page waiting (popup blocked), the callback page signs in by itself", async () => {
  const w = world();
  const session = createGitHubSession(w.env({ openPopup: () => null, goTo: w.leavePage }));
  session.signIn();
  assert.match(w.opened[0], /^page:https:\/\/github\.com\/login/);
  const state = JSON.parse(w.store.getItem("skizz-signin-state")).state;
  w.goToCallback("c0de", state);
  assert.equal(await createGitHubSession(w.env()).receiveCallback(), "signed-in");
  assert.equal(await createGitHubSession(w.env()).accessToken(), "t2");
  assert.deepEqual(w.exchanges.map((e) => e.body), [
    { action: "login", code: "c0de", remembered: null },
    { action: "token" },
  ]);
});

test("a callback whose state this browser did not create is refused, and nothing is exchanged", async () => {
  const w = world();
  w.goToCallback("stolen", "forged");
  await assert.rejects(createGitHubSession(w.env()).receiveCallback(), /error\.foreignReturn/);
  assert.equal(w.exchanges.length, 0);
  assert.equal(w.url.search, "");
});

test("a return without state (GitHub drops it after an install) is accepted only during an install started here", async () => {
  const refused = async (setup) => {
    const w = world();
    setup(w);
    w.goToCallback("c", null);
    await assert.rejects(createGitHubSession(w.env()).receiveCallback(), /error\.foreignReturn/);
    assert.equal(w.exchanges.length, 0);
  };
  await refused(() => {}); // nothing started
  await refused((w) => createGitHubSession(w.env({ openPopup: () => null, goTo: w.leavePage })).signIn()); // an authorization, which keeps its state
  await refused((w) => {
    createGitHubSession(w.env({ openPopup: () => null, goTo: w.leavePage })).signIn({ install: true });
    w.advance(61 * 60 * 1000); // too old
  });
});

test("the code of a return without state is never used: GitHub is asked again, with this browser's state", async () => {
  const w = world();
  createGitHubSession(w.env({ openPopup: () => null, goTo: w.leavePage })).signIn({ install: true });
  w.goToCallback("someone-elses", null); // a crafted link, clicked while the install is under way
  assert.equal(await createGitHubSession(w.env({ goTo: w.leavePage })).receiveCallback(), "redirected");
  assert.equal(w.exchanges.length, 0);
  assert.equal(w.url.search, "");
  const asked = new URL(w.opened.at(-1).slice("page:".length));
  assert.equal(asked.origin + asked.pathname, "https://github.com/login/oauth/authorize");
  w.goToCallback("mine", asked.searchParams.get("state"));
  assert.equal(await createGitHubSession(w.env()).receiveCallback(), "signed-in");
  assert.deepEqual(w.exchanges.map((e) => e.body), [{ action: "login", code: "mine", remembered: null }]);
  w.goToCallback("late", null);
  await assert.rejects(createGitHubSession(w.env()).receiveCallback(), /error\.foreignReturn/, "the sign-in is over");
});

test("a token close to expiry is renewed once, even when asked for twice at the same time", async () => {
  const w = world();
  const session = createGitHubSession(w.env({ openPopup: () => null, goTo: w.leavePage }));
  session.signIn();
  w.goToCallback("c", JSON.parse(w.store.getItem("skizz-signin-state")).state);
  await session.receiveCallback();
  w.advance(3600_000);
  const [a, b] = await Promise.all([session.accessToken(), session.accessToken()]);
  assert.equal(a, "t2");
  assert.equal(b, "t2");
  assert.deepEqual(w.exchanges.map((e) => e.body), [
    { action: "login", code: "c", remembered: null },
    { action: "token" },
  ]);
});

test("signing out while a renewal is in flight does not bring the session back", async () => {
  const w = world();
  const env = w.env({ openPopup: () => null, goTo: w.leavePage });
  let release;
  const gate = new Promise((r) => (release = r));
  const session = createGitHubSession({ ...env, fetchFn: async (url, init) => {
    if (JSON.parse(init.body).action === "token") await gate;
    return env.fetchFn(url, init);
  } });
  session.signIn();
  w.goToCallback("c", JSON.parse(w.store.getItem("skizz-signin-state")).state);
  await session.receiveCallback();
  w.advance(3600_000);
  const renewal = session.renew();
  await new Promise((r) => setTimeout(r, 10));
  const out = session.signOut();
  release();
  await assert.rejects(renewal, AuthError);
  await out;
  assert.equal(session.signedIn, false, "a signed-out session stays gone");
  assert.equal(w.store.getItem("skizz-github-session"), null);
});

test("a refused renewal ends the session with AuthError, a network failure keeps it", async () => {
  const w = world();
  const session = createGitHubSession(w.env({ openPopup: () => null, goTo: w.leavePage }));
  session.signIn();
  w.goToCallback("c", JSON.parse(w.store.getItem("skizz-signin-state")).state);
  await session.receiveCallback();
  w.advance(3600_000);
  w.setAnswer(() => { throw new TypeError("offline"); });
  await assert.rejects(session.renew(), /error\.serverOffline/);
  assert.ok(session.signedIn);
  w.setAnswer((body) => body.action === "token" ? { status: 401, body: { error: "sign_in_required" } } : { status: 204, body: null });
  await assert.rejects(session.renew(), AuthError);
  assert.ok(!session.signedIn);
  await assert.rejects(session.accessToken(), AuthError);
});

test("cancelling on GitHub closes its window and brings the page that opened it back with a message", async () => {
  const w = world();
  const main = createGitHubSession(w.env());
  const signedIn = main.signIn();
  const state = new URL(w.opened[0]).searchParams.get("state");
  w.goToCallback(null, null);
  globalThis.history.replaceState(null, "", `/?error=access_denied&state=${state}`);
  assert.equal(await createGitHubSession(w.env()).receiveCallback(), "handed-off");
  await assert.rejects(signedIn, /error\.cancelled/);
  assert.equal(w.closed.length, 1);
  assert.equal(w.exchanges.length, 0);
  assert.equal(w.url.search, "");
});

test("several repositories are chosen through the session server, not stored in the browser", async () => {
  const w = world();
  w.setSetup({ choices: [{ owner: "me", name: "alpha" }, { owner: "me", name: "beta" }] });
  const session = createGitHubSession(w.env());
  const signIn = session.signIn();
  w.goToCallback("c", new URL(w.opened[0]).searchParams.get("state"));
  await createGitHubSession(w.env()).receiveCallback();
  assert.deepEqual(await signIn, { choices: [{ owner: "me", name: "alpha" }, { owner: "me", name: "beta" }] });
  assert.equal(session.signedIn, false);
  assert.equal(await session.choose({ owner: "me", name: "beta" }).then((x) => x.repo.name), "beta");
  assert.equal(session.signedIn, true);
  assert.equal(await session.accessToken(), "t1");
  assert.equal(w.exchanges.filter((e) => e.body.action === "choose").length, 1);
  session.closeSignInWindow();
});

test("a legacy session migrates once, deletes its stored tokens and keeps the repository and listing", async () => {
  const w = world();
  const legacy = { accessToken: "old-access", refreshToken: "old-refresh", expiresAt: 1, refreshExpiresAt: 2, ticket: "old" };
  w.store.setItem("skizz-github-session", JSON.stringify(legacy));
  w.store.setItem("skizz-drawings-repo", "me/drawings");
  w.store.setItem("skizz-listing", JSON.stringify({ repo: "me/drawings", entries: [] }));
  w.setAnswer((body) => body.action === "migrate"
    ? { status: 200, body: { ...w.tokenData(), token: "migrated" } }
    : { status: 500, body: { error: "unexpected" } });
  let locks = 0;
  const session = createGitHubSession(w.env({ withLock: async (fn) => (locks++, fn()) }));
  assert.equal(session.signedIn, true, "the legacy session shows the cached listing at once");
  assert.equal(await session.accessToken(), "migrated");
  assert.equal(locks, 1);
  assert.deepEqual(w.exchanges.map((e) => e.body), [{
    action: "migrate",
    remembered: "me/drawings",
    access_token: "old-access",
    refresh_token: "old-refresh",
  }]);
  assert.equal(w.store.getItem("skizz-github-session"), null);
  assert.equal(w.store.getItem("skizz-session"), "1");
  assert.equal(w.store.getItem("skizz-drawings-repo"), "me/drawings");
  assert.equal(w.store.getItem("skizz-listing"), JSON.stringify({ repo: "me/drawings", entries: [] }));
  assert.deepEqual(await session.commitIdentity(), {
    name: "Mathieu-bot",
    email: "12345+Mathieu-bot@users.noreply.github.com",
    coAuthor: { name: "skizz-app[bot]", email: "67890+skizz-app[bot]@users.noreply.github.com" },
  });
  assert.equal(await session.ticket(), "ticket-1");
  for (const value of ["old-access", "old-refresh", "migrated", "ticket-1"]) {
    for (const stored of w.items.values()) assert.equal(stored.includes(value), false, `stored secret ${value}`);
  }
});

test("a legacy session whose tokens are refused is cleared; a network failure leaves it for next time", async () => {
  const w = world();
  w.store.setItem("skizz-github-session", JSON.stringify({ accessToken: "old-access", refreshToken: "old-refresh" }));
  w.store.setItem("skizz-drawings-repo", "me/drawings");
  w.setAnswer(() => { throw new TypeError("offline"); });
  const offline = createGitHubSession(w.env());
  await assert.rejects(offline.accessToken(), /error\.serverOffline/);
  assert.ok(offline.signedIn);
  assert.ok(w.store.getItem("skizz-github-session"));

  w.setAnswer((body) => ({ status: 401, body: { error: body.action } }));
  const refused = createGitHubSession(w.env());
  await assert.rejects(refused.accessToken(), AuthError);
  assert.equal(refused.signedIn, false);
  assert.equal(w.store.getItem("skizz-github-session"), null);
  assert.equal(w.store.getItem("skizz-session"), null);
  assert.equal(w.store.getItem("skizz-drawings-repo"), "me/drawings");
});

test("two tabs do not both send the legacy tokens when the migration lock is shared", async () => {
  const w = world();
  w.store.setItem("skizz-github-session", JSON.stringify({ accessToken: "old-access", refreshToken: "old-refresh" }));
  w.store.setItem("skizz-drawings-repo", "me/drawings");
  const actions = [];
  w.setAnswer((body) => {
    actions.push(body.action);
    return body.action === "migrate"
      ? { status: 200, body: { ...w.tokenData(), token: "from-migration" } }
      : body.action === "token"
        ? { status: 200, body: { ...w.tokenData(), token: "from-cookie" } }
        : { status: 500, body: {} };
  });
  let tail = Promise.resolve();
  const withLock = (fn) => {
    const run = tail.then(fn);
    tail = run.catch(() => {});
    return run;
  };
  const a = createGitHubSession(w.env({ withLock }));
  const b = createGitHubSession(w.env({ withLock }));
  const [first, second] = await Promise.all([a.accessToken(), b.accessToken()]);
  assert.deepEqual([first, second].sort(), ["from-cookie", "from-migration"]);
  assert.equal(actions.filter((x) => x === "migrate").length, 1);
  assert.equal(actions.filter((x) => x === "token").length, 1);
});

test("signing out offline is remembered and cleared on the next visit", async () => {
  const w = world();
  const env = w.env();
  const session = createGitHubSession(env);
  const signedIn = session.signIn();
  w.goToCallback("c", JSON.parse(w.store.getItem("skizz-signin-state")).state);
  assert.equal(await createGitHubSession(w.env()).receiveCallback(), "handed-off");
  session.closeSignInWindow();
  await signedIn;
  w.setAnswer(() => { throw new TypeError("offline"); });
  await session.signOut();
  assert.equal(session.signedIn, false);
  assert.equal(w.store.getItem("skizz-signout-pending"), "1");
  assert.equal(await session.ticket(), null);
  w.setAnswer((body) => body.action === "logout" ? { status: 204, body: null } : { status: 500, body: {} });
  await createGitHubSession(w.env()).reconcile();
  assert.equal(w.store.getItem("skizz-signout-pending"), null);
});
