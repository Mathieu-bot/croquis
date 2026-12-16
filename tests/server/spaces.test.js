// The space routes: who may do what, and no write on a stale version.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleSpaces, LIMITS, LINK_LIFETIMES } from "../../functions/_lib/spaces.js";
import { signTicket, readTicket } from "../../functions/_lib/ticket.js";
import { createD1 } from "../fakes/d1.js";

const ORIGIN = "https://skizz.pages.dev";
const SECRET = "ticket-secret";
const WRITE = "w".repeat(43);
const INVITE = "i".repeat(43);
const PROOF = "p".repeat(43);

async function server() {
  const env = { DB: createD1(), TICKET_SECRET: SECRET };
  const ticket = {
    alice: await signTicket(SECRET, { id: 1, login: "alice" }),
    bob: await signTicket(SECRET, { id: 2, login: "bob" }),
  };
  async function call(method, path, { as, headers = {}, body, origin = ORIGIN, at } = {}) {
    const res = await handleSpaces({
      request: new Request(`${ORIGIN}/api/spaces${path}`, {
        method,
        headers: { Origin: origin, ...(as && { "X-Skizz-Ticket": ticket[as] }), ...headers },
        body: body === undefined || typeof body === "string" || body instanceof Uint8Array ? body : JSON.stringify(body),
      }),
      env,
    }, at);
    const type = res.headers.get("Content-Type");
    const data = res.status === 204 || res.status === 304 ? null : type?.includes("json") ? await res.json() : new Uint8Array(await res.arrayBuffer());
    return { status: res.status, data, etag: res.headers.get("ETag") };
  }
  const create = async (extra = {}) => (await call("POST", "", { as: "alice", body: { kind: "share", mode: "read", comments: "off", ...extra } })).data.id;
  return { env, call, create };
}

const put = (call, id, doc, bytes, ifMatch, options = {}) =>
  call("PUT", `/${id}/docs/${doc}`, { ...options, headers: { "If-Match": ifMatch, ...options.headers }, body: bytes });

test("creating a space needs an account, from our own page", async () => {
  const { call } = await server();
  const body = { kind: "share", mode: "read", comments: "off" };
  assert.equal((await call("POST", "", { body })).status, 401);
  assert.equal((await call("POST", "", { as: "alice", body, origin: "https://evil.example" })).status, 403);
  assert.equal((await call("POST", "", { as: "alice", body: { ...body, kind: "x" } })).status, 400);
  assert.equal((await call("POST", "", { as: "alice", body })).status, 201);
});

test("a read link is read by anyone, written only by its owner, and never over a newer version", async () => {
  const { call, create } = await server();
  const id = await create();
  const big = crypto.getRandomValues(new Uint8Array(65536));
  const bytes = new Uint8Array(LIMITS.chunk * 2 + 5);
  for (let at = 0; at < bytes.length; at += big.length) bytes.set(big.subarray(0, Math.min(big.length, bytes.length - at)), at);
  assert.equal((await put(call, id, "main", bytes, "*", { as: "alice" })).status, 200);
  const read = await call("GET", `/${id}/docs/main`);
  assert.deepEqual(read.data, bytes);
  assert.equal((await call("GET", `/${id}/docs/main`, { headers: { "If-None-Match": read.etag } })).status, 304);
  assert.equal((await put(call, id, "main", Uint8Array.of(1), "1")).status, 401);
  assert.equal((await put(call, id, "main", Uint8Array.of(1), "1", { as: "bob" })).status, 403);
  assert.equal((await put(call, id, "main", Uint8Array.of(1), "1", { as: "alice" })).status, 200);
  assert.equal((await put(call, id, "main", Uint8Array.of(2), "1", { as: "alice" })).status, 412);
  assert.equal((await put(call, id, "main", Uint8Array.of(2), "*", { as: "alice" })).status, 412);
  assert.deepEqual((await call("GET", `/${id}/docs/main`)).data, Uint8Array.of(1));
});

test("a link never names the account that shared it", async () => {
  const { call, create } = await server();
  const id = await create();
  assert.equal("ownerId" in (await call("GET", `/${id}`)).data, false);
  const folder = await create({ kind: "folder", mode: "edit", inviteToken: INVITE });
  assert.equal((await call("GET", `/${folder}`, { as: "alice" })).data.ownerId, 1);
});

