// Encrypted spaces (D3, D8): a share link or a shared folder. Everything stored here was sealed in the
// browser; this server sees ids, sizes, times, policies and members' public identities, nothing else (F6).
import { reply, sameOrigin, readBytes, readJson } from "./http.js";
import { readTicket } from "./ticket.js";
import { ensureSchema, run, first, all, allow } from "./db.js";

export const LIMITS = {
  doc: 10 * 1024 * 1024, // sealed (compressed) bytes
  chunk: 900 * 1024, // D1 rows hold at most 2 MB
  spaces: 100, // per account: links and shared folders
  notes: 300, // per account: private notes, one per commented drawing
  bytes: 100 * 1024 * 1024, // per account
  docs: 500, // per space
  linkDocs: 20, // per space, added through an edit link: the owner's browser stores each one
  comment: 16 * 1024,
  comments: 500, // per space
  commentBytes: 4 * 1024 * 1024, // per account, whoever posted them
  posts: 120, // per address and 10 minutes, without an account
  ownerPosts: 600,
};

const INVITE_LIFETIME = 7 * 24 * 60 * 60 * 1000;

// How long a share link may be asked to live, from its creation on the server's clock.
export const LINK_LIFETIMES = [24 * 60 * 60 * 1000, 7 * 24 * 60 * 60 * 1000, 30 * 24 * 60 * 60 * 1000];

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const SECRET = /^[A-Za-z0-9_-]{20,128}$/;
const PUBLIC_KEY = /^[A-Za-z0-9_-]{1,200}$/;
const PROOF = /^[A-Za-z0-9_-]{43}$/; // an HMAC-SHA-256, made and checked in the browser
const WRAPPED_KEY = /^[A-Za-z0-9_-]{1,300}$/;
const USER_ID = /^[0-9]{1,20}$/;

