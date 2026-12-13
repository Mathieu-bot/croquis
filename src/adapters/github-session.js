// The GitHub session of the Skizz GitHub App (D6). The user signs in on GitHub in a popup, so an open
// drawing stays open; the code comes back to the page that asked for it, which exchanges it through our
// Pages Function (functions/api/github/token.js). The tokens stay in this browser only (F8).
import { AuthError } from "../ports/storage.js";
import { UserError } from "../domain/errors.js";

const CLIENT_ID = "Iv23liOY7XXrUC9H2OIf";
const APP_SLUG = "skizz-app";
const SESSION_STORE = "skizz-github-session";
const STATE_STORE = "skizz-signin-state";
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
  // One renewal at a time across this browser's tabs: they share the session.
  withLock = (fn) => (globalThis.navigator?.locks ? navigator.locks.request("skizz-renew", fn) : fn()),
} = {}) {
  let renewing = null;
  // Bumped when a sign-in starts and when the session ends: an exchange begun before must not save its
  // tokens afterwards, which would bring back a signed-out session or the previous account.
  let generation = 0;

  const load = () => JSON.parse(store.getItem(SESSION_STORE) || "null");
  const save = (tokens) => {
    const at = now();
    store.setItem(SESSION_STORE, JSON.stringify({
      accessToken: tokens.access_token,
      expiresAt: at + tokens.expires_in * 1000,
      refreshToken: tokens.refresh_token,
      refreshExpiresAt: at + tokens.refresh_token_expires_in * 1000,
      ticket: tokens.ticket,
    }));
  };

  // Exchanges a code or a renewal token through our server, which holds the app secret.
  async function exchange(body) {
    const at = generation;
    let res;
    try {
      res = await fetchFn("/api/github/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      throw new UserError("error.serverOffline");
    }
    if (res.status === 401) throw new AuthError("GitHub refused the sign-in code or the renewal.");
    if (!res.ok) throw new UserError("error.serverFailed", { status: res.status });
    const tokens = await res.json();
    if (at === generation) save(tokens); // the session may have been signed out or replaced while waiting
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
    const pending = JSON.parse(store.getItem(STATE_STORE));
    store.setItem(STATE_STORE, JSON.stringify({ ...pending, popup: true }));
  }

  // The sign-in a return from GitHub belongs to, or null if it cannot be trusted.
  // After "Install & Authorize", GitHub sends the user through its own authorization redirect, which
  // drops our state (GitHub docs, "Generating a user access token when a user installs your app"):
  // a return without state is heeded only while an installation started here is under way.
  function trustedState(returned) {
    const pending = JSON.parse(store.getItem(STATE_STORE) || "null");
    if (!pending || now() - pending.at > SIGN_IN_LIFETIME) return null;
    if (returned ? returned !== pending.state : !pending.install) return null;
    return pending;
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
  async function signIn({ install = false } = {}) {
    generation++; // a new sign-in supersedes any renewal still waiting on GitHub
    const state = newState({ install });
    const code = codeFor(state);
    const url = install ? installUrl(state) : authorizeUrl(state);
    if (!openPopup(url)) {
      goTo(url);
      return new Promise(() => {}); // this page is leaving for GitHub: nothing more to do here
    }
    markPopup();
    await exchange({ code: await code });
  }

  // After authorizing, when Skizz is installed nowhere: sends the GitHub window, still open, on to
  // GitHub's install screen, and resolves once this page holds the session that comes back.
  // Returns false when no GitHub window answers (closed, or the page went to GitHub itself).
  async function continueWithInstall() {
    generation++;
    const state = newState({ install: true, popup: true });
    const code = codeFor(state);
    if (!(await askWindow({ next: installUrl(state), state }, "following"))) return false;
    await exchange({ code: await code });
    return true;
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
    const pending = trustedState(url.searchParams.get("state"));
    if (!pending) throw new UserError("error.foreignReturn");
    // Without our state, anyone could have written this link: the code is dropped and GitHub is asked again,
    // which answers at once, with our state, for who is signed in there.
    if (!cancelled && !url.searchParams.get("state")) {
      goTo(authorizeUrl(pending.state));
      return "redirected";
    }
    store.removeItem(STATE_STORE);
    if (cancelled) {
      if (!pending.popup) throw new UserError("error.cancelled");
      channel().postMessage({ cancelled: true, state: pending.state });
      closeWindow();
      return "handed-off";
    }
    if (pending.popup && (await handOff(code, pending.state))) {
      followOpener();
      return "handed-off";
    }
    await exchange({ code }); // no popup, or the page that opened it is gone
    return "signed-in";
  }

  // A current access token, renewed first when it is about to expire. Throws AuthError when the
  // session cannot be renewed: the user must sign in again.
  async function accessToken() {
    const session = load();
    if (!session) throw new AuthError("Not signed in.");
    if (session.expiresAt - now() > RENEW_BEFORE) return session.accessToken;
    await renew();
    return load().accessToken;
  }

  // One renewal at a time, in this tab and across tabs: GitHub replaces the renewal token at each
  // use, so a second renewal would send a token that is already spent, and its refusal must not
  // erase the session another tab just renewed.
  function renew() {
    const seen = load()?.refreshToken;
    renewing ??= withLock(async () => {
      const session = load();
      if (session && session.refreshToken !== seen) return; // another tab renewed it meanwhile
      if (!session || session.refreshExpiresAt <= now()) {
        store.removeItem(SESSION_STORE);
        throw new AuthError("The session has ended.");
      }
      try {
        await exchange({ refresh_token: session.refreshToken });
      } catch (err) {
        if (err instanceof AuthError && load()?.refreshToken === session.refreshToken) store.removeItem(SESSION_STORE);
        throw err;
      }
    }).finally(() => (renewing = null));
    return renewing;
  }

  // Who is signed in, for our own server (never the GitHub token). A session older than tickets is renewed.
  async function ticket() {
    if (!load()) return null;
    await accessToken();
    if (!load().ticket) await renew();
    return load().ticket ?? null;
  }

  return {
    ticket,
    get signedIn() {
      return load() !== null;
    },
    signIn,
    continueWithInstall,
    closeSignInWindow,
    receiveCallback,
    accessToken,
    renew,
    signOut: () => {
      generation++; // an exchange in flight must not save its tokens after this
      store.removeItem(SESSION_STORE);
    },
  };
}
