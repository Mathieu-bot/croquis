import { test } from "node:test";
import assert from "node:assert/strict";
import { findDrawingsRepo } from "../../src/adapters/github-setup.js";

// A fake GitHub: installations with their repositories, and whether this user may create a repository.
function github({ installations = [], canCreate = true, createdIsReached = true }) {
  const calls = [];
  const request = async (url, { method = "GET", body } = {}) => {
    calls.push(`${method} ${url.replace("https://api.github.com", "")}`);
    if (url.endsWith("/user/installations?per_page=100")) return { installations: installations.map((repos, id) => ({ id })) };
    const m = url.match(/installations\/(\d+)\/repositories/);
    if (m) return { repositories: installations[m[1]].map((name) => ({ name, owner: { login: "me" } })) };
    if (method === "POST" && url.endsWith("/user/repos")) {
      if (!canCreate) throw Object.assign(new Error("GitHub 403"), { status: 403 });
      if (createdIsReached && installations.length) installations[0].push(body.name);
      return { name: body.name, owner: { login: "me" } };
    }
    throw new Error(`unexpected ${url}`);
  };
  return { request, calls };
}

test("the one repository Skizz is installed on is the drawings repository", async () => {
  const { request } = github({ installations: [["croquis-dessins"]] });
  assert.deepEqual(await findDrawingsRepo(request, null), { repo: { owner: "me", name: "croquis-dessins" } });
});

test("with several, the one chosen before wins, otherwise the user chooses", async () => {
  const { request } = github({ installations: [["a", "b"]] });
  assert.deepEqual(await findDrawingsRepo(request, "me/b"), { repo: { owner: "me", name: "b" } });
  assert.deepEqual(await findDrawingsRepo(request, null), { choices: [{ owner: "me", name: "a" }, { owner: "me", name: "b" }] });
});

test("installed on no repository: Skizz creates skizz-drawings and uses it when the installation reaches it", async () => {
  const { request, calls } = github({ installations: [[]] });
  assert.deepEqual(await findDrawingsRepo(request, null), { repo: { owner: "me", name: "skizz-drawings" } });
  assert.ok(calls.includes("POST /user/repos"));
});

test("when the new repository is not reached, or creation is refused, Skizz must be installed on it", async () => {
  assert.deepEqual(await findDrawingsRepo(github({ installations: [[]], createdIsReached: false }).request, null), { needsInstall: true, created: { owner: "me", name: "skizz-drawings" } });
  assert.deepEqual(await findDrawingsRepo(github({ installations: [[]], canCreate: false }).request, null), { needsInstall: true, created: null });
});

test("not installed at all: Skizz tries to create the repository, then asks for the installation", async () => {
  assert.deepEqual(await findDrawingsRepo(github({}).request, null), { needsInstall: true, created: { owner: "me", name: "skizz-drawings" } });
});
