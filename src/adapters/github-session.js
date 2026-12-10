// The GitHub session of the Skizz GitHub App (D6). The user signs in on GitHub in a popup, so an open
// drawing stays open; the code comes back to the page that asked for it, which exchanges it through our
// Pages Function (functions/api/github/token.js). The tokens stay in this browser only (F8).
import { AuthError } from "../ports/storage.js";

export const CLIENT_ID = "Iv23liOY7XXrUC9H2OIf";
export const APP_SLUG = "skizz-app";
const SESSION_STORE = "skizz-github-session";
const STATE_STORE = "skizz-signin-state";
const CHANNEL = "skizz-signin";
const RENEW_BEFORE = 5 * 60 * 1000; // renew a token that expires within 5 minutes
const HANDOFF_WAIT = 1500; // how long a callback page waits for the page that asked for the sign-in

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
} = {}) {
  let renewing = null;

  const load = () => JSON.parse(store.getItem(SESSION_STORE) || "null");
  const save = (tokens) => {
    const at = now();
    store.setItem(SESSION_STORE, JSON.stringify({
      accessToken: tokens.access_token,
      expiresAt: at + tokens.expires_in * 1000,
      refreshToken: tokens.refresh_token,
      refreshExpiresAt: at + tokens.refresh_token_expires_in * 1000,
    }));
  };

  // Exchanges a code or a renewal token through our server, which holds the app secret.
  async function exchange(body) {
    let res;
    try {
      res = await fetchFn("/api/github/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      throw new Error("Pas de connexion au serveur de Skizz : vérifie ton réseau.");
    }
    if (res.status === 401) throw new AuthError("GitHub refused the sign-in code or the renewal.");
    if (!res.ok) throw new Error(`Le serveur de Skizz n'a pas pu te connecter (code ${res.status}), réessaie.`);
    save(await res.json());
  }

  const callbackUrl = () => {
    const url = pageUrl();
    return `${url.origin}${url.pathname}`;
  };

  function newState() {
    const state = [...random()].map((b) => b.toString(16).padStart(2, "0")).join("");
    store.setItem(STATE_STORE, state);
    return state;
  }

  // Opens GitHub to authorize Skizz (or to install it, which also authorizes), and resolves once this
  // page holds a session. If popups are blocked, the whole page goes to GitHub and comes back.
  function signIn({ install = false } = {}) {
    const state = newState();
    const url = install
      ? `https://github.com/apps/${APP_SLUG}/installations/new?state=${state}`
      : `https://github.com/login/oauth/authorize?client_id=${CLIENT_ID}&redirect_uri=${encodeURIComponent(callbackUrl())}&state=${state}`;
    return new Promise((resolve, reject) => {
      const listener = channel();
      listener.onmessage = async ({ data }) => {
        if (data?.state !== state || !data.code) return;
        listener.postMessage({ received: state });
        listener.close();
        try {
          await exchange({ code: data.code });
          resolve();
        } catch (err) {
          reject(err);
        }
      };
      if (!openPopup(url)) {
        listener.close();
        goTo(url);
      }
    });
  }

  // Called once at start-up. When this page is GitHub's redirect back (it carries ?code=&state=), hands
  // the code to the page that asked for it, or exchanges it here if no page answers (popup blocked,
  // or the user started from this tab). Returns "none", "handed-off" or "signed-in".
  async function receiveCallback() {
    const url = pageUrl();
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    if (!code) return "none";
    history.replaceState(null, "", `${url.pathname}${url.hash}`); // the code must not stay in the address
    if (!state || state !== store.getItem(STATE_STORE)) throw new Error("Connexion refusée : ce lien de retour de GitHub ne vient pas de cette page. Réessaie.");
    store.removeItem(STATE_STORE);
    const handedOff = await new Promise((resolve) => {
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
    if (handedOff) return "handed-off";
    await exchange({ code });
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

  // One renewal at a time: GitHub replaces the renewal token at each use, so a second parallel
  // renewal would send a token that is already spent.
  function renew() {
    renewing ??= (async () => {
      const session = load();
      if (!session || session.refreshExpiresAt <= now()) {
        store.removeItem(SESSION_STORE);
        throw new AuthError("The session has ended.");
      }
      try {
        await exchange({ refresh_token: session.refreshToken });
      } catch (err) {
        if (err instanceof AuthError) store.removeItem(SESSION_STORE);
        throw err;
      }
    })().finally(() => (renewing = null));
    return renewing;
  }

  return {
    get signedIn() {
      return load() !== null;
    },
    signIn,
    receiveCallback,
    accessToken,
    renew,
    signOut: () => store.removeItem(SESSION_STORE),
  };
}
