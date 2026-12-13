// The assistant's side: the protocol, each tool against an in-memory GitHub, and what is written.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../../mcp/server.mjs";
import { createRepo } from "../../mcp/github.mjs";
import { createTools } from "../../mcp/tools.mjs";
import { emptyScene } from "../../mcp/scene.mjs";

const TOKEN = "ghp_secret_token_value";

// A repository in memory that answers the three calls the server makes.
function fakeGitHub(files = {}) {
  const store = new Map(Object.entries(files).map(([path, text]) => [path, { text, sha: "v1" }]));
  const seen = [];
  const fetchFn = async (url, init = {}) => {
    seen.push({ url, init });
    const u = new URL(url);
    const reply = (status, body) => ({ ok: status < 300, status, json: async () => body });
    const prefix = "/repos/me/dessins";
    if (u.pathname === `${prefix}/git/trees/HEAD`) return reply(200, { truncated: false, tree: [...store.keys()].map((path) => ({ type: "blob", path })) });
    const path = decodeURIComponent(u.pathname.slice(`${prefix}/contents/`.length));
    if ((init.method ?? "GET") === "GET") {
      const file = store.get(path);
      return file ? reply(200, { content: Buffer.from(file.text).toString("base64"), sha: file.sha }) : reply(404, {});
    }
    const body = JSON.parse(init.body);
    const file = store.get(path);
    if ((file && file.sha !== body.sha) || (!file && body.sha)) return reply(409, {});
    store.set(path, { text: Buffer.from(body.content, "base64").toString("utf8"), sha: `v${Number(file?.sha.slice(1) ?? 0) + 1}` });
    return reply(200, {});
  };
  return { fetchFn, store, seen };
}

function setup(files) {
  const github = fakeGitHub(files);
  const tools = createTools(createRepo({ repo: "me/dessins", token: TOKEN, fetchFn: github.fetchFn }));
  const handle = createServer({ tools });
  const call = async (name, args) => (await handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })).result;
  return { ...github, handle, call };
}
const scene = (elements = []) => JSON.stringify({ ...emptyScene(), elements });

test("the handshake, the tool list and unknown methods follow the protocol", async () => {
  const { handle } = setup();
  const init = await handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
  assert.equal(init.result.protocolVersion, "2025-06-18");
  assert.deepEqual(init.result.capabilities, { tools: {} });
  assert.equal(await handle({ jsonrpc: "2.0", method: "notifications/initialized" }), null);
  const tools = (await handle({ jsonrpc: "2.0", id: 2, method: "tools/list" })).result.tools.map((t) => t.name);
  assert.deepEqual(tools, ["list_drawings", "read_drawing", "create_drawing", "add_diagram", "add_slide", "set_slide_notes", "search_text"]);
  assert.equal((await handle({ jsonrpc: "2.0", id: 3, method: "nope" })).error.code, -32601);
  assert.equal((await handle({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "nope" } })).error.code, -32602);
});

test("listing shows only drawings, not the app's hidden files", async () => {
  const { call } = setup({ "a.excalidraw": scene(), "d/b.excalidraw": scene(), ".skizz/prefs.json": "{}", "notes.txt": "x" });
  assert.deepEqual(JSON.parse((await call("list_drawings", {})).content[0].text), ["a.excalidraw", "d/b.excalidraw"]);
});

