// Sign-in, from the click to the open drawings, and the start of a visit: a returning user goes
// straight to the repository opened last time, shown at once from the listing kept in this browser.
import { AuthError } from "../ports/storage.js";

export const REPO_STORE = "skizz-drawings-repo"; // "owner/name" of the drawings repository opened last
export const LISTING_STORE = "skizz-listing"; // its last listing, shown at once on the next visit

/**
 * @param {object} deps
 * @param {import("../ports/session.js").Session} deps.session
 * @param {Pick<Storage, "getItem" | "setItem" | "removeItem">} deps.store   localStorage in the page
 * @param {ReturnType<import("./workspace.js").createWorkspace>} deps.workspace
 * @param {ReturnType<import("./sync-engine.js").createSyncEngine>} deps.engine
 * @param {(repo: Repo) => void} deps.useRepo   points the storage at `repo`
 * @param {() => Promise<void>} deps.followAddress   shows what the address names: home or a drawing
 * @param {object} deps.screen
 * @param {(step: "github" | "repo" | "open", help?: { install: boolean, reopen: () => void }) => void} deps.screen.showStep
 * @param {(choices: Repo[], pick: (repo: Repo) => void) => void} deps.screen.showChoices
 * @param {(reason?: "needs-install" | "needs-repo") => void} deps.screen.showWelcome
 * @param {() => void} deps.screen.showOpeningDrawings   the plain loading screen of a returning user
 * @param {() => void} deps.screen.refreshHome   redraws the home screen
 * @param {(err: Error) => void} deps.screen.showError   an error while drawings are on screen
 * @param {(err: Error) => void} deps.screen.showFailure   sign-in failed: back to the welcome screen
 * @typedef {{ owner: string, name: string }} Repo
 */
export function createSignIn({ session, store, workspace, engine, useRepo, followAddress, screen }) {
  let installNext = false; // true once Skizz is known to be installed nowhere: the next click opens GitHub's install screen

  // The whole sign-in, from the click. It starts by authorizing, which GitHub passes through without a
  // screen for a user who already did; GitHub's install screen comes next only if Skizz is installed
  // nowhere. Starting with the install screen would strand a user who already installed it: GitHub then
  // offers its settings, and never comes back.
  async function signIn({ install = installNext } = {}) {
    screen.showStep("github", { install, reopen: () => retry({ install }) });
    const found = await session.signIn({ install, remembered: store.getItem(REPO_STORE) });
    await openDrawingsRepo(found);
  }

  const retry = (options) => signIn(options).catch(screen.showFailure);

  // Once signed in: opens the drawings repository the server found (it creates it if needed).
  async function openDrawingsRepo(found, { quiet = false } = {}) {
    if (!quiet) screen.showStep("repo");
    if (!found) return screen.showWelcome();
    if (found.needsInstall && !found.installed && !quiet) {
      // The GitHub window, still open after authorizing, goes on to the install screen.
      screen.showStep("github", { install: true, reopen: () => retry({ install: true }) });
      const next = await session.continueWithInstall({ remembered: store.getItem(REPO_STORE) });
      if (next) {
        screen.showStep("repo");
        found = next;
      }
    }
    session.closeSignInWindow();
    // GitHub's install screen is a dead end once Skizz is installed: the next click only authorizes then.
    installNext = Boolean(found.needsInstall) && !found.installed;
    if (found.needsInstall) {
      store.removeItem(REPO_STORE);
      return screen.showWelcome(found.installed ? "needs-repo" : quiet ? undefined : "needs-install");
    }
    if (quiet) screen.showOpeningDrawings();
    if (found.choices) {
      return screen.showChoices(found.choices, (repo) => {
        screen.showStep("open");
        session.choose(repo).then(() => connect(repo)).catch(screen.showFailure);
      });
    }
    if (!quiet) screen.showStep("open");
    await connect(found.repo);
  }

  // A returning user: opens the repository of last time directly, without looking for it again on
  // GitHub. Only if it is gone, or Skizz lost access to it, is the session ended so signing in starts over.
  async function reopenDrawings() {
    const remembered = store.getItem(REPO_STORE);
    const [owner, name] = remembered.split("/");
    const kept = JSON.parse(store.getItem(LISTING_STORE) || "null");
    try {
      if (kept?.repo !== remembered) {
        screen.showOpeningDrawings();
        return await connect({ owner, name });
      }
      // At once: the drawings as they were last time (or the linked drawing, which lists again before
      // opening). Then the current listing, in the queue like any operation.
      useRepo({ owner, name });
      workspace.restoreListing(kept);
      await followAddress();
      try {
        await engine.exclusive(() => workspace.fetchListing());
        if (!engine.current) screen.refreshHome();
      } catch (err) {
        if (err.status === 403 || err.status === 404) throw err;
        screen.showError(err); // offline: the kept drawings stay on screen
      }
    } catch (err) {
      if (err.status !== 403 && err.status !== 404) throw err;
      // The repository is gone, or Skizz lost access to it: start a fresh sign-in.
      store.removeItem(REPO_STORE);
      store.removeItem(LISTING_STORE);
      await session.signOut();
      screen.showWelcome();
    }
  }

  async function connect(repo) {
    useRepo(repo);
    await workspace.fetchListing();
    store.setItem(REPO_STORE, `${repo.owner}/${repo.name}`);
    await followAddress();
    if (engine.current?.dirty) engine.flush(); // edits left unsaved by an expired token go out with the new one
  }

  /**
   * The right screen at once, when the page starts.
   * @param {"none" | "signed-in" | "refused"} back   what the return from GitHub gave, if this page is one
   */
  function start(back) {
    if (back === "signed-in") {
      const found = session.takeSetup();
      return found ? openDrawingsRepo(found).catch(screen.showFailure) : screen.showWelcome();
    }
    if (session.signedIn && store.getItem(REPO_STORE)) {
      return reopenDrawings().catch((err) => (err instanceof AuthError ? screen.showWelcome() : screen.showFailure(err))); // an ended session: just sign in again
    }
    if (back === "none") screen.showWelcome();
  }

  return { signIn, start };
}
