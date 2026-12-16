import { test } from "node:test";
import assert from "node:assert/strict";
import { AuthError, ConflictError } from "../../src/ports/storage.js";
import { createGitHubStorage, toBase64 } from "../../src/adapters/github-storage.js";
import { createGitHubApi } from "../../src/adapters/github-api.js";

test("toBase64 encodes UTF-8 text", () => {
  assert.equal(toBase64("é💡"), Buffer.from("é💡", "utf8").toString("base64"));
  const big = "à".repeat(100000);
  assert.equal(toBase64(big), Buffer.from(big, "utf8").toString("base64"));
});

// ---------- requests the adapter sends (the guarantees themselves are GitHub's: A-GH-1, A-GH-2) ----------


// Replaces fetch with a script of responses, and records every request.
function stubFetch(responses) {
  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url, method: init.method, body: init.body && JSON.parse(init.body), headers: init.headers });
    const next = responses.shift();
    if (next instanceof Error) throw next;
    const { status = 200, json = {} } = next;
    return { status, ok: status < 300, json: async () => json, text: async () => JSON.stringify(json) };
  };
  return requests;
}

const storage = () => createGitHubStorage({ owner: "me", repo: "dessins", request: createGitHubApi(async () => "t0k") });

test("write sends the expected sha on the main branch, with the token only in the header", async () => {
  const requests = stubFetch([{ json: { content: { sha: "new" } } }]);
  assert.equal(await storage().write("a b/c.excalidraw", "x", "old"), "new");
  const [put] = requests;
  assert.equal(put.method, "PUT");
  assert.equal(put.url, "https://api.github.com/repos/me/dessins/contents/a%20b/c.excalidraw");
  assert.equal(put.body.sha, "old");
  assert.equal(put.body.branch, "main");
  assert.equal(put.headers.Authorization, "Bearer t0k");
  assert.ok(!put.url.includes("t0k"));
});

test("a stale sha (409 or 422) becomes ConflictError, 401 becomes AuthError, no network a plain message", async () => {
  stubFetch([{ status: 409 }, { status: 422 }, { status: 401 }, new TypeError("Failed to fetch")]);
  const s = storage();
  await assert.rejects(s.write("a.excalidraw", "x", "old"), ConflictError);
  await assert.rejects(s.write("a.excalidraw", "x", "old"), ConflictError);
  await assert.rejects(s.write("a.excalidraw", "x", "old"), AuthError);
  await assert.rejects(s.write("a.excalidraw", "x", "old"), /error\.offline/);
});

test("apply builds one commit on the listed base and moves the branch without force", async () => {
  const requests = stubFetch([{ json: { sha: "tree2" } }, { json: { sha: "commit2" } }, { json: {} }]);
  await storage().apply([{ path: "b.excalidraw", sha: "s1" }, { path: "a.excalidraw", sha: null }], { commit: "c1", tree: "t1" }, "move a to b");
  const [tree, commit, ref] = requests;
  assert.equal(tree.body.base_tree, "t1");
  assert.deepEqual(tree.body.tree.map((e) => [e.path, e.sha]), [["b.excalidraw", "s1"], ["a.excalidraw", null]]);
  assert.deepEqual(commit.body.parents, ["c1"]);
  assert.equal(ref.method, "PATCH");
  assert.equal(ref.body.force, undefined, "a non-fast-forward update must be refused, never forced");
});

test("a branch that moved since the listing makes apply fail with ConflictError", async () => {
  stubFetch([{ json: { sha: "tree2" } }, { json: { sha: "commit2" } }, { status: 422 }]);
  await assert.rejects(storage().apply([{ path: "a.excalidraw", sha: null }], { commit: "c1", tree: "t1" }, "delete a"), ConflictError);
});

