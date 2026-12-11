// Comments pinned to a drawing (R8): sealed like the share, readable only with its key. The author's name
// is the one our server checked when there is one, else the name typed with the comment.

/**
 * @typedef {{ id: string, key: string }} Space
 * @typedef {{ id: string, text: string, author: string, verified: boolean, created: number, resolved: boolean, at?: { x: number, y: number }, space: Space, replies: Comment[] }} Comment
 */

/** @param {{ spaces: import("../ports/spaces.js").Spaces, cipher: import("../ports/cipher.js").Cipher }} deps */
export function createComments({ spaces, cipher, newId = () => crypto.randomUUID() }) {
  const context = (space, id) => `${space.id}/comment/${id}`;

  async function unseal(space, row) {
    try {
      const { text, name, at } = JSON.parse(new TextDecoder().decode(await cipher.open(space.key, context(space, row.id), row.data)));
      return {
        id: row.id, parentId: row.parentId, space, created: row.created, resolved: row.resolved, replies: [],
        text: String(text), author: String(row.login ?? name ?? ""), verified: Boolean(row.login),
        at: Number.isFinite(at?.x) && Number.isFinite(at?.y) ? { x: at.x, y: at.y } : undefined,
      };
    } catch {
      return null; // anyone allowed to comment could send garbage: it is not shown
    }
  }

  /** The threads of a space, oldest first. */
  async function list(space) {
    const all = (await Promise.all((await spaces.comments(space.id)).map((row) => unseal(space, row)))).filter(Boolean);
    const threads = new Map(all.filter((c) => !c.parentId).map((c) => [c.id, c]));
    for (const comment of all) threads.get(comment.parentId)?.replies.push(comment);
    return [...threads.values()];
  }

  return {
    list,

    /** How many threads are open on a drawing shared as `links`; a link closed to comments is not asked.
     *  Open, not unseen: the editor's comments button shows the same number, on every device, with nothing stored. */
    async openThreads(links) {
      const lists = await Promise.all(links.filter((link) => link.comments !== "off").map(list));
      return lists.flat().filter((thread) => !thread.resolved).length;
    },

    async add(space, { text, name, at, parentId }) {
      const id = newId();
      const sealed = await cipher.seal(space.key, context(space, id), new TextEncoder().encode(JSON.stringify({ text, name, at })));
      await spaces.addComment(space.id, id, sealed, parentId);
    },

    resolve: (space, id, resolved) => spaces.resolveComment(space.id, id, resolved),

    /** The owner only: gone for everyone, a thread with its replies. */
    remove: (space, id) => spaces.deleteComment(space.id, id),
  };
}