const randomId = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const hash = async (text) => btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))));
const base64 = (bytes) => {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

class Refused {
  constructor(status, error) {
    this.status = status;
    this.error = error;
  }
}
const refuse = (status, error) => {
  throw new Refused(status, error);
};

// Who is asking about this space: its owner, a member of this folder, someone holding the link's write
// secret, or anyone who knows the (unguessable) id.
async function access(db, request, space, user) {
  const owner = Boolean(user) && user.id === space.owner_id;
  const member = space.kind === "folder" && user ? await first(db, "SELECT * FROM members WHERE space_id = ? AND user_id = ?", space.id, user.id) : null;
  const secret = request.headers.get("X-Write");
  const linkWrite = space.kind === "share" && space.mode === "edit" && Boolean(secret) && (await hash(secret)) === space.write_hash;
  return { owner, member, read: space.kind === "share" || owner || Boolean(member), write: owner || Boolean(member) || linkWrite };
}

async function limit(db, request, user, now) {
  const key = user ? `u${user.id}` : `ip${await hash(request.headers.get("CF-Connecting-IP") ?? "local")}`;
  if (!(await allow(db, key, user ? LIMITS.ownerPosts : LIMITS.posts, now))) refuse(429, "too_many_requests");
}

async function createSpace({ db, request, user, now }) {
  if (!user) refuse(401, "sign_in_required");
  const body = await readJson(request);
  const { kind, mode, comments, writeToken, inviteToken, expiresIn } = body ?? {};
  if (!["share", "folder", "notes"].includes(kind) || !["read", "edit"].includes(mode) || !["off", "anyone", "signed-in"].includes(comments)) refuse(400, "bad_request");
  if (expiresIn !== undefined && (kind !== "share" || !LINK_LIFETIMES.includes(expiresIn))) refuse(400, "bad_request");
  for (const secret of [writeToken, inviteToken]) if (secret !== undefined && !SECRET.test(secret)) refuse(400, "bad_request");
  await limit(db, request, user, now);
  const isNotes = kind === "notes";
  const { n } = await first(db, "SELECT COUNT(*) AS n FROM spaces WHERE owner_id = ? AND (kind = 'notes') = ?", user.id, isNotes ? 1 : 0);
  if (n >= (isNotes ? LIMITS.notes : LIMITS.spaces)) refuse(413, "too_many_spaces");
  const id = randomId();
  const expiresAt = expiresIn === undefined ? null : now + expiresIn;
  await run(db, "INSERT INTO spaces (id, kind, mode, comments, owner_id, write_hash, created) VALUES (?, ?, ?, ?, ?, ?, ?)",
    id, kind, mode, comments, user.id, writeToken ? await hash(writeToken) : null, now);
  if (expiresAt !== null) await run(db, "INSERT INTO expiries (space_id, expires) VALUES (?, ?)", id, expiresAt);
  if (inviteToken) await openInvitation(db, id, inviteToken, now);
  return reply(201, { id, expiresAt });
}

// A folder has one invitation at a time, good for a few days; null closes it.
async function openInvitation(db, spaceId, token, now) {
  await run(db, "UPDATE spaces SET invite_hash = ?, invite_expires = ? WHERE id = ?", token && (await hash(token)), token && now + INVITE_LIFETIME, spaceId);
}

async function describeSpace({ db, space, user, rights }) {
  const docs = await all(db, "SELECT doc_id AS docId, version, epoch FROM docs WHERE space_id = ?", space.id);
  const body = {
    kind: space.kind, mode: space.mode, comments: space.comments, epoch: space.epoch, owner: rights.owner,
    docs,
  };
  // Only members see who owns a folder: a link never names the account that shared it.
  if (space.kind === "folder") {
    body.ownerId = space.owner_id;
    if (rights.owner) body.inviteExpires = space.invite_expires;
    body.members = await all(db, "SELECT user_id AS id, login, public_key AS publicKey, proof FROM members WHERE space_id = ?", space.id);
    // Every key change so far, so that a member who missed some can check each one from the key they hold.
    if (rights.member) {
      const rotations = await all(db, "SELECT epoch, key_proof, wrapped_keys FROM rotations WHERE space_id = ? ORDER BY epoch", space.id);
      body.rotations = rotations.map((r) => ({ epoch: r.epoch, keyProof: r.key_proof, wrappedKey: JSON.parse(r.wrapped_keys)[user.id] ?? null }));
    }
  }
  return reply(200, body);
}

async function changeSpace({ db, request, space, now }) {
  const body = await readJson(request);
  if (!body) refuse(400, "bad_request");
  if (body.comments !== undefined) {
    if (!["off", "anyone", "signed-in"].includes(body.comments)) refuse(400, "bad_request");
    await run(db, "UPDATE spaces SET comments = ? WHERE id = ?", body.comments, space.id);
  }
  if (body.inviteToken !== undefined) {
    if (body.inviteToken !== null && !SECRET.test(body.inviteToken)) refuse(400, "bad_request");
    await openInvitation(db, space.id, body.inviteToken, now);
  }
  if (body.epoch !== undefined) {
    // A key rotation: the new key wrapped for each remaining member, and the old key's proof of it.
    const { epoch, keyProof, wrappedKeys } = body;
    if (!Number.isInteger(epoch) || epoch !== space.epoch + 1 || !PROOF.test(keyProof ?? "") || !wrappedKeys || typeof wrappedKeys !== "object") refuse(400, "bad_request");
    if (!Object.entries(wrappedKeys).every(([userId, wrapped]) => USER_ID.test(userId) && WRAPPED_KEY.test(wrapped))) refuse(400, "bad_request");
    await db.batch([
      db.prepare("INSERT INTO rotations (space_id, epoch, key_proof, wrapped_keys) VALUES (?, ?, ?, ?)").bind(space.id, epoch, keyProof, JSON.stringify(wrappedKeys)),
      db.prepare("UPDATE spaces SET epoch = ? WHERE id = ?").bind(epoch, space.id),
    ]);
  }
  return reply(204);
}

async function deleteSpace({ db, space }) {
  const of = (sql) => db.prepare(sql).bind(space.id);
  await db.batch([
    of("DELETE FROM chunks WHERE blob IN (SELECT blob FROM docs WHERE space_id = ?)"),
    of("DELETE FROM docs WHERE space_id = ?"),
    of("DELETE FROM comments WHERE space_id = ?"),
    of("DELETE FROM members WHERE space_id = ?"),
    of("DELETE FROM rotations WHERE space_id = ?"),
    of("DELETE FROM expiries WHERE space_id = ?"),
    of("DELETE FROM spaces WHERE id = ?"),
  ]);
  return reply(204);
}

const etag = (version) => `"${version}"`;
const expectedVersion = (request) => {
  const value = request.headers.get("If-Match");
  if (value === "*") return null;
  const version = Number(value?.replaceAll('"', ""));
  if (!Number.isInteger(version) || version < 1) refuse(428, "if_match_required");
  return version;
};

async function readDoc({ db, request, space }, docId) {
  const doc = await first(db, "SELECT version, blob, epoch FROM docs WHERE space_id = ? AND doc_id = ?", space.id, docId);
  if (!doc?.blob) refuse(404, "not_found");
  const headers = { ETag: etag(doc.version), "X-Epoch": String(doc.epoch), "Cache-Control": "no-store" };
  if (request.headers.get("If-None-Match") === etag(doc.version)) return new Response(null, { status: 304, headers });
  const rows = await all(db, "SELECT data FROM chunks WHERE blob = ? ORDER BY n", doc.blob);
  const parts = rows.map((r) => new Uint8Array(r.data));
  return new Response(new Blob(parts), { headers: { ...headers, "Content-Type": "application/octet-stream" } });
}

// Compare-and-swap: the new chunks are stored under a new name, then the document is pointed at them only
// if it is still at the expected version.
async function writeDoc({ db, request, space, user, rights, now }, docId) {
  if (space.kind === "notes") refuse(400, "bad_request"); // a notes space holds comments, never a drawing
  const expected = expectedVersion(request);
  const epoch = Number(request.headers.get("X-Epoch") ?? space.epoch);
  if (epoch !== space.epoch && !rights.owner) refuse(412, "stale_key");
  if (!rights.owner) await limit(db, request, user, now);
  const bytes = await readBytes(request, LIMITS.doc);
  if (!bytes) refuse(413, "too_large");
  const current = await first(db, "SELECT version, blob, size FROM docs WHERE space_id = ? AND doc_id = ?", space.id, docId);
  if (expected === null ? current : current?.version !== expected) refuse(412, "stale");

  const used = await first(db, "SELECT COALESCE(SUM(d.size), 0) AS bytes FROM docs d JOIN spaces s ON s.id = d.space_id WHERE s.owner_id = ?", space.owner_id);
  if (used.bytes - (current?.size ?? 0) + bytes.length > LIMITS.bytes) refuse(413, "quota_full");
  const most = rights.owner || rights.member ? LIMITS.docs : LIMITS.linkDocs;
  if (!current && (await first(db, "SELECT COUNT(*) AS n FROM docs WHERE space_id = ?", space.id)).n >= most) refuse(413, "too_many_docs");

  const blob = randomId();
  const chunks = [];
  for (let n = 0; n * LIMITS.chunk < bytes.length; n++) {
    chunks.push(db.prepare("INSERT INTO chunks (blob, n, data) VALUES (?, ?, ?)").bind(blob, n, bytes.slice(n * LIMITS.chunk, (n + 1) * LIMITS.chunk)));
  }
  if (chunks.length) await db.batch(chunks);
  const version = (current?.version ?? 0) + 1;
  const changed = current
    ? await run(db, "UPDATE docs SET version = ?, blob = ?, size = ?, epoch = ?, updated = ? WHERE space_id = ? AND doc_id = ? AND version = ?",
        version, blob, bytes.length, epoch, now, space.id, docId, current.version)
    : await run(db, "INSERT OR IGNORE INTO docs (space_id, doc_id, version, blob, size, epoch, updated) VALUES (?, ?, ?, ?, ?, ?, ?)",
        space.id, docId, version, blob, bytes.length, epoch, now);
  await run(db, "DELETE FROM chunks WHERE blob = ?", changed ? (current?.blob ?? "") : blob);
  if (!changed) refuse(412, "stale"); // someone wrote in between
  return reply(200, { version }, { ETag: etag(version) });
}

// Whether `user` may comment here (D10). Anyone who can read the space can read its comments.
function mayComment(space, user) {
  if (space.comments === "off") refuse(403, "comments_off");
  if (space.comments === "signed-in" && !user) refuse(401, "sign_in_required");
}

async function listComments({ db, space }) {
  const rows = await all(db, "SELECT id, parent_id AS parentId, login, resolved, created, data FROM comments WHERE space_id = ? ORDER BY created", space.id);
  return reply(200, { comments: rows.map((r) => ({ ...r, resolved: Boolean(r.resolved), data: base64(new Uint8Array(r.data)) })) });
}

async function addComment({ db, request, space, user, now }) {
  mayComment(space, user);
  await limit(db, request, user, now);
  const id = request.headers.get("X-Comment-Id");
  const parentId = request.headers.get("X-Parent-Id");
  if (!ID.test(id ?? "") || (parentId !== null && !ID.test(parentId))) refuse(400, "bad_request");
  // shortcut: a thread deleted between this check and the insert keeps one unseen reply; make the insert conditional if that ever matters.
  if (parentId !== null && !(await first(db, "SELECT 1 AS found FROM comments WHERE space_id = ? AND id = ? AND parent_id IS NULL", space.id, parentId))) refuse(409, "thread_gone");
  const bytes = await readBytes(request, LIMITS.comment);
  if (!bytes?.length) refuse(413, "too_large");
  if ((await first(db, "SELECT COUNT(*) AS n FROM comments WHERE space_id = ?", space.id)).n >= LIMITS.comments) refuse(413, "too_many_comments");
  const used = await first(db, "SELECT COALESCE(SUM(LENGTH(c.data)), 0) AS bytes FROM comments c JOIN spaces s ON s.id = c.space_id WHERE s.owner_id = ?", space.owner_id);
  if (used.bytes + bytes.length > LIMITS.commentBytes) refuse(413, "quota_full");
  // The login is stored only when our server checked it: a typed name stays inside the encrypted text.
  const added = await run(db, "INSERT OR IGNORE INTO comments (space_id, id, parent_id, login, created, data) VALUES (?, ?, ?, ?, ?, ?)",
    space.id, id, parentId, user?.login ?? null, now, bytes);
  if (!added) refuse(409, "exists");
  return reply(201, { id });
}

async function resolveComment({ db, request, space, user, now }, commentId) {
  mayComment(space, user);
  await limit(db, request, user, now);
  const body = await readJson(request);
  if (typeof body?.resolved !== "boolean") refuse(400, "bad_request");
  if (!(await run(db, "UPDATE comments SET resolved = ? WHERE space_id = ? AND id = ?", body.resolved ? 1 : 0, space.id, commentId))) refuse(404, "not_found");
  return reply(204);
}

// The owner takes a comment down (spam, say): a thread goes with its replies, and their bytes stop counting at once.
// Already gone (deleted from another device) is not an error.
async function deleteComment({ db, space }, commentId) {
  await run(db, "DELETE FROM comments WHERE space_id = ? AND (id = ? OR parent_id = ?)", space.id, commentId, commentId);
  return reply(204);
}

async function join({ db, request, space, user, now }) {
  if (!user) refuse(401, "sign_in_required");
  if (space.kind !== "folder") refuse(400, "bad_request");
  await limit(db, request, user, now);
  const body = await readJson(request);
  const invite = request.headers.get("X-Invite");
  if (!space.invite_hash || !invite || (await hash(invite)) !== space.invite_hash) refuse(403, "invitation_refused");
  if (space.invite_expires < now) refuse(403, "invitation_expired");
  if (!PUBLIC_KEY.test(body?.publicKey ?? "") || !PROOF.test(body?.proof ?? "")) refuse(400, "bad_request");
  // Kept as sent: only the owner's browser can check the proof.
  await run(db, "INSERT INTO members (space_id, user_id, login, public_key, proof) VALUES (?, ?, ?, ?, ?) ON CONFLICT (space_id, user_id) DO UPDATE SET login = excluded.login, public_key = excluded.public_key, proof = excluded.proof",
    space.id, user.id, user.login, body.publicKey, body.proof);
  return reply(204);
}

async function removeMember({ db, space, user, rights }, userId) {
  if (!user) refuse(401, "forbidden"); // only a signed-in member or owner removes anyone
  const id = userId === "me" ? user.id : Number(userId); // "me": a member leaving
  if (!Number.isInteger(id)) refuse(404, "not_found");
  if (!rights.owner && user.id !== id) refuse(403, "forbidden"); // the owner removes anyone; a member leaves
  if (id === space.owner_id) refuse(400, "bad_request");
  const removal = [db.prepare("DELETE FROM members WHERE space_id = ? AND user_id = ?").bind(space.id, id)];
  // A removed member still holds the invitation: it stays closed until the key change opens a new one.
  if (rights.owner) removal.push(db.prepare("UPDATE spaces SET invite_hash = NULL, invite_expires = NULL WHERE id = ?").bind(space.id));
  await db.batch(removal);
  return reply(204);
}

// parts: what follows /api/spaces. Each route names who may use it.
function route(method, [, second, third, ...rest]) {
  if (rest.length || (third !== undefined && !ID.test(third))) return null;
  if (second === undefined) {
    return { GET: [describeSpace, "read"], PATCH: [changeSpace, "owner"], DELETE: [deleteSpace, "owner"] }[method];
  }
  if (second === "docs" && third !== undefined) {
    return { GET: [readDoc, "read"], PUT: [writeDoc, "write"] }[method];
  }
  if (second === "comments") {
    if (third === undefined) return { GET: [listComments, "read"], POST: [addComment, "read"] }[method];
    return { PATCH: [resolveComment, "read"], DELETE: [deleteComment, "owner"] }[method];
  }
  if (second === "members") {
    if (third === undefined) return { POST: [join, "anyone"] }[method];
    return { DELETE: [removeMember, "anyone"] }[method];
  }
  return null;
}

/** The handler of every /api/spaces request. */
export async function handleSpaces({ request, env }, now = Date.now()) {
  const db = env.DB;
  if (!db || !env.TICKET_SECRET) return reply(503, { error: "server_not_configured" });
  if (request.method !== "GET" && !sameOrigin(request)) return reply(403, { error: "forbidden_origin" });
  const parts = new URL(request.url).pathname.split("/").filter(Boolean).slice(2);
  try {
    await ensureSchema(db);
    const user = await readTicket(env.TICKET_SECRET, request.headers.get("X-Skizz-Ticket"), now);
    const context = { db, request, user, now };
    if (!parts.length) return request.method === "POST" ? await createSpace(context) : reply(404, { error: "not_found" });

    const found = ID.test(parts[0]) && route(request.method, parts);
    if (!found) return reply(404, { error: "not_found" });
    const space = await first(db, "SELECT s.*, e.expires AS expires FROM spaces s LEFT JOIN expiries e ON e.space_id = s.id WHERE s.id = ?", parts[0]);
    if (!space) return reply(404, { error: "not_found" });
    const rights = await access(db, request, space, user);
    // Past its chosen expiry a link is gone for everyone but its owner, who can still see and delete it.
    if (space.expires !== null && space.expires <= now && !rights.owner) return reply(404, { error: "not_found" });
    const [handler, need] = found;
    if (need !== "anyone" && !rights[need]) return reply(user || need === "read" ? 403 : 401, { error: "forbidden" });
    return await handler({ ...context, space, rights }, parts[2]);
  } catch (err) {
    if (err instanceof Refused) return reply(err.status, { error: err.error });
    // A quota reached or a database fault: said as such, never as a success.
    return reply(503, { error: "unavailable" });
  }
}
