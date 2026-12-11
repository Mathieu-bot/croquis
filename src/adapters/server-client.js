// The only module that talks to /api/spaces (implements src/ports/spaces.js). It is given sealed bytes and
// derived secrets, never a drawing, a key or a GitHub token (F6, F8).
import { ConflictError } from "../ports/storage.js";
import { UserError } from "../domain/errors.js";

const REFUSALS = { 401: "error.shareRefused", 403: "error.shareRefused", 404: "error.shareGone", 429: "error.tooManyRequests" };

/**
 * @param {object} deps
 * @param {() => Promise<string | null>} [deps.getTicket]   who is signed in, if anyone
 */
export function createServerClient({ getTicket = async () => null, fetchFn = (...args) => fetch(...args) } = {}) {
  async function call(method, path, { headers = {}, body } = {}) {
    const ticket = await getTicket();
    let res;
    try {
      res = await fetchFn(`/api/spaces${path}`, {
        method,
        headers: { ...headers, ...(ticket && { "X-Skizz-Ticket": ticket }) },
        body,
        cache: "no-store",
      });
    } catch {
      throw new UserError("error.serverOffline");
    }
    if (res.ok || res.status === 304) return res;
    if (res.status === 412) throw new ConflictError("Changed in the shared space meanwhile.");
    let reason;
    try {
      reason = (await res.json()).error;
    } catch {
      reason = undefined;
    }
    if (reason === "thread_gone") throw new UserError("error.threadGone");
    if (reason === "invitation_expired") throw Object.assign(new UserError("error.inviteExpired"), { status: res.status });
    if (res.status === 413) throw new UserError(reason === "too_large" ? "error.shareTooLarge" : "error.shareQuota");
    throw Object.assign(new UserError(REFUSALS[res.status] ?? "error.shareUnavailable"), { status: res.status });
  }

  const json = (method, path, value, headers) => call(method, path, { headers, body: JSON.stringify(value) });
  const writeHeaders = (expected, { writeToken, epoch } = {}) => ({
    "If-Match": expected === null ? "*" : `"${expected}"`,
    ...(writeToken && { "X-Write": writeToken }),
    ...(epoch && { "X-Epoch": String(epoch) }),
  });
  const bytesOf = (base64) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

  return {
    /** A new live room and its pass (functions/api/live.js). */
    async openRoom() {
      const ticket = await getTicket();
      const res = await fetchFn("/api/live", { method: "POST", headers: ticket ? { "X-Skizz-Ticket": ticket } : {} }).catch(() => {
        throw new UserError("error.serverOffline");
      });
      if (res.status === 429) throw new UserError("live.quota");
      if (!res.ok) throw new UserError("live.unavailable");
      return res.json();
    },

    /** The account the ticket names, as our server lists it among a folder's members. */
    async me() {
      const ticket = await getTicket();
      if (!ticket) throw new UserError("error.shareRefused");
      const { id, login } = JSON.parse(atob(ticket.split(".")[0].replaceAll("-", "+").replaceAll("_", "/")));
      return { id, login };
    },
    create: async (options) => (await (await json("POST", "", options)).json()).id,
    describe: async (id) => (await call("GET", `/${id}`)).json(),
    update: async (id, patch) => void (await json("PATCH", `/${id}`, patch)),
    destroy: async (id) => void (await call("DELETE", `/${id}`)),

    async readDoc(id, docId, known) {
      const res = await call("GET", `/${id}/docs/${docId}`, { headers: known ? { "If-None-Match": `"${known}"` } : {} });
      if (res.status === 304) return null;
      return {
        version: Number(res.headers.get("ETag").replaceAll('"', "")),
        epoch: Number(res.headers.get("X-Epoch")),
        bytes: new Uint8Array(await res.arrayBuffer()),
      };
    },
    async writeDoc(id, docId, bytes, expected, rights) {
      const res = await call("PUT", `/${id}/docs/${docId}`, { headers: writeHeaders(expected, rights), body: bytes });
      return (await res.json()).version;
    },
    async comments(id) {
      const { comments } = await (await call("GET", `/${id}/comments`)).json();
      return comments.map((c) => ({ ...c, data: bytesOf(c.data) }));
    },
    async addComment(id, commentId, bytes, parentId) {
      await call("POST", `/${id}/comments`, { headers: { "X-Comment-Id": commentId, ...(parentId && { "X-Parent-Id": parentId }) }, body: bytes });
    },
    resolveComment: async (id, commentId, resolved) => void (await json("PATCH", `/${id}/comments/${commentId}`, { resolved })),
    deleteComment: async (id, commentId) => void (await call("DELETE", `/${id}/comments/${commentId}`)),

    join: async (id, inviteToken, publicKey, proof) => void (await json("POST", `/${id}/members`, { publicKey, proof }, { "X-Invite": inviteToken })),
    /** `userId` "me" leaves the folder. */
    removeMember: async (id, userId) => void (await call("DELETE", `/${id}/members/${userId}`)),
  };
}