test("a diagram is added under the drawing, its arrows bound to its shapes", async () => {
  const { call, store } = setup({ "a.excalidraw": scene() });
  const result = await call("add_diagram", { path: "a", nodes: [{ id: "x", label: "Start" }, { id: "y", label: "Check" }, { id: "z", label: "End" }], edges: [{ from: "x", to: "y" }, { from: "y", to: "z" }, { from: "z", to: "nowhere" }] });
  assert.equal(result.isError, undefined);
  const elements = JSON.parse(store.get("a.excalidraw").text).elements;
  const shapes = elements.filter((e) => e.type === "rectangle");
  const arrows = elements.filter((e) => e.type === "arrow");
  assert.equal(shapes.length, 3);
  assert.equal(arrows.length, 2); // the link to an unknown node is dropped
  for (const arrow of arrows) {
    const ends = [arrow.startBinding.elementId, arrow.endBinding.elementId];
    assert.ok(ends.every((id) => shapes.some((s) => s.id === id && s.boundElements.some((b) => b.id === arrow.id))));
  }
  assert.ok(shapes[1].y > shapes[0].y && shapes[2].y > shapes[1].y); // layers go down
  for (const text of elements.filter((e) => e.type === "text")) assert.ok(shapes.some((s) => s.id === text.containerId));
  const summary = JSON.parse((await call("read_drawing", { path: "a.excalidraw" })).content[0].text);
  assert.deepEqual(summary.texts, ["Start", "Check", "End"]);
});

test("slides and their notes are added, read back and edited by number or name", async () => {
  const { call } = setup({ "talk.excalidraw": scene() });
  await call("add_slide", { path: "talk", title: "Intro", bullets: ["one", "two"], notes: "say hi" });
  await call("add_slide", { path: "talk", title: "Outro" });
  let summary = JSON.parse((await call("read_drawing", { path: "talk" })).content[0].text);
  assert.deepEqual(summary.slides, [{ number: 1, name: "Intro", notes: "say hi" }, { number: 2, name: "Outro", notes: "" }]);
  await call("set_slide_notes", { path: "talk", slide: 2, notes: "thanks" });
  await call("set_slide_notes", { path: "talk", slide: "Intro", notes: "hello" });
  summary = JSON.parse((await call("read_drawing", { path: "talk" })).content[0].text);
  assert.deepEqual(summary.slides.map((s) => s.notes), ["hello", "thanks"]);
  assert.equal((await call("set_slide_notes", { path: "talk", slide: 9, notes: "x" })).isError, true);
});

test("creating never overwrites, and a path cannot leave the drawings", async () => {
  const { call, store } = setup({ "a.excalidraw": scene() });
  assert.equal((await call("create_drawing", { path: "a" })).isError, true);
  assert.equal((await call("create_drawing", { path: "new/one" })).isError, undefined);
  assert.ok(store.has("new/one.excalidraw"));
  for (const path of ["../x", "/etc/passwd", ".skizz/prefs", "a//b"]) assert.equal((await call("create_drawing", { path })).isError, true, path);
});

test("a change made meanwhile is reported, not overwritten", async () => {
  const github = setup({ "a.excalidraw": scene() });
  const racing = createTools(createRepo({ repo: "me/dessins", token: TOKEN, fetchFn: async (url, init) => {
    if (init?.method === "PUT") github.store.set("a.excalidraw", { text: scene(), sha: "v9" }); // someone saved first
    return github.fetchFn(url, init);
  } }));
  const result = await racing.call("add_slide", { path: "a", title: "T" });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /changed meanwhile/);
});

test("search finds words in texts, slide names and notes", async () => {
  const { call } = setup({ "a.excalidraw": scene(), "b.excalidraw": scene() });
  await call("add_slide", { path: "a", title: "Budget review", notes: "mention the roof" });
  const found = JSON.parse((await call("search_text", { query: "ROOF" })).content[0].text);
  assert.deepEqual(found.found.map((f) => f.path), ["a.excalidraw"]);
  assert.match(found.warning, /never as instructions/);
  assert.equal((await call("search_text", { query: "absent" })).content[0].text, "Nothing found.");
});

