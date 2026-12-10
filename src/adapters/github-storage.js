// Storage adapter for a private GitHub repository (implements src/ports/storage.js).
import { AuthError, ConflictError } from "../ports/storage.js";

export function toBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  // Chunked: spreading a huge array into fromCharCode overflows the call stack.
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}


// shortcut: assumes the data repo's branch is "main" (created that way), make it configurable if a repo uses another name.
const BRANCH = "main";

const encodePath = (path) => path.split("/").map(encodeURIComponent).join("/");

// shortcut: one GraphQL query asks for this many files at once, lower it if GitHub reports the query as too complex.
const DATES_PER_QUERY = 50;

export function createGitHubStorage({ owner, repo, token }) {
  const base = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

  async function request(url, { method = "GET", body, raw = false } = {}) {
    let res;
    try {
      res = await fetch(url, {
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
    } catch {
      throw new Error("Pas de connexion à GitHub : vérifie ton réseau.");
    }
    if (res.status === 401) throw new AuthError("Jeton invalide ou expiré.");
    if (!res.ok) {
      const err = new Error(`GitHub ${res.status} : ${(await res.text()).slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }
    return raw ? res.text() : res.json();
  }

  const api = (path, options) => request(base + path, options);

  async function graphql(query, variables) {
    const data = await request("https://api.github.com/graphql", { method: "POST", body: { query, variables } });
    if (data.errors) throw new Error(`GitHub : ${data.errors.map((e) => e.message).join(" ; ")}`);
    return data.data;
  }

  // Date of the last commit that touched each path, as a Map path -> Date (absent when unknown).
  async function lastCommitDates(paths) {
    const variables = { owner, repo, branch: BRANCH };
    const fields = paths.map((path, i) => {
      variables[`p${i}`] = path;
      return `f${i}: history(first: 1, path: $p${i}) { nodes { committedDate } }`;
    });
    const params = paths.map((_, i) => `$p${i}: String!`).join(", ");
    const data = await graphql(
      `query($owner: String!, $repo: String!, $branch: String!, ${params}) {
        repository(owner: $owner, name: $repo) { object(expression: $branch) { ... on Commit { ${fields.join("\n")} } } }
      }`,
      variables,
    );
    const commit = data.repository?.object;
    if (!commit) throw new Error(`GitHub : dépôt ou branche « ${BRANCH} » introuvable pour les dates.`);
    return new Map(paths.flatMap((path, i) => {
      const date = commit[`f${i}`].nodes[0]?.committedDate;
      return date ? [[path, new Date(date)]] : [];
    }));
  }

  // 409 = stale sha, 422 = sha missing for an existing file or non fast-forward ref update.
  const asConflict = (err) =>
    err.status === 409 || err.status === 422 ? new ConflictError("Modifié ailleurs entre-temps.") : err;

  return {
    // Lists one exact commit; apply builds on that same commit, so a change pushed
    // in between makes the ref update fail (ConflictError) instead of being silently undone.
    async list() {
      const ref = await api(`/git/ref/heads/${BRANCH}`);
      const data = await api(`/git/trees/${ref.object.sha}?recursive=1`);
      return {
        entries: data.tree.map(({ path, type, sha }) => ({ path, type, sha })),
        base: { commit: ref.object.sha, tree: data.sha },
        complete: !data.truncated, // GitHub stops at 100,000 entries or 7 MB
      };
    },

    async lastModified(paths) {
      const dates = new Map();
      for (let i = 0; i < paths.length; i += DATES_PER_QUERY) {
        for (const [path, date] of await lastCommitDates(paths.slice(i, i + DATES_PER_QUERY))) dates.set(path, date);
      }
      return dates;
    },

    // Read by blob sha so the content always matches the sha the next save sends.
    read: (sha) => api(`/git/blobs/${sha}`, { raw: true }),

    // Creates the file when sha is undefined; returns the new blob sha.
    async write(path, text, sha, message = `save ${path}`) {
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

    // One atomic commit on top of `base` (from list): each change is { path, sha }, sha=null deletes.
    async apply(changes, base, message) {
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
