// Comments pinned to a drawing (R8): sealed like the share, readable only with its key. The author's name
// is the one our server checked when there is one, else the name typed with the comment.

/**
 * @typedef {{ id: string, key: string }} Space
 * @typedef {{ id: string, text: string, author: string, verified: boolean, created: number, resolved: boolean, at?: { x: number, y: number }, space: Space, replies: Comment[], reactions: { emoji: string, authors: string[], dates: number[] }[] }} Comment
 */

/** The reactions on offer. A reaction is a reply of the thread that carries one of them and names what it is about. */
export const REACTIONS = ["👍", "❤️", "🎉", "😄", "👀", "🙏"];

/** @param {{ spaces: import("../ports/spaces.js").Spaces, cipher: import("../ports/cipher.js").Cipher }} deps */
export function createComments({ spaces, cipher, newId = () => crypto.randomUUID() }) {
  const context = (space, id) => `${space.id}/comment/${id}`;

  async function unseal(space, row) {
    try {
      const { text, name, at, react, on, off } = JSON.parse(new TextDecoder().decode(await cipher.open(space.key, context(space, row.id), row.data)));
      if (react !== undefined && !(REACTIONS.includes(react) && typeof on === "string")) throw new Error("not a reaction we know"); // shown as nothing
      return {
        id: row.id, parentId: row.parentId, space, created: row.created, resolved: row.resolved, replies: [], reactions: [],
        reaction: REACTIONS.includes(react) && typeof on === "string" ? { emoji: react, on, off: off === true } : undefined,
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
    const written = all.filter((c) => !c.reaction);
    for (const comment of written) threads.get(comment.parentId)?.replies.push(comment);
    // The latest word of each author on each emoji counts: a reaction, or taking it back.
    const byTarget = new Map(written.map((c) => [c.id, new Map()]));
    for (const comment of all.filter((c) => c.reaction).sort((a, b) => a.created - b.created)) {
      const { emoji, on, off } = comment.reaction;
      const authors = byTarget.get(on)?.get(emoji) ?? new Map();
      authors.set(comment.author, off ? null : comment.created);
      byTarget.get(on)?.set(emoji, authors);
    }
    for (const comment of written) {
      comment.reactions = REACTIONS.flatMap((emoji) => {
        const given = [...(byTarget.get(comment.id)?.get(emoji) ?? [])].filter(([, date]) => date !== null);
        return given.length ? [{ emoji, authors: given.map(([author]) => author), dates: given.map(([, date]) => date) }] : [];
      });
    }
    return [...threads.values()];
  }

  async function add(space, { text, name, at, parentId, react, on, off }) {
    const id = newId();
    const sealed = await cipher.seal(space.key, context(space, id), new TextEncoder().encode(JSON.stringify({ text, name, at, react, on, off })));
    await spaces.addComment(space.id, id, sealed, parentId);
  }

  return {
    list,

    /** How many threads are open on a drawing shared as `links`; a link closed to comments is not asked.
     *  Open, not unseen: the editor's comments button shows the same number, on every device, with nothing stored. */
    async openThreads(links) {
      const lists = await Promise.all(links.filter((link) => link.comments !== "off").map(list));
      return lists.flat().filter((thread) => !thread.resolved).length;
    },

    /** `on` the comment `target` of `thread`: adds or takes back the author's `emoji`. */
    react: (space, thread, target, emoji, on, name) => add(space, { text: "", name, parentId: thread, react: emoji, on: target, off: !on }),

    add,

    resolve: (space, id, resolved) => spaces.resolveComment(space.id, id, resolved),

    /** The owner only: gone for everyone, a thread with its replies. */
    remove: (space, id) => spaces.deleteComment(space.id, id),
  };
}
