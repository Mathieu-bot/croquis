import { test } from "node:test";
import assert from "node:assert/strict";
import { findDrawingsRepo as findRepo } from "../../functions/_lib/github-repos.js";

// A fake GitHub: installations (all repositories or selected ones), the user's repositories, and
// whether this user may create one.
function github({ installations = [], owned = [], canCreate = true, createdIsReached = true, traits = {}, absentStatus = 404 }) {
  const calls = [];
  const bodies = [];
  const ids = new Map();
  const idFor = (name) => {
    if (!ids.has(name)) ids.set(name, 700 + ids.size);
    return ids.get(name);
  };
  const reach = (i) => (i.all ? (i.org ? [] : owned) : i.repos); // an organization sees none of the user's own repositories
  const request = async (url, { method = "GET", body } = {}) => {
    calls.push(`${method} ${url.replace("https://api.github.com", "")}`);
    if (body) bodies.push({ method, url, body });
    if (url.endsWith("/user/installations?per_page=100")) {
      return { installations: installations.map((i, id) => ({ id, account: { login: i.login ?? i.org ?? "me", type: i.org ? "Organization" : "User" }, repository_selection: i.all ? "all" : "selected", ...(i.suspended ? { suspended_at: "2026-01-01T00:00:00Z" } : {}) })) };
    }
    if (url.endsWith("/user")) return { login: "me" };
    const one = url.match(/\/repos\/([^/?]+)\/([^/?]+)$/);
    if (one) {
      if (one[1] === "me" && owned.includes(one[2]) && installations.some((i) => i.all && !i.org && !i.login)) return { id: idFor(one[2]), name: one[2], owner: { login: "me" } };
      throw Object.assign(new Error(`GitHub ${absentStatus}`), { status: absentStatus });
    }
    const m = url.match(/installations\/(\d+)\/repositories/);
    if (m) {
      const page = Number(new URL(url).searchParams.get("page"));
      return { repositories: reach(installations[m[1]]).slice((page - 1) * 100, page * 100).map((name) => ({ id: idFor(name), name, owner: { login: "me" }, ...traits[name] })) };
    }
    if (method === "POST" && url.endsWith("/user/repos")) {
      if (owned.includes(body.name)) throw Object.assign(new Error("GitHub 422"), { status: 422 });
      if (!canCreate) throw Object.assign(new Error("GitHub 403"), { status: 403 });
      owned.push(body.name);
      if (createdIsReached) for (const i of installations) if (!i.all) i.repos.push(body.name);
      return { id: idFor(body.name), name: body.name, owner: { login: "me" } };
    }
    throw new Error(`unexpected ${url}`);
  };
  return { request, calls, bodies };
}
const strip = (outcome) => {
  if (outcome.repo) return { repo: { owner: outcome.repo.owner, name: outcome.repo.name } };
  if (outcome.choices) return { choices: outcome.choices.map(({ owner, name }) => ({ owner, name })) };
  return outcome;
};
const findDrawingsRepo = async (request, remembered) => strip(await findRepo(request, remembered));
const repo = (name) => ({ repo: { owner: "me", name } });

test("not installed anywhere: Skizz must be installed, and nothing is created before", async () => {
  const { request, calls } = github({});
  assert.deepEqual(await findDrawingsRepo(request, null), { needsInstall: true });
  assert.ok(!calls.includes("POST /user/repos"));
});

test("installed on all repositories: skizz-drawings is created once, then found", async () => {
  const gh = github({ installations: [{ all: true }], owned: ["site", "notes"] });
  assert.deepEqual(await findDrawingsRepo(gh.request, null), repo("skizz-drawings"));
  assert.deepEqual(await findDrawingsRepo(gh.request, null), repo("skizz-drawings"));
  assert.equal(gh.calls.filter((c) => c === "POST /user/repos").length, 1);
});

test("on all repositories, the drawings repository is found among more than a hundred, never created again", async () => {
  const many = Array.from({ length: 150 }, (_, i) => `repo-${i}`);
  const gh = github({ installations: [{ all: true }], owned: [...many, "skizz-drawings"] });
  assert.deepEqual(await findDrawingsRepo(gh.request, null), repo("skizz-drawings"));
  assert.ok(!gh.calls.includes("POST /user/repos"));
});

test("on all repositories, the repository from Croquis is found; with both, the user picks", async () => {
  assert.deepEqual(await findDrawingsRepo(github({ installations: [{ all: true }], owned: ["croquis-dessins"] }).request, null), repo("croquis-dessins"));
  const both = github({ installations: [{ all: true }], owned: ["croquis-dessins", "skizz-drawings"] });
  assert.deepEqual(await findDrawingsRepo(both.request, null), { choices: [{ owner: "me", name: "skizz-drawings" }, { owner: "me", name: "croquis-dessins" }] });
});

test("selected repositories are read page after page", async () => {
  const many = Array.from({ length: 150 }, (_, i) => `repo-${i}`);
  assert.deepEqual(await findDrawingsRepo(github({ installations: [{ repos: [...many, "skizz-drawings"] }] }).request, null), repo("skizz-drawings"));
});