test("list reports an incomplete listing when GitHub truncates the tree", async () => {
  stubFetch([{ json: { object: { sha: "c1" } } }, { json: { sha: "t1", truncated: true, tree: [{ path: "a.excalidraw", type: "blob", sha: "s" }] } }]);
  const { entries, base, complete } = await storage().list();
  assert.equal(complete, false);
  assert.deepEqual(base, { commit: "c1", tree: "t1" });
  assert.deepEqual(entries, [{ path: "a.excalidraw", type: "blob", sha: "s" }]);
});

test("history follows a drawing through a move made by Skizz", async () => {
  const commit = (sha, message, parents = []) => ({ sha, parents, commit: { message, committer: { date: "2026-12-10T10:00:00Z" } } });
  const asked = [];
  const answers = [
    [commit("c3", "save d/b.excalidraw"), commit("c2", "move a.excalidraw to d/b.excalidraw\n\nCo-authored-by: skizz-app[bot] <bot@example.test>", [{ sha: "c1" }])],
    { files: [{ filename: "d/b.excalidraw", previous_filename: "a.excalidraw" }] },
    [commit("c1", "create a.excalidraw")],
  ];
  const storage = createGitHubStorage({ owner: "me", repo: "r", request: async (url) => (asked.push(url), answers.shift()) });
  const versions = await storage.history("d/b.excalidraw");
  assert.deepEqual(versions.map((v) => `${v.id} ${v.path}`), ["c3 d/b.excalidraw", "c2 d/b.excalidraw", "c1 a.excalidraw"]);
  assert.match(asked[2], /path=a\.excalidraw&sha=c1/);
});

test("history reads past the first page of commits", async () => {
  const commit = (i) => ({ sha: `c${i}`, parents: [], commit: { message: "save a.excalidraw", committer: { date: "2026-12-10T10:00:00Z" } } });
  const answers = [Array.from({ length: 100 }, (_, i) => commit(i)), [commit(100)]];
  const storage = createGitHubStorage({ owner: "me", repo: "r", request: async () => answers.shift() });
  assert.equal((await storage.history("a.excalidraw")).length, 101);
});

test("a listing asked again soon costs nothing, later only the branch, and a write is seen at once", async () => {
  const asked = [];
  let time = 0;
  let head = "c1";
  const storage = createGitHubStorage({
    owner: "me", repo: "r", now: () => time,
    request: async (url, options) => {
      asked.push(url.replace(/.*\/repos\/me\/r/, "").replace(/\?.*/, ""));
      if (url.includes("/git/ref/")) return { object: { sha: head } };
      if (url.includes("/git/trees/")) return { sha: `t-${head}`, tree: [{ path: `${head}.excalidraw`, type: "blob", sha: "s" }] };
      return { content: { sha: "new" }, options };
    },
  });
  await storage.list();
  await storage.list();
  assert.equal(asked.length, 2);
  time = 6000;
  await storage.list();
  assert.deepEqual(asked.slice(2), ["/git/ref/heads/main"]); // same commit: the tree is known
  await storage.write("a.excalidraw", "{}", "s");
  head = "c2";
  const { entries } = await storage.list();
  assert.equal(entries[0].path, "c2.excalidraw");
});

test("a repository with no commit gets a first file, then is listed", async () => {
  const requests = stubFetch([
    { status: 409, json: { message: "Git Repository is empty." } },
    { json: { content: { sha: "r" } } },
    { json: { default_branch: "main" } },
    { json: { object: { sha: "c1" } } },
    { json: { sha: "t1", tree: [{ path: "README.md", type: "blob", sha: "r" }], truncated: false } },
  ]);
  assert.equal((await storage().list()).base.commit, "c1");
  assert.equal(requests[1].method, "PUT");
  assert.match(requests[1].url, /contents\/README\.md$/);
});

test("a repository on another branch is read and written on that branch, and a gone one stays a 404", async () => {
  const requests = stubFetch([
    { status: 404 },
    { json: { default_branch: "master" } },
    { json: { object: { sha: "c1" } } },
    { json: { sha: "t1", tree: [], truncated: false } },
    { json: { content: { sha: "new" } } },
  ]);
  const s = storage();
  await s.list();
  await s.write("a.excalidraw", "x");
  assert.match(requests[2].url, /heads\/master$/);
  assert.equal(requests[4].body.branch, "master");
  stubFetch([{ status: 404 }, { status: 404 }]);
  await assert.rejects(storage().list(), (err) => err.status === 404);
});