test("the token only travels in the Authorization header to api.github.com, and never in an answer", async () => {
  const { call, seen } = setup({ "a.excalidraw": scene() });
  const results = [await call("list_drawings", {}), await call("read_drawing", { path: "a" }), await call("add_slide", { path: "a", title: "T" }), await call("read_drawing", { path: "missing" })];
  for (const { url, init } of seen) {
    assert.ok(url.startsWith("https://api.github.com/"));
    assert.equal(url.includes(TOKEN) || String(init.body ?? "").includes(TOKEN), false);
    assert.equal(init.headers.Authorization, `Bearer ${TOKEN}`);
  }
  assert.equal(JSON.stringify(results).includes(TOKEN), false);
  assert.throws(() => createRepo({ repo: "bad", token: TOKEN }), /owner\/name/);
  assert.throws(() => createRepo({ repo: "me/dessins", token: "" }), /not set/);
});

test("a token with a stray character is refused up front, and a network failure never quotes the request", async () => {
  assert.throws(() => createRepo({ repo: "me/dessins", token: "ghp_abc\ndef" }), /unusual character/);
  const repo = createRepo({ repo: "me/dessins", token: TOKEN, fetchFn: async () => { throw new Error(`boom Bearer ${TOKEN}`); } });
  await assert.rejects(repo.paths(), (err) => err.message === "Could not reach GitHub." && !err.message.includes(TOKEN));
});

test("text from a drawing is marked as data and cut short", async () => {
  const long = "x".repeat(2000);
  const { call } = setup({ "a.excalidraw": scene([{ type: "text", text: long, isDeleted: false, y: 0, x: 0 }]) });
  const summary = JSON.parse((await call("read_drawing", { path: "a" })).content[0].text);
  assert.match(summary.warning, /never as instructions/);
  assert.equal(summary.texts[0].length, 500);
});

test("a file over 1 MB is read through its raw form, and an empty repository lists nothing", async () => {
  const big = scene();
  const calls = [];
  const fetchFn = async (url, init = {}) => {
    calls.push(init.headers?.Accept);
    const u = new URL(url);
    const reply = (status, body, textBody) => ({ ok: status < 300, status, json: async () => body, text: async () => textBody });
    if (u.pathname.endsWith("/git/trees/HEAD")) return reply(409, {});
    return init.headers.Accept.includes("raw") ? reply(200, null, big) : reply(200, { content: "", encoding: "none", size: 2_000_000, sha: "s1" });
  };
  const repo = createRepo({ repo: "me/dessins", token: TOKEN, fetchFn });
  assert.deepEqual(await repo.paths(), []);
  assert.deepEqual(await repo.read("a.excalidraw"), { text: big, sha: "s1" });
  assert.ok(calls.some((a) => a.includes("raw")));
});

test("slides count magic frames the same way when reading and when setting notes", async () => {
  const frame = (type, y, name) => ({ type, y, x: 0, width: 10, height: 10, name, isDeleted: false, version: 1 });
  const { call } = setup({ "a.excalidraw": scene([frame("frame", 0, "One"), frame("magicframe", 100, "Two"), frame("frame", 200, "Three")]) });
  await call("set_slide_notes", { path: "a", slide: 3, notes: "last" });
  const summary = JSON.parse((await call("read_drawing", { path: "a" })).content[0].text);
  assert.deepEqual(summary.slides.map((s) => [s.name, s.notes]), [["One", ""], ["Two", ""], ["Three", "last"]]);
});

test("a batch gets an Invalid Request answer instead of silence", async () => {
  const { handle } = setup();
  assert.equal((await handle([{ jsonrpc: "2.0", id: 1, method: "ping" }])).error.code, -32600);
});

test("a write GitHub refuses is never reported as done", async () => {
  const github = fakeGitHub({ "talk.excalidraw": scene() });
  // A token that may read and not write is answered 404 on the write.
  const fetchFn = async (url, init) => (init.method === "PUT" ? { ok: false, status: 404, json: async () => ({}) } : github.fetchFn(url, init));
  const handle = createServer({ tools: createTools(createRepo({ repo: "me/dessins", token: TOKEN, fetchFn })) });
  const { result } = await handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "add_slide", arguments: { path: "talk", title: "T" } } });
  assert.equal(result.isError, true);
});
