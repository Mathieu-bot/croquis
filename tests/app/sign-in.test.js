import { test } from "node:test";
import assert from "node:assert/strict";
import { AuthError } from "../../src/ports/storage.js";
import { createSignIn, REPO_STORE, LISTING_STORE } from "../../src/app/sign-in.js";

const me = (name) => ({ owner: "me", name });
const settle = () => new Promise((r) => setTimeout(r, 0));

// Sign-in with every collaborator faked. `found` is what each server setup returns, in turn.
function world({ found = [], signedIn = false, stored = {}, listing = async () => {}, install = true, setup = null } = {}) {
  const store = new Map(Object.entries(stored));
  const seen = []; // what the user saw, in order
  let choicePick = null;
  let nextSetup = setup;
  const deps = {
    session: {
      signedIn,
      signIn: async (options) => {
        seen.push(`github ${options.install ? "install" : "authorize"}`);
        return found.shift() ?? { needsInstall: true };
      },
      continueWithInstall: async () => (install ? found.shift() ?? { needsInstall: true } : false),
      choose: async (repo) => {
        seen.push(`chose ${repo.owner}/${repo.name}`);
        return { repo };
      },
      takeSetup: () => {
        const value = nextSetup;
        nextSetup = null;
        return value;
      },
      signOut: async () => seen.push("signed out"),
      closeSignInWindow: () => seen.push("window closed"),
    },
    store: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    workspace: {
      fetchListing: () => listing(),
      restoreListing: (kept) => seen.push(`kept listing of ${kept.repo}`),
    },
    engine: { current: null, exclusive: (fn) => fn(), flush: () => {} },
    useRepo: (repo) => seen.push(`repo ${repo.owner}/${repo.name}`),
    followAddress: async () => seen.push("drawings"),
    screen: {
      showStep: (step, help) => seen.push(`step ${step}${help?.install ? " (install)" : ""}`),
      showChoices: (choices, pick) => {
        seen.push(`choices ${choices.map((r) => r.name).join(",")}`);
        choicePick = pick;
      },
      showWelcome: (reason) => seen.push(`welcome${reason ? ` ${reason}` : ""}`),
      showOpeningDrawings: () => seen.push("loading"),
      refreshHome: () => seen.push("home refreshed"),
      showError: (err) => seen.push(`error ${err.message}`),
      showFailure: (err) => seen.push(`failure ${err.message}`),
    },
  };
  return { signIn: createSignIn(deps), seen, store, pick: (repo) => choicePick(repo) };
}

test("a new user with Skizz installed nowhere: the same GitHub window goes on to install, then the drawings open", async () => {
  const w = world({ found: [{ needsInstall: true }, { repo: me("skizz-drawings") }] });
  await w.signIn.signIn();
  assert.deepEqual(w.seen, [
    "step github", "github authorize", "step repo", "step github (install)", "step repo", "window closed",
    "step open", "repo me/skizz-drawings", "drawings",
  ]);
  assert.equal(w.store.get(REPO_STORE), "me/skizz-drawings");
});

test("a new user who closes the GitHub window before installing is back on the welcome screen, and the next click installs", async () => {
  const w = world({ found: [{ needsInstall: true }], install: false });
  await w.signIn.signIn();
  assert.deepEqual(w.seen.slice(-2), ["window closed", "welcome needs-install"]);
  w.seen.length = 0;
  await w.signIn.signIn();
  assert.equal(w.seen[1], "github install");
});

test("a returning user with a kept listing sees the drawings at once, without looking for the repository", async () => {
  const stored = { [REPO_STORE]: "me/art", [LISTING_STORE]: JSON.stringify({ repo: "me/art", entries: [] }) };
  const w = world({ signedIn: true, stored });
  await w.signIn.start("none");
  assert.deepEqual(w.seen, ["repo me/art", "kept listing of me/art", "drawings", "home refreshed"]);
});

test("a returning user whose repository is gone is signed out back to the welcome screen", async () => {
  const gone = Object.assign(new Error("GitHub 404"), { status: 404 });
  const listing = async () => { throw gone; };
  const stored = { [REPO_STORE]: "me/old", [LISTING_STORE]: JSON.stringify({ repo: "me/old", entries: [] }) };
  const w = world({ signedIn: true, stored, listing });
  await w.signIn.start("none");
  await settle();
  assert.deepEqual(w.seen.slice(-3), ["drawings", "signed out", "welcome"]);
  assert.equal(w.store.get(REPO_STORE), undefined);
  assert.equal(w.store.get(LISTING_STORE), undefined);
});

test("a direct return from GitHub opens the repository setup the session kept", async () => {
  const w = world({ setup: { repo: me("art") } });
  await w.signIn.start("signed-in");
  assert.deepEqual(w.seen, ["step repo", "window closed", "step open", "repo me/art", "drawings"]);
  assert.equal(w.store.get(REPO_STORE), "me/art");
});

test("several repositories: the user picks one, and it opens once", async () => {
  const w = world({ found: [{ choices: [me("a"), me("b")] }] });
  await w.signIn.signIn();
  assert.equal(w.seen.at(-1), "choices a,b");
  w.pick(me("b"));
  await settle();
  assert.deepEqual(w.seen.slice(-4), ["step open", "chose me/b", "repo me/b", "drawings"], "the pick shows at once that the drawings open");
  assert.equal(w.store.get(REPO_STORE), "me/b");
});

test("an ended session shows the welcome screen, without an error", async () => {
  const listing = async () => {
    throw new AuthError("expired");
  };
  const w = world({ signedIn: true, stored: { [REPO_STORE]: "me/art" }, listing });
  await w.signIn.start("none");
  await settle();
  assert.deepEqual(w.seen.slice(-1), ["welcome"]);
});

test("a first visit shows the welcome screen; a refused return from GitHub leaves its message alone", async () => {
  const first = world();
  await first.signIn.start("none");
  assert.deepEqual(first.seen, ["welcome"]);
  const refused = world();
  await refused.signIn.start("refused");
  assert.deepEqual(refused.seen, []);
});

test("installed but on no usable repository: the user is told to change it, never sent back to the install screen", async () => {
  const w = world({ found: [{ needsInstall: true, installed: true }] });
  await w.signIn.signIn();
  assert.deepEqual(w.seen.slice(-2), ["window closed", "welcome needs-repo"]);
  w.seen.length = 0;
  await w.signIn.signIn();
  assert.equal(w.seen[1], "github authorize");
});