test("an edit link writes with its secret only", async () => {
  const { call, create } = await server();
  const id = await create({ mode: "edit", writeToken: WRITE });
  assert.equal((await put(call, id, "main", Uint8Array.of(1), "*", { headers: { "X-Write": "x".repeat(43) } })).status, 401);
  assert.equal((await put(call, id, "main", Uint8Array.of(1), "*", { headers: { "X-Write": WRITE } })).status, 200);
});

test("an edit link adds only a few drawings: each one lands in the owner's storage", async () => {
  const { call, create } = await server();
  const id = await create({ mode: "edit", writeToken: WRITE });
  const add = (n, options) => put(call, id, `d${n}`, Uint8Array.of(1), "*", options);
  for (let n = 0; n < LIMITS.linkDocs; n++) assert.equal((await add(n, { headers: { "X-Write": WRITE } })).status, 200);
  assert.equal((await add(LIMITS.linkDocs, { headers: { "X-Write": WRITE } })).status, 413);
  assert.equal((await add(LIMITS.linkDocs, { as: "alice" })).status, 200);
});

test("revoking removes everything, and only the owner can", async () => {
  const { call, create } = await server();
  const id = await create();
  await put(call, id, "main", Uint8Array.of(1), "*", { as: "alice" });
  assert.equal((await call("DELETE", `/${id}`, { as: "bob" })).status, 403);
  assert.equal((await call("DELETE", `/${id}`, { as: "alice" })).status, 204);
  assert.equal((await call("GET", `/${id}`)).status, 404);
  assert.equal((await call("GET", `/${id}/docs/main`)).status, 404);
});

test("a link expires on the date the server set, for everyone but its owner", async () => {
  const { call } = await server();
  const t0 = Date.now();
  const day = LINK_LIFETIMES[0];
  const created = await call("POST", "", { as: "alice", body: { kind: "share", mode: "edit", comments: "anyone", writeToken: WRITE, expiresIn: day }, at: t0 });
  assert.equal(created.status, 201);
  assert.equal(created.data.expiresAt, t0 + day);
  const id = created.data.id;
  const expires = created.data.expiresAt;
  const before = expires - 1;
  // Sign-in tickets last 9 hours: later checks use tickets minted for that time.
  const aliceLater = await signTicket(SECRET, { id: 1, login: "alice" }, expires);
  const bobLater = await signTicket(SECRET, { id: 2, login: "bob" }, expires);
  const asLater = (ticket) => ({ headers: { "X-Skizz-Ticket": ticket } });
  await put(call, id, "main", Uint8Array.of(1), "*", { as: "alice", at: t0 });
  assert.equal((await call("GET", `/${id}`)).status, 200);
  assert.equal((await call("GET", `/${id}`, { at: before })).status, 200);
  assert.equal((await call("GET", `/${id}/docs/main`, { at: before })).status, 200);
  assert.equal((await put(call, id, "main", Uint8Array.of(2), "1", { headers: { "X-Write": WRITE }, at: before })).status, 200);
  assert.equal((await call("POST", `/${id}/comments`, { headers: { "X-Comment-Id": "c1" }, body: Uint8Array.of(1), at: before })).status, 201);
  // At the date itself the link is gone for guests, signed in or not, on every route.
  assert.equal((await call("GET", `/${id}`, { at: expires })).status, 404);
  assert.equal((await call("GET", `/${id}`, { ...asLater(bobLater), at: expires })).status, 404);
  assert.equal((await call("GET", `/${id}/docs/main`, { at: expires })).status, 404);
  assert.equal((await call("GET", `/${id}/docs/main`, { at: expires + 1000 })).status, 404);
  assert.equal((await put(call, id, "main", Uint8Array.of(3), "2", { headers: { "X-Write": WRITE }, at: expires })).status, 404);
  assert.equal((await call("POST", `/${id}/comments`, { headers: { "X-Comment-Id": "c2" }, body: Uint8Array.of(1), at: expires })).status, 404);
  assert.equal((await call("GET", `/${id}/comments`, { at: expires })).status, 404);
  // Its owner still sees it and can remove it, which deletes the expiry too.
  assert.equal((await call("GET", `/${id}`, { ...asLater(aliceLater), at: expires })).status, 200);
  assert.equal((await call("DELETE", `/${id}`, { ...asLater(aliceLater), at: expires })).status, 204);
  assert.equal((await call("GET", `/${id}`, { ...asLater(aliceLater), at: expires })).status, 404);
});