test("the repository chosen before wins, on all repositories too", async () => {
  const { request } = github({ installations: [{ all: true }], owned: ["croquis-dessins", "site"] });
  assert.deepEqual(await findDrawingsRepo(request, "me/croquis-dessins"), repo("croquis-dessins"));
});

test("installed on chosen repositories: one is used, several are offered", async () => {
  assert.deepEqual(await findDrawingsRepo(github({ installations: [{ repos: ["croquis-dessins"] }] }).request, null), repo("croquis-dessins"));
  assert.deepEqual(await findDrawingsRepo(github({ installations: [{ repos: ["a", "b"] }] }).request, null), { choices: [{ owner: "me", name: "a" }, { owner: "me", name: "b" }] });
  assert.deepEqual(await findDrawingsRepo(github({ installations: [{ repos: ["a", "skizz-drawings"] }] }).request, null), repo("skizz-drawings"));
});

test("installed on no repository: the new one is used only if the installation reaches it", async () => {
  assert.deepEqual(await findDrawingsRepo(github({ installations: [{ repos: [] }] }).request, null), repo("skizz-drawings"));
  assert.deepEqual(await findDrawingsRepo(github({ installations: [{ repos: [] }], createdIsReached: false }).request, null), { needsInstall: true, installed: true });
  assert.deepEqual(await findDrawingsRepo(github({ installations: [{ all: true }], canCreate: false }).request, null), { needsInstall: true, installed: true });
});

test("an installation on all of an organization's repositories does not count for the user's new repository", async () => {
  const { request } = github({ installations: [{ all: true, org: "school" }], owned: [], createdIsReached: false });
  assert.deepEqual(await findDrawingsRepo(request, null), { needsInstall: true, installed: true });
});

test("an installation on another account's repositories is not taken for the user's own", async () => {
  // Seen for real: the probes went to another account's repositories (404) while the creation landed on
  // the signed-in account, where the name was taken (422) — an endless "install Skizz" loop.
  const { request } = github({ installations: [{ all: true, login: "friend" }, { all: true }], owned: ["skizz-drawings"] });
  assert.deepEqual(await findDrawingsRepo(request, null), repo("skizz-drawings"));
});

test("a public, archived or read-only repository is not taken for the drawings on Skizz's own say", async () => {
  const open = github({ installations: [{ repos: ["site"] }], traits: { site: { private: false } } });
  assert.deepEqual(await findDrawingsRepo(open.request, null), repo("skizz-drawings"));
  const frozen = github({ installations: [{ repos: ["old", "theirs"] }], traits: { old: { archived: true }, theirs: { permissions: { push: false } } } });
  assert.deepEqual(await findDrawingsRepo(frozen.request, null), repo("skizz-drawings"));
  const mixed = github({ installations: [{ repos: ["site", "notes"] }], traits: { site: { private: false }, notes: { private: true } } });
  assert.deepEqual(await findDrawingsRepo(mixed.request, null), repo("notes"));
});

test("skizz-drawings exists but was not given to Skizz: the user is sent to the settings, not to an error", async () => {
  const gh = github({ installations: [{ repos: [] }], owned: ["skizz-drawings"] });
  assert.deepEqual(await findDrawingsRepo(gh.request, null), { needsInstall: true, installed: true });
});

test("a refused lookup (a rate limit) is not taken for a missing repository", async () => {
  const gh = github({ installations: [{ all: true }], owned: [], absentStatus: 403 });
  await assert.rejects(findDrawingsRepo(gh.request, null), (err) => err.status === 403);
  assert.ok(!gh.calls.includes("POST /user/repos"), "nothing is created on a guess");
});

const outcomes = async (request, remembered) => findRepo(request, remembered);

test("repository ids and installation ids travel with the result and new repositories start empty", async () => {
  const all = github({ installations: [{ all: true }], owned: [] });
  const created = await outcomes(all.request, null);
  assert.equal(created.repo.owner, "me");
  assert.equal(created.repo.name, "skizz-drawings");
  assert.equal(created.repo.installationId, 0);
  assert.equal(Number.isInteger(created.repo.id), true);
  assert.equal(all.bodies.find((b) => b.method === "POST").body.auto_init, false);
  const chosenList = github({ installations: [{ all: true }], owned: ["skizz-drawings", "croquis-dessins"] });
  const choices = await outcomes(chosenList.request, null);
  assert.equal(choices.choices.every((c) => Number.isInteger(c.id) && c.installationId === 0), true);
  const selected = github({ installations: [{ repos: ["skizz-drawings"] }] });
  const picked = await outcomes(selected.request, null);
  assert.equal(picked.repo.installationId, 0);
  assert.equal(Number.isInteger(picked.repo.id), true);
});

test("a suspended installation is ignored", async () => {
  const gh = github({ installations: [{ all: true, suspended: true }], owned: [], canCreate: false });
  assert.deepEqual(await findDrawingsRepo(gh.request, null), { needsInstall: true, installed: true });
});