const IDENTITY = {
  name: "Mathieu-bot",
  email: "12345+Mathieu-bot@users.noreply.github.com",
  coAuthor: { name: "skizz-app[bot]", email: "67890+skizz-app[bot]@users.noreply.github.com" },
};
const TRAILER = "Co-authored-by: skizz-app[bot] <67890+skizz-app[bot]@users.noreply.github.com>";

const withIdentity = (request) => createGitHubStorage({ owner: "me", repo: "dessins", request, commit: async () => IDENTITY });

test("every commit path sends the configured author, committer and one co-author trailer", async () => {
  const write = stubFetch([{ json: { content: { sha: "new" } } }]);
  await withIdentity(createGitHubApi(async () => "t0k")).write("a.excalidraw", "x", "old", "save a.excalidraw");
  assert.deepEqual(write[0].body.author, { name: IDENTITY.name, email: IDENTITY.email });
  assert.deepEqual(write[0].body.committer, { name: IDENTITY.name, email: IDENTITY.email });
  assert.equal(write[0].body.message, `save a.excalidraw\n\n${TRAILER}`);
  assert.equal("coAuthor" in write[0].body, false);

  const apply = stubFetch([{ json: { sha: "tree2" } }, { json: { sha: "commit2" } }, { json: {} }]);
  await withIdentity(createGitHubApi(async () => "t0k")).apply([{ path: "a.excalidraw", sha: null }], { commit: "c1", tree: "t1" }, "delete a.excalidraw");
  assert.deepEqual(apply[1].body.author, { name: IDENTITY.name, email: IDENTITY.email });
  assert.deepEqual(apply[1].body.committer, { name: IDENTITY.name, email: IDENTITY.email });
  assert.equal(apply[1].body.message, `delete a.excalidraw\n\n${TRAILER}`);
  assert.equal("coAuthor" in apply[1].body, false);

  const first = stubFetch([
    { status: 409, json: { message: "Git Repository is empty." } },
    { json: { content: { sha: "r" } } },
    { json: { default_branch: "main" } },
    { json: { object: { sha: "c1" } } },
    { json: { sha: "t1", tree: [{ path: "README.md", type: "blob", sha: "r" }], truncated: false } },
  ]);
  await withIdentity(createGitHubApi(async () => "t0k")).list();
  assert.equal(first[1].body.message, `start the drawings repository\n\n${TRAILER}`);
  assert.deepEqual(first[1].body.author, { name: IDENTITY.name, email: IDENTITY.email });
  assert.deepEqual(first[1].body.committer, { name: IDENTITY.name, email: IDENTITY.email });
});

test("without a configured co-author no trailer is added, and deletion parsing keeps only the first line", async () => {
  const noTrailer = stubFetch([{ json: { content: { sha: "new" } } }]);
  await createGitHubStorage({ owner: "me", repo: "dessins", request: createGitHubApi(async () => "t0k"), commit: { name: "Mathieu-bot", email: "bot@example.test" } })
    .write("a.excalidraw", "x");
  assert.equal(noTrailer[0].body.message, "save a.excalidraw");
  assert.equal(noTrailer[0].body.author.name, "Mathieu-bot");

  const commits = [{
    sha: "d1",
    parents: [{ sha: "p1" }],
    commit: { message: `delete folder/a b.excalidraw\n\n${TRAILER}`, committer: { date: "2026-12-10T10:00:00Z" } },
  }];
  const storage = createGitHubStorage({
    owner: "me", repo: "r",
    request: async (url) => (/&page=1$/.test(url) ? commits : []),
  });
  assert.deepEqual(await storage.deletions(), [{ path: "folder/a b.excalidraw", date: new Date("2026-12-10T10:00:00Z"), parent: "p1" }]);
});