test("only a share link can expire, only at the offered lifetimes, and no expiry means never", async () => {
  const { call } = await server();
  const t0 = Date.now();
  const body = { kind: "share", mode: "read", comments: "off" };
  for (const expiresIn of [0, -1, 1000, 24 * 60 * 60 * 1000 + 1, null, "30d"]) {
    assert.equal((await call("POST", "", { as: "alice", body: { ...body, expiresIn } })).status, 400, `expiresIn ${expiresIn}`);
  }
  assert.equal((await call("POST", "", { as: "alice", body: { kind: "notes", mode: "read", comments: "off", expiresIn: LINK_LIFETIMES[1] } })).status, 400);
  assert.equal((await call("POST", "", { as: "alice", body: { kind: "folder", mode: "edit", comments: "off", inviteToken: INVITE, expiresIn: LINK_LIFETIMES[1] } })).status, 400);
  const kept = await call("POST", "", { as: "alice", body, at: t0 });
  assert.equal(kept.data.expiresAt, null);
  assert.equal((await call("GET", `/${kept.data.id}`, { at: t0 + 30 * 24 * 60 * 60 * 1000 })).status, 200);
  for (const ms of LINK_LIFETIMES) assert.equal((await call("POST", "", { as: "alice", body: { ...body, expiresIn: ms }, at: t0 })).data.expiresAt, t0 + ms);
});

test("too large a drawing is refused, and so is a flood of posts", async () => {
  const { call, create } = await server();
  const id = await create({ mode: "edit", writeToken: WRITE, comments: "anyone" });
  assert.equal((await put(call, id, "main", new Uint8Array(LIMITS.doc + 1), "*", { as: "alice" })).status, 413);
  let last;
  for (let i = 0; i <= LIMITS.posts; i++) last = await call("POST", `/${id}/comments`, { headers: { "X-Comment-Id": `c${i}` }, body: Uint8Array.of(1) });
  assert.equal(last.status, 429);
});

test("only the owner deletes a comment, and a thread goes with its replies", async () => {
  const { call, create } = await server();
  const id = await create({ mode: "edit", writeToken: WRITE, comments: "anyone" });
  const post = (commentId, parentId) => call("POST", `/${id}/comments`, { headers: { "X-Comment-Id": commentId, ...(parentId && { "X-Parent-Id": parentId }) }, body: Uint8Array.of(1) });
  for (const [c, parent] of [["t1"], ["r1", "t1"], ["r2", "t1"], ["t2"]]) assert.equal((await post(c, parent)).status, 201);
  const remove = (c, options) => call("DELETE", `/${id}/comments/${c}`, options);
  const ids = async () => (await call("GET", `/${id}/comments`)).data.comments.map((c) => c.id).sort();
  assert.equal((await remove("t1")).status, 401);
  assert.equal((await remove("t1", { headers: { "X-Write": WRITE } })).status, 401); // the edit secret is not ownership
  assert.equal((await remove("t1", { as: "bob" })).status, 403);
  assert.equal((await remove("r1", { as: "alice", origin: "https://evil.example" })).status, 403);
  assert.deepEqual(await ids(), ["r1", "r2", "t1", "t2"]);
  assert.equal((await remove("r1", { as: "alice" })).status, 204);
  assert.deepEqual(await ids(), ["r2", "t1", "t2"]);
  assert.equal((await remove("t1", { as: "alice" })).status, 204);
  assert.deepEqual(await ids(), ["t2"]);
  assert.equal((await remove("t1", { as: "alice" })).status, 204); // deleted from another device meanwhile
});

