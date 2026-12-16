// The GitHub session of the Skizz GitHub App (D6, F8). The page keeps the short-lived repository
// token in memory only; the server session lives in an HttpOnly cookie. A legacy browser session
// is migrated once and its stored tokens are removed.
import { AuthError } from "../ports/storage.js";
import { UserError } from "../domain/errors.js";

const CLIENT_ID = "Iv23liOY7XXrUC9H2OIf";
const APP_SLUG = "skizz-app";
const SESSION_STORE = "skizz-github-session";
const HINT_STORE = "skizz-session";
const REPO_STORE = "skizz-drawings-repo";
const STATE_STORE = "skizz-signin-state";
const LOGOUT_STORE = "skizz-signout-pending";
const CHANNEL = "skizz-signin";
const RENEW_BEFORE = 5 * 60 * 1000; // renew a token that expires within 5 minutes
// How long the GitHub window waits for the page that opened it to take the code. Generous: that page
// may be busy loading the editor, and a code exchanged by both would fail for one of them.
const HANDOFF_WAIT = 10_000;
// How long the GitHub window then stays, in case the page needs it to go on to GitHub's install screen.
const FOLLOW_WAIT = 20_000;
// How long a sign-in under way is remembered. Long: someone new may have to create a GitHub account and confirm
// their e-mail first. GitHub's own codes expire on their side, after 10 minutes.
const SIGN_IN_LIFETIME = 60 * 60 * 1000;

/**
 * @param {object} [env]   browser services, replaced in tests
 */
