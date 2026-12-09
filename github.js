// Minimal GitHub REST client for the private drawings repo.
import { toBase64 } from "./lib.js";

export class AuthError extends Error {}
export class ConflictError extends Error {}

// shortcut: assumes the data repo's branch is "main" (created that way), make it configurable if a repo uses another name.
const BRANCH = "main";

const encodePath = (path) => path.split("/").map(encodeURIComponent).join("/");

export function createClient({ owner, repo, token }) {
  const base = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

  async function api(path, { method = "GET", body, raw = false } = {}) {
    const res = await fetch(base + path, {
      method,
      cache: "no-store", // GitHub sends max-age=60: a cached read would undo a fresh save
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(body && { "Content-Type": "application/json" }),
      },
      body: body && JSON.stringify(body),
    });
    if (res.status === 401) throw new AuthError("Jeton invalide ou expiré.");
    if (!res.ok) {
      const err = new Error(`GitHub ${res.status} : ${(await res.text()).slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }
    return raw ? res.text() : res.json();
  }

  // 409 = stale sha, 422 = sha missing for an existing file or non fast-forward ref update.
  const asConflict = (err) =>
    err.status === 409 || err.status === 422 ? new ConflictError("Modifié ailleurs entre-temps.") : err;

  return {
    // Lists one exact commit; commitChanges builds on that same commit, so a change pushed
    // in between makes the ref update fail (ConflictError) instead of being silently undone.
    async listEntries() {
      const ref = await api(`/git/ref/heads/${BRANCH}`);
      const data = await api(`/git/trees/${ref.object.sha}?recursive=1`);
      return {
        entries: data.tree.map(({ path, type, sha }) => ({ path, type, sha })),
        base: { commit: ref.object.sha, tree: data.sha },
      };
    },

    // Read by blob sha so the content always matches the sha the next save sends.
    readBlob: (sha) => api(`/git/blobs/${sha}`, { raw: true }),

    // Creates the file when sha is undefined; returns the new blob sha.
    async writeFile(path, text, sha, message = `save ${path}`) {
      try {
        const data = await api(`/contents/${encodePath(path)}`, {
          method: "PUT",
          body: { message, content: toBase64(text), sha, branch: BRANCH },
        });
        return data.content.sha;
      } catch (err) {
        throw asConflict(err);
      }
    },

    // One atomic commit on top of `base` (from listEntries): each change is { path, sha }, sha=null deletes.
    async commitChanges(changes, message, base) {
      try {
        const tree = await api("/git/trees", {
          method: "POST",
          body: {
            base_tree: base.tree,
            tree: changes.map(({ path, sha }) => ({ path, mode: "100644", type: "blob", sha })),
          },
        });
        const commit = await api("/git/commits", {
          method: "POST",
          body: { message, tree: tree.sha, parents: [base.commit] },
        });
        await api(`/git/refs/heads/${BRANCH}`, { method: "PATCH", body: { sha: commit.sha } });
      } catch (err) {
        throw asConflict(err);
      }
    },
  };
}