test("comments count against their owner's account, across all of its spaces, until the owner deletes them", async () => {
  const { call, create } = await server();
  const spaces = [await create({ comments: "anyone" }), await create({ comments: "anyone" })];
  const bytes = new Uint8Array(LIMITS.comment);
  const allowed = LIMITS.commentBytes / LIMITS.comment;
  for (let n = 0; n < allowed; n++) {
    assert.equal((await call("POST", `/${spaces[n % 2]}/comments`, { as: "bob", headers: { "X-Comment-Id": `c${n}` }, body: bytes })).status, 201);
  }
  const over = await call("POST", `/${spaces[0]}/comments`, { as: "bob", headers: { "X-Comment-Id": "over" }, body: bytes });
  assert.deepEqual([over.status, over.data.error], [413, "quota_full"]);
  assert.equal((await call("DELETE", `/${spaces[0]}/comments/c0`, { as: "alice" })).status, 204);
  assert.equal((await call("POST", `/${spaces[0]}/comments`, { as: "bob", headers: { "X-Comment-Id": "over" }, body: bytes })).status, 201);
});

test("a reply goes only under a thread that is still there", async () => {
  const { call, create } = await server();
  const id = await create({ comments: "anyone" });
  const post = (commentId, parentId) => call("POST", `/${id}/comments`, { headers: { "X-Comment-Id": commentId, ...(parentId && { "X-Parent-Id": parentId }) }, body: Uint8Array.of(1) });
  assert.equal((await post("t1")).status, 201);
  assert.equal((await post("r1", "t1")).status, 201);
  const under = await post("r2", "r1");
  assert.deepEqual([under.status, under.data.error], [409, "thread_gone"]);
  assert.equal((await post("r3", "nowhere")).status, 409);
  assert.equal((await call("DELETE", `/${id}/comments/t1`, { as: "alice" })).status, 204);
  assert.equal((await post("r4", "t1")).status, 409);
});

test("comments follow the link's policy", async () => {
  const { call, create } = await server();
  const off = await create();
  const add = (id, options) => call("POST", `/${id}/comments`, { ...options, headers: { "X-Comment-Id": "c1" }, body: Uint8Array.of(7) });
  assert.equal((await add(off)).status, 403);
  const signed = await create({ comments: "signed-in" });
  assert.equal((await add(signed)).status, 401);
  assert.equal((await add(signed, { as: "bob" })).status, 201);
  const [comment] = (await call("GET", `/${signed}/comments`)).data.comments;
  assert.deepEqual([comment.login, comment.resolved, comment.data], ["bob", false, "Bw=="]);
  assert.equal((await call("PATCH", `/${signed}/comments/c1`, { as: "alice", body: { resolved: true } })).status, 204);
  assert.equal((await call("GET", `/${signed}/comments`)).data.comments[0].resolved, true);
});

test("removing a member needs a signed-in account and a member's id", async () => {
  const { call, create } = await server();
  const id = await create({ kind: "folder", mode: "edit", inviteToken: INVITE });
  await call("POST", `/${id}/members`, { as: "bob", headers: { "X-Invite": INVITE }, body: { publicKey: "pb", proof: PROOF } });
  assert.equal((await call("DELETE", `/${id}/members/me`)).status, 401, "no account: nothing to leave");
  assert.equal((await call("DELETE", `/${id}/members/abc`, { as: "alice" })).status, 404, "not a user id");
  assert.equal((await call("GET", `/${id}`, { as: "alice" })).data.members.length, 1, "bob is still there");
  assert.equal((await call("DELETE", `/${id}/members/me`, { as: "bob" })).status, 204, "a member still leaves");
});

test("a folder is for its members: invited in, removed out", async () => {
  const { call, create } = await server();
  const id = await create({ kind: "folder", mode: "edit", inviteToken: INVITE });
  const join = (as, body, invite = INVITE) => call("POST", `/${id}/members`, { as, headers: { "X-Invite": invite }, body });
  assert.equal((await join("alice", { publicKey: "pa", proof: PROOF })).status, 204);
  await put(call, id, "d1", Uint8Array.of(1), "*", { as: "alice" });
  assert.equal((await call("GET", `/${id}`, { as: "bob" })).status, 403);
  assert.equal((await call("GET", `/${id}/docs/d1`)).status, 403);
  assert.equal((await join("bob", { publicKey: "pb", proof: PROOF }, "x".repeat(43))).status, 403);
  assert.equal((await join("bob", { publicKey: "pb", proof: PROOF })).status, 204);
  assert.equal((await put(call, id, "d1", Uint8Array.of(2), "1", { as: "bob" })).status, 200);
  assert.equal((await call("DELETE", `/${id}/members/2`, { as: "alice" })).status, 204);
  assert.equal((await call("GET", `/${id}/docs/d1`, { as: "bob" })).status, 403);
  assert.equal((await put(call, id, "d1", Uint8Array.of(3), "2", { as: "bob" })).status, 403);
  // The new key goes to those who remain.
  assert.equal((await call("PATCH", `/${id}`, { as: "alice", body: { epoch: 2, wrappedKeys: { 1: "wrapped" }, keyProof: PROOF } })).status, 204);
  const meta = (await call("GET", `/${id}`, { as: "alice" })).data;
  assert.deepEqual([meta.epoch, meta.rotations, meta.members.length], [2, [{ epoch: 2, keyProof: PROOF, wrappedKey: "wrapped" }], 1]);
});

