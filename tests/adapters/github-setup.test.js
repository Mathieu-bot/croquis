import { test } from "node:test";
import assert from "node:assert/strict";
import { findDrawingsRepo } from "../../src/adapters/github-setup.js";

// A fake GitHub: installations (all repositories or selected ones), the user's repositories, and
// whether this user may create one.
function github({ installations = [], owned = [], canCreate = true, createdIsReached = true }) {
  const calls = [];
  const reach = (i) => (i.all ? (i.org ? [] : owned) : i.repos); // an organization sees none of the user's own repositories
  const request = async (url, { method = "GET", body } = {}) => {
    calls.push(`${method} ${url.replace("https://api.github.com", "")}`);
    if (url.endsWith("/user/installations?per_page=100")) {
      return { installations: installations.map((i, id) => ({ id, account: { login: i.org ?? "me" }, repository_selection: i.all ? "all" : "selected" })) };
    }
    const m = url.match(/installations\/(\d+)\/repositories/);
    if (m) return { repositories: reach(installations[m[1]]).map((name) => ({ name, owner: { login: "me" } })) };
    if (method === "POST" && url.endsWith("/user/repos")) {
      if (!canCreate) throw Object.assign(new Error("GitHub 403"), { status: 403 });
      owned.push(body.name);
      if (createdIsReached) for (const i of installations) if (!i.all) i.repos.push(body.name);
      return { name: body.name, owner: { login: "me" } };
    }
    throw new Error(`unexpected ${url}`);
  };
  return { request, calls };
}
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
  assert.deepEqual(await findDrawingsRepo(github({ installations: [{ repos: [] }], createdIsReached: false }).request, null), { needsInstall: true });
  assert.deepEqual(await findDrawingsRepo(github({ installations: [{ all: true }], canCreate: false }).request, null), { needsInstall: true });
});

test("an installation on all of an organization's repositories does not count for the user's new repository", async () => {
  const { request } = github({ installations: [{ all: true, org: "school" }], owned: [], createdIsReached: false });
  assert.deepEqual(await findDrawingsRepo(request, null), { needsInstall: true });
});