export function createGitHubSession({
  store = localStorage,
  fetchFn = (...args) => fetch(...args),
  now = () => Date.now(),
  pageUrl = () => new URL(location.href),
  openPopup = (url) => window.open(url, "skizz-signin", "popup,width=640,height=760"),
  goTo = (url) => location.assign(url),
  channel = () => new BroadcastChannel(CHANNEL),
  random = () => crypto.getRandomValues(new Uint8Array(16)),
  closeWindow = () => window.close(),
  withLock = (fn) => (globalThis.navigator?.locks ? navigator.locks.request("skizz-github-auth", fn) : fn()),
} = {}) {
  let memory = null; // token, expiry, ticket, repository and commit identity for this page only
  let pending = null; // one token request at a time in this tab
  let setup = null; // what the last sign-in or migration found
  // Bumped when a sign-in starts and when the session ends: a response begun before must not save
  // its tokens afterwards, which would bring back a signed-out session or the previous account.
  let generation = 0;

  const readLegacy = () => {
    let raw;
    try { raw = JSON.parse(store.getItem(SESSION_STORE) || "null"); }
    catch { return null; }
    if (!raw || typeof raw !== "object") return null;
    const accessToken = typeof raw.accessToken === "string" && raw.accessToken ? raw.accessToken : undefined;
    const refreshToken = typeof raw.refreshToken === "string" && raw.refreshToken ? raw.refreshToken : undefined;
    return accessToken || refreshToken ? { accessToken, refreshToken } : null;
  };
  const hasLegacy = () => readLegacy() !== null;
  const clearHint = () => store.removeItem(HINT_STORE);
  const removeLegacy = () => store.removeItem(SESSION_STORE);

  function remember(data) {
    if (typeof data?.token !== "string" || !data.token) throw new UserError("error.serverFailed", { status: 500 });
    memory = {
      token: data.token,
      expiresAt: Number.isFinite(data.expiresAt) ? data.expiresAt : now() + 60 * 60 * 1000,
      ticket: data.ticket,
      repo: data.repo,
      commit: data.commit,
      coAuthor: data.coAuthor,
    };
    store.setItem(HINT_STORE, "1");
    removeLegacy();
    store.removeItem(LOGOUT_STORE);
  }

  async function post(body, keepalive = false) {
    try {
      return await fetchFn("/api/github/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        keepalive,
        body: JSON.stringify(body),
      });
    } catch {
      throw new UserError("error.serverOffline");
    }
  }

  async function sessionRequest(body) {
    const res = await post(body);
    let data = null;
    try { data = await res.json(); } catch {}
    if (res.status === 401) throw new AuthError("GitHub refused the sign-in.");
    if (!res.ok) throw new UserError("error.serverFailed", { status: res.status });
    if (!data || typeof data !== "object") throw new UserError("error.serverFailed", { status: res.status });
    return data;
  }

  function outcomeOf(data) {
    if (data.token) {
      remember(data);
      setup = { repo: data.repo };
      return setup;
    }
    removeLegacy();
    clearHint();
    setup = data.choices
      ? { choices: data.choices }
      : { needsInstall: true, ...(data.installed ? { installed: true } : {}) };
    return setup;
  }

  async function loginWithCode(code, remembered, at) {
    const data = await sessionRequest({ action: "login", code, remembered });
    if (at !== generation) throw new AuthError("Not signed in.");
    return outcomeOf(data);
  }

  async function choose(repo) {
    const at = generation;
    const data = await sessionRequest({ action: "choose", owner: repo.owner, name: repo.name });
    if (at !== generation) throw new AuthError("Not signed in.");
    return outcomeOf(data);
  }

  async function fetchToken(at) {
    try {
      const data = await sessionRequest({ action: "token" });
      if (at !== generation) throw new AuthError("Not signed in.");
      remember(data);
    } catch (err) {
      if (err instanceof AuthError && at === generation) {
        memory = null;
        clearHint();
      }
      throw err;
    }
  }

  async function migrateLegacy(at) {
    await withLock(async () => {
      if (at !== generation) return;
      if (!hasLegacy()) return fetchToken(at);
      const legacy = readLegacy();
      const body = { action: "migrate", remembered: store.getItem(REPO_STORE) };
      if (legacy.accessToken) body.access_token = legacy.accessToken;
      if (legacy.refreshToken) body.refresh_token = legacy.refreshToken;
      try {
        const data = await sessionRequest(body);
        if (at !== generation) throw new AuthError("Not signed in.");
        if (!data.token) throw new AuthError("The session needs to sign in again.");
        remember(data);
        setup = { repo: data.repo };
      } catch (err) {
        if (!(err instanceof AuthError)) throw err;
        // Another tab may have migrated while this one had no lock; its cookie can still open the session.
        removeLegacy();
        try {
          await fetchToken(at);
          return;
        } catch (fallback) {
          if (at === generation) {
            memory = null;
            clearHint();
          }
          throw fallback;
        }
      }
    });
  }

  async function tokenForSession(at) {
    if (memory && memory.expiresAt - now() > RENEW_BEFORE) return memory.token;
    if (hasLegacy()) await migrateLegacy(at);
    else await fetchToken(at);
    if (!memory || at !== generation) throw new AuthError("Not signed in.");
    return memory.token;
  }

  function accessToken() {
    if (memory && memory.expiresAt - now() > RENEW_BEFORE) return Promise.resolve(memory.token);
    if (pending) return pending;
    const at = generation;
    const p = (async () => tokenForSession(at))().finally(() => {
      if (pending === p) pending = null;
    });
    pending = p;
    return p;
  }

  const callbackUrl = () => {
    const url = pageUrl();
    return `${url.origin}${url.pathname}`;
  };

  // Remembers the sign-in this browser is starting, so only its own return from GitHub is accepted.
  function newState({ install, popup = false }) {
    const state = [...random()].map((b) => b.toString(16).padStart(2, "0")).join("");
    store.setItem(STATE_STORE, JSON.stringify({ state, install, popup, at: now() }));
    return state;
  }

  // Notes that GitHub opened in a popup: its return then belongs to the page that opened it.
  function markPopup() {
    const pendingState = JSON.parse(store.getItem(STATE_STORE));
    store.setItem(STATE_STORE, JSON.stringify({ ...pendingState, popup: true }));
  }

  // The sign-in a return from GitHub belongs to, or null if it cannot be trusted.
  // After "Install & Authorize", GitHub sends the user through its own authorization redirect, which
  // drops our state (GitHub docs, "Generating a user access token when a user installs your app"):
  // a return without state is heeded only while an installation started here is under way.
  function trustedState(returned) {
    const pendingState = JSON.parse(store.getItem(STATE_STORE) || "null");
    if (!pendingState || now() - pendingState.at > SIGN_IN_LIFETIME) return null;
    if (returned ? returned !== pendingState.state : !pendingState.install) return null;
    return pendingState;
  }

  const authorizeUrl = (state) =>
    `https://github.com/login/oauth/authorize?client_id=${CLIENT_ID}&redirect_uri=${encodeURIComponent(callbackUrl())}&state=${state}`;
  const installUrl = (state) => `https://github.com/apps/${APP_SLUG}/installations/new?state=${state}`;

  // Resolves with the code GitHub sends back for `state` to the window it opened in, or rejects
  // if the user cancelled there.
  function codeFor(state) {
    return new Promise((resolve, reject) => {
      const listener = channel();
      listener.onmessage = ({ data }) => {
        if (data?.state !== state || !(data.code || data.cancelled)) return;
        if (!data.cancelled) listener.postMessage({ received: state }); // before close: a closed channel cannot post
        listener.close();
        if (data.cancelled) reject(new UserError("error.cancelled"));
        else resolve(data.code);
      };
    });
  }

  // Gives the code to the page that opened this window; true once that page has taken it.
  function handOff(code, state) {
    return new Promise((resolve) => {
      const link = channel();
      const timer = setTimeout(() => {
        link.close();
        resolve(false);
      }, HANDOFF_WAIT);
      link.onmessage = ({ data }) => {
        if (data?.received !== state) return;
        clearTimeout(timer);
        link.close();
        resolve(true);
      };
      link.postMessage({ code, state });
    });
  }

  // Opens GitHub in a popup to authorize Skizz (or to install it, which also authorizes), and resolves
  // once this page holds a session. Must run inside the click: browsers block popups opened later.
  // If popups are blocked anyway, the whole page goes to GitHub and comes back.
  async function signIn({ install = false, remembered = store.getItem(REPO_STORE) } = {}) {
    const at = ++generation; // a new sign-in supersedes any renewal still waiting on GitHub
    const state = newState({ install });
    const code = codeFor(state);
    const url = install ? installUrl(state) : authorizeUrl(state);
    if (!openPopup(url)) {
      goTo(url);
      return new Promise(() => {}); // this page is leaving for GitHub: nothing more to do here
    }
    markPopup();
    return loginWithCode(await code, remembered, at);
  }

  // After authorizing, when Skizz is installed nowhere: sends the GitHub window, still open, on to
  // GitHub's install screen, and resolves with the new setup once this page holds the session that comes back.
  // Returns false when no GitHub window answers (closed, or the page went to GitHub itself).
  async function continueWithInstall({ remembered = store.getItem(REPO_STORE) } = {}) {
    const at = ++generation;
    const state = newState({ install: true, popup: true });
    const code = codeFor(state);
    if (!(await askWindow({ next: installUrl(state), state }, "following"))) return false;
    return loginWithCode(await code, remembered, at);
  }

  /** Closes the GitHub window, if one is still waiting. */
  const closeSignInWindow = () => channel().postMessage({ close: true });

  // Sends a message to the GitHub window; true if it answers in time.
  function askWindow(message, answer) {
    return new Promise((resolve) => {
      const link = channel();
      const timer = setTimeout(() => {
        link.close();
        resolve(false);
      }, 3000);
      link.onmessage = ({ data }) => {
        if (data?.[answer] !== message.state) return;
        clearTimeout(timer);
        link.close();
        resolve(true);
      };
      link.postMessage(message);
    });
  }

  // In the GitHub window, once its code is handed off: goes on to the install screen if the page asks,
  // and closes when told to, or after a while.
  function followOpener() {
    const link = channel();
    const done = () => {
      clearTimeout(timer);
      link.close();
    };
    const timer = setTimeout(() => {
      done();
      closeWindow();
    }, FOLLOW_WAIT);
    link.onmessage = ({ data }) => {
      if (data?.next) {
        link.postMessage({ following: data.state });
        done();
        goTo(data.next);
      } else if (data?.close) {
        done();
        closeWindow();
      }
    };
  }

  // Called once at start-up. When this page is GitHub's return (?code= or ?error=): in the window
  // opened for GitHub, hands the code (or the cancellation) to the page that opened it, then waits
  // for what comes next (see followOpener);
  // in a tab that went to GitHub itself (popup blocked), exchanges the code here.
  // Returns "none", "handed-off", "redirected" or "signed-in".
  async function receiveCallback() {
    const url = pageUrl();
    const code = url.searchParams.get("code");
    const cancelled = url.searchParams.has("error"); // e.g. error=access_denied when the user cancels
    if (!code && !cancelled) return "none";
    history.replaceState(null, "", `${url.pathname}${url.hash}`); // the code must not stay in the address
    const pendingState = trustedState(url.searchParams.get("state"));
    if (!pendingState) throw new UserError("error.foreignReturn");
    // Without our state, anyone could have written this link: the code is dropped and GitHub is asked again,
    // which answers at once, with our state, for who is signed in there.
    if (!cancelled && !url.searchParams.get("state")) {
      goTo(authorizeUrl(pendingState.state));
      return "redirected";
    }
    store.removeItem(STATE_STORE);
    if (cancelled) {
      if (!pendingState.popup) throw new UserError("error.cancelled");
      channel().postMessage({ cancelled: true, state: pendingState.state });
      closeWindow();
      return "handed-off";
    }
    if (pendingState.popup && (await handOff(code, pendingState.state))) {
      followOpener();
      return "handed-off";
    }
    const at = ++generation;
    await loginWithCode(code, store.getItem(REPO_STORE), at); // no popup, or the page that opened it is gone
    return "signed-in";
  }

  // Called on start-up when a previous sign-out could not reach the server.
  async function reconcile() {
    if (!store.getItem(LOGOUT_STORE)) return;
    try {
      const res = await post({ action: "logout" }, true);
      if (res.ok) store.removeItem(LOGOUT_STORE);
    } catch {
      // still offline: the local state is already signed out
    }
  }

  // Who committed the drawing's files, from the server's token response.
  async function commitIdentity() {
    if (!memory?.commit) await accessToken();
    if (!memory?.commit) return undefined;
    return { ...memory.commit, ...(memory.coAuthor ? { coAuthor: memory.coAuthor } : {}) };
  }

  const isSignedIn = () => !store.getItem(LOGOUT_STORE) && Boolean(store.getItem(HINT_STORE) || memory || hasLegacy());

  // Who is signed in, for our own server (never the GitHub token). A session older than tickets is renewed.
  async function ticket() {
    if (!isSignedIn()) return null;
    await accessToken();
    return memory?.ticket ?? null;
  }

  // Kept for callers that explicitly ask for a fresh token; concurrent calls share one request.
  const renew = () => accessToken();

  function signOut() {
    generation++;
    memory = null;
    pending = null;
    setup = null;
    removeLegacy();
    clearHint();
    store.setItem(LOGOUT_STORE, "1");
    return post({ action: "logout" }, true).then((res) => {
      if (res.ok) store.removeItem(LOGOUT_STORE);
    }).catch(() => {});
  }

  return {
    ticket,
    get signedIn() {
      return isSignedIn();
    },
    signIn,
    continueWithInstall,
    choose,
    closeSignInWindow,
    receiveCallback,
    reconcile,
    takeSetup: () => {
      const value = setup;
      setup = null;
      return value;
    },
    accessToken,
    commitIdentity,
    renew,
    signOut,
  };
}