test("each key change is kept with its proof, and each member reads only the key wrapped for them", async () => {
  const { call, create } = await server();
  const id = await create({ kind: "folder", mode: "edit", inviteToken: INVITE });
  for (const as of ["alice", "bob"]) await call("POST", `/${id}/members`, { as, headers: { "X-Invite": INVITE }, body: { publicKey: "pk", proof: PROOF } });
  const rotate = (body) => call("PATCH", `/${id}`, { as: "alice", body });
  for (const body of [{ epoch: 2, wrappedKeys: { 1: "w" } }, { epoch: 2, wrappedKeys: { 1: "w" }, keyProof: "short" }, { epoch: 3, wrappedKeys: { 1: "w" }, keyProof: PROOF },
    { epoch: 2, wrappedKeys: { x: "w" }, keyProof: PROOF }, { epoch: 2, wrappedKeys: { 1: "not wrapped" }, keyProof: PROOF }]) {
    assert.equal((await rotate(body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await call("PATCH", `/${id}`, { as: "bob", body: { epoch: 2, wrappedKeys: {}, keyProof: PROOF } })).status, 403);
  assert.equal((await rotate({ epoch: 2, wrappedKeys: { 1: "a2", 2: "b2" }, keyProof: "k".repeat(43) })).status, 204);
  assert.equal((await rotate({ epoch: 3, wrappedKeys: { 1: "a3" }, keyProof: "l".repeat(43) })).status, 204);
  assert.deepEqual((await call("GET", `/${id}`, { as: "bob" })).data.rotations,
    [{ epoch: 2, keyProof: "k".repeat(43), wrappedKey: "b2" }, { epoch: 3, keyProof: "l".repeat(43), wrappedKey: null }]);
  assert.equal((await call("DELETE", `/${id}`, { as: "alice" })).status, 204);
});

test("a member's public key and its proof are stored as sent, if they look like one", async () => {
  const { call, create } = await server();
  const id = await create({ kind: "folder", mode: "edit", inviteToken: INVITE });
  const join = (body) => call("POST", `/${id}/members`, { as: "bob", headers: { "X-Invite": INVITE }, body });
  for (const body of [{ publicKey: "pb" }, { publicKey: "pb", proof: "p".repeat(42) }, { publicKey: "pb", proof: `${"p".repeat(42)}=` },
    { publicKey: "p b", proof: PROOF }, { publicKey: "p".repeat(201), proof: PROOF }]) {
    assert.equal((await join(body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await join({ publicKey: "pb", proof: PROOF })).status, 204);
  assert.deepEqual((await call("GET", `/${id}`, { as: "alice" })).data.members, [{ id: 2, login: "bob", publicKey: "pb", proof: PROOF }]);
});

test("no request removes a document, so nobody can freeze one for the others", async () => {
  const { call, create } = await server();
  const id = await create();
  await put(call, id, "d", Uint8Array.of(1), "*", { as: "alice" });
  assert.equal((await call("DELETE", `/${id}/docs/d`, { as: "alice", headers: { "If-Match": "1" } })).status, 404);
  assert.deepEqual((await call("GET", `/${id}`)).data.docs, [{ docId: "d", version: 1, epoch: 1 }]);
  assert.equal((await put(call, id, "d", Uint8Array.of(2), "1", { as: "alice" })).status, 200);
});

test("without its database the server says so, and a ticket cannot be forged or outlive its time", async () => {
  const res = await handleSpaces({ request: new Request(`${ORIGIN}/api/spaces/x`), env: {} });
  assert.equal(res.status, 503);
  const ticket = await signTicket(SECRET, { id: 1, login: "alice" }, 1000);
  assert.deepEqual(await readTicket(SECRET, ticket, 2000), { id: 1, login: "alice" });
  assert.equal(await readTicket(SECRET, ticket, 1000 + 10 * 3600 * 1000), null);
  assert.equal(await readTicket("other", ticket, 2000), null);
});

test("removing a member closes the invitation until a new one is set; a member leaving does not", async () => {
  const { call, create } = await server();
  const id = await create({ kind: "folder", mode: "edit", inviteToken: INVITE });
  const join = (as) => call("POST", `/${id}/members`, { as, headers: { "X-Invite": INVITE }, body: { publicKey: "pk", proof: PROOF } });
  assert.equal((await join("bob")).status, 204);
  assert.equal((await call("DELETE", `/${id}/members/me`, { as: "bob" })).status, 204);
  assert.equal((await join("bob")).status, 204);
  assert.equal((await call("DELETE", `/${id}/members/2`, { as: "alice" })).status, 204);
  assert.equal((await join("bob")).status, 403);
});

test("an invitation expires, and a new one closes the old", async () => {
  const { env, call, create } = await server();
  const id = await create({ kind: "folder", mode: "edit", inviteToken: INVITE });
  const join = (as, invite) => call("POST", `/${id}/members`, { as, headers: { "X-Invite": invite }, body: { publicKey: "pk", proof: PROOF } });
  assert.equal((await join("alice", INVITE)).status, 204);
  const { inviteExpires } = (await call("GET", `/${id}`, { as: "alice" })).data;
  assert.ok(inviteExpires > Date.now() + 6 * 24 * 60 * 60 * 1000);
  await env.DB.prepare("UPDATE spaces SET invite_expires = 1 WHERE id = ?").bind(id).run();
  const late = await join("bob", INVITE);
  assert.deepEqual([late.status, late.data.error], [403, "invitation_expired"]);
  const next = "n".repeat(43);
  assert.equal((await call("PATCH", `/${id}`, { as: "alice", body: { inviteToken: next } })).status, 204);
  assert.equal((await join("bob", INVITE)).status, 403);
  assert.equal((await join("bob", next)).status, 204);
});

test("a notes space is private to its owner: nobody else reads, lists or adds comments, and it keeps no drawing", async () => {
  const { call } = await server();
  const made = await call("POST", "", { as: "alice", body: { kind: "notes", mode: "read", comments: "signed-in" } });
  assert.equal(made.status, 201);
  const id = made.data.id;
  const add = (as) => call("POST", `/${id}/comments`, { as, headers: { "X-Comment-Id": "n1" }, body: Uint8Array.of(7) });
  for (const as of [undefined, "bob"]) {
    assert.notEqual((await add(as)).status, 201);
    assert.ok([401, 403].includes((await call("GET", `/${id}/comments`, { as })).status));
    assert.ok([401, 403].includes((await call("GET", `/${id}`, { as })).status));
    assert.ok([401, 403].includes((await call("PATCH", `/${id}/comments/n1`, { as, body: { resolved: true } })).status));
  }
  assert.equal((await add("alice")).status, 201);
  assert.equal((await call("GET", `/${id}/comments`, { as: "alice" })).data.comments.length, 1);
  assert.equal((await call("PATCH", `/${id}/comments/n1`, { as: "alice", body: { resolved: true } })).status, 204);
  assert.equal((await put(call, id, "main", Uint8Array.of(1), "*", { as: "alice" })).status, 400); // comments only
  assert.equal((await call("DELETE", `/${id}`, { as: "bob" })).status, 403);
  assert.equal((await call("DELETE", `/${id}`, { as: "alice" })).status, 204);
});

test("notes have their own cap: they do not use up the links, nor do links use up the notes", async () => {
  const { call } = await server();
  const saved = { ...LIMITS };
  Object.assign(LIMITS, { spaces: 1, notes: 1 });
  try {
    const make = (kind) => call("POST", "", { as: "alice", body: { kind, mode: "read", comments: "signed-in" } });
    assert.equal((await make("notes")).status, 201);
    assert.equal((await make("share")).status, 201); // the note did not count against the link
    assert.equal((await make("notes")).status, 413);
    assert.equal((await make("share")).status, 413);
  } finally {
    Object.assign(LIMITS, saved);
  }
});
