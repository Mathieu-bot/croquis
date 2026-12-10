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
    const link = { onmessage: null, postMessage: (data) => queueMicrotask(() => { for (const l of listeners) if (l !== link) l.onmessage?.({ data }); }), close: () => listeners.delete(link) };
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
  assert.deepEqual(w.exchanges.map((e) => e.body), [{ code: "c0de" }]);
  assert.equal(w.url.search, "", "the code is removed from the address");
  assert.equal(w.url.hash, "#cours%2Fplan.excalidraw");
  assert.equal(await main.accessToken(), "a1");
});

test("after authorizing, the same window goes on to install Skizz, then closes when asked", async () => {
  const w = world();
  const main = createGitHubSession(w.env());
  const signedIn = main.signIn();
  w.goToCallback("c1", new URL(w.opened[0]).searchParams.get("state"));
  const popup = createGitHubSession(w.env());
  assert.equal(await popup.receiveCallback(), "handed-off");
  await signedIn;
  const installed = main.continueWithInstall();
  await new Promise((r) => setTimeout(r, 10));
  const next = w.opened.at(-1);
  assert.match(next, /^page:https:\/\/github\.com\/apps\/skizz-app\/installations\/new\?state=/, "the popup itself navigates");
  w.goToCallback("c2", new URL(next.slice(5)).searchParams.get("state"));
  assert.equal(await createGitHubSession(w.env()).receiveCallback(), "handed-off");
  await installed;
  assert.deepEqual(w.exchanges.map((e) => e.body), [{ code: "c1" }, { code: "c2" }]);
  main.closeSignInWindow();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(w.closed.length, 1);
});

test("with no sign-in window left open, installing takes the whole page to GitHub", async () => {
  const w = world();
  const session = createGitHubSession(w.env({ goTo: w.leavePage }));
  session.continueWithInstall();
  await new Promise((r) => setTimeout(r, 1600));
  assert.match(w.opened.at(-1), /^page:https:\/\/github\.com\/apps\/skizz-app\/installations\/new/);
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
  await assert.rejects(createGitHubSession(w.env()).receiveCallback(), /ne vient pas de cette page/);
  assert.equal(w.exchanges.length, 0);
  assert.equal(w.url.search, "");
});

test("a return without state (GitHub drops it after an install) is accepted only during an install started here", async () => {
  const refused = async (setup) => {
    const w = world();
    setup(w);
    w.goToCallback("c", null);
    await assert.rejects(createGitHubSession(w.env()).receiveCallback(), /ne vient pas de cette page/);
    assert.equal(w.exchanges.length, 0);
  };
  await refused(() => {}); // nothing started
  await refused((w) => createGitHubSession(w.env({ openPopup: () => null, goTo: w.leavePage })).signIn()); // an authorization, which keeps its state
  await refused((w) => {
    createGitHubSession(w.env({ openPopup: () => null, goTo: w.leavePage })).signIn({ install: true });
    w.advance(11 * 60 * 1000); // too old
  });

  const w = world();
  createGitHubSession(w.env({ openPopup: () => null, goTo: w.leavePage })).signIn({ install: true });
  w.goToCallback("c", null);
  assert.equal(await createGitHubSession(w.env()).receiveCallback(), "signed-in");
  w.goToCallback("c", null);
  await assert.rejects(createGitHubSession(w.env()).receiveCallback(), /ne vient pas/, "accepted once only");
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

test("a refused renewal ends the session with AuthError, a network failure keeps it", async () => {
  const w = world();
  const session = createGitHubSession(w.env({ openPopup: () => null, goTo: w.leavePage }));
  session.signIn();
  w.goToCallback("c", JSON.parse(w.store.getItem("skizz-signin-state")).state);
  await session.receiveCallback();
  w.setAnswer(() => { throw new TypeError("offline"); });
  await assert.rejects(session.renew(), /Pas de connexion au serveur/);
  assert.ok(session.signedIn);
  w.setAnswer(() => ({ status: 401, body: { error: "bad_refresh_token" } }));
  await assert.rejects(session.renew(), AuthError);
  assert.ok(!session.signedIn);
  await assert.rejects(session.accessToken(), AuthError);
});
