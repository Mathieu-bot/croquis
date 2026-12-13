import { test } from "node:test";
import assert from "node:assert/strict";
import { AuthError } from "../../src/ports/storage.js";
import { createGitHubSession } from "../../src/adapters/github-session.js";

// An in-memory localStorage, a fake server, a manual clock, and BroadcastChannel-like links between "tabs".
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
  let answer = () => ({ status: 200, body: { access_token: `a${exchanges.length}`, expires_in: 28800, refresh_token: `r${exchanges.length}`, refresh_token_expires_in: 15811200 } });
  const fetchFn = async (url, init) => {
    exchanges.push({ url, body: JSON.parse(init.body) });
    const { status, body } = answer();
    return { status, ok: status < 300, json: async () => body };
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
    env, store, exchanges, opened, closed, leavePage,
    setAnswer: (fn) => (answer = fn),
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
  await signedIn;
  assert.equal(w.closed.length, 0, "the GitHub window waits in case Skizz must be installed");
  main.closeSignInWindow();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(w.closed.length, 1, "and closes when the page is done with it");
  assert.deepEqual(w.exchanges.map((e) => e.body), [{ code: "c0de" }]);
  assert.equal(w.url.search, "", "the code is removed from the address");
  assert.equal(w.url.hash, "#cours%2Fplan.excalidraw");
  assert.equal(await main.accessToken(), "a1");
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
  assert.equal(await installed, true);
  assert.deepEqual(w.exchanges.map((e) => e.body), [{ code: "c1" }, { code: "c2" }]);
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
  assert.equal(await createGitHubSession(w.env()).accessToken(), "a1");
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
  assert.deepEqual(w.exchanges.map((e) => e.body), [{ code: "mine" }]);
  w.goToCallback("late", null);
  await assert.rejects(createGitHubSession(w.env()).receiveCallback(), /error\.foreignReturn/, "the sign-in is over");
});

test("a token close to expiry is renewed once, even when asked for twice at the same time", async () => {
  const w = world();
  const session = createGitHubSession(w.env({ openPopup: () => null, goTo: w.leavePage }));
  session.signIn();
  w.goToCallback("c", JSON.parse(w.store.getItem("skizz-signin-state")).state);
  await session.receiveCallback();
  w.advance(8 * 3600 * 1000 - 60_000);
  const [a, b] = await Promise.all([session.accessToken(), session.accessToken()]);
  assert.equal(a, "a2");
  assert.equal(b, "a2");
  assert.deepEqual(w.exchanges.map((e) => e.body), [{ code: "c" }, { refresh_token: "r1" }]);
});

test("signing out while a renewal is in flight does not bring the session back", async () => {
  const w = world();
  const env = w.env({ openPopup: () => null, goTo: w.leavePage });
  let release;
  const gate = new Promise((r) => (release = r));
  const session = createGitHubSession({ ...env, fetchFn: async (url, init) => {
    if (String(init.body).includes("refresh_token")) await gate;
    return env.fetchFn(url, init);
  } });
  session.signIn();
  w.goToCallback("c", JSON.parse(w.store.getItem("skizz-signin-state")).state);
  await session.receiveCallback();
  w.advance(8 * 3600 * 1000); // the token has expired
  const renewal = session.renew();
  await new Promise((r) => setTimeout(r, 10)); // it now waits on GitHub
  session.signOut();
  release();
  await renewal;
  assert.equal(session.signedIn, false, "a signed-out session stays gone");
  assert.equal(w.store.getItem("skizz-github-session"), null);
});

test("a refused renewal ends the session with AuthError, a network failure keeps it", async () => {
  const w = world();
  const session = createGitHubSession(w.env({ openPopup: () => null, goTo: w.leavePage }));
  session.signIn();
  w.goToCallback("c", JSON.parse(w.store.getItem("skizz-signin-state")).state);
  await session.receiveCallback();
  w.setAnswer(() => { throw new TypeError("offline"); });
  await assert.rejects(session.renew(), /error\.serverOffline/);
  assert.ok(session.signedIn);
  w.setAnswer(() => ({ status: 401, body: { error: "bad_refresh_token" } }));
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

test("a renewal another tab already made is not repeated, and a late refusal keeps its session", async () => {
  const w = world();
  const tabA = createGitHubSession(w.env({ openPopup: () => null, goTo: w.leavePage }));
  tabA.signIn();
  w.goToCallback("c", JSON.parse(w.store.getItem("skizz-signin-state")).state);
  await tabA.receiveCallback();
  const tabB = createGitHubSession(w.env());
  w.advance(8 * 3600 * 1000);
  // Tab B read the session, then tab A renewed it before B's turn came.
  let release;
  const gate = new Promise((r) => (release = r));
  const tabBLocked = createGitHubSession(w.env({ withLock: async (fn) => (await gate, fn()) }));
  const lateRenewal = tabBLocked.renew();
  await tabA.renew();
  release();
  await lateRenewal;
  assert.deepEqual(w.exchanges.map((e) => e.body), [{ code: "c" }, { refresh_token: "r1" }], "B did not spend the old token");
  assert.equal(await tabB.accessToken(), "a2");
});
