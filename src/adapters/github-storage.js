// Storage adapter for a private GitHub repository (implements src/ports/storage.js).
import { ConflictError } from "../ports/storage.js";
import { GITHUB_API } from "./github-api.js";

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

// A listing is reused this long: start-up asks for it several times in a row, each two slow round trips.
const FRESH_FOR = 5000;

const COMMITS_PER_PAGE = 100;
// shortcut: "recently deleted" searches the latest 500 commits (five pages asked at once, as slow as one); search
// further if an older deletion must be restored from the app.
const DELETION_PAGES = 5;

/**
 * @param {object} config
 * @param {string} config.owner
 * @param {string} config.repo
 * @param {ReturnType<import("./github-api.js").createGitHubApi>} config.request
 */
export function createGitHubStorage({ owner, repo, request, now = Date.now }) {
  const base = `${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

  const api = (path, options) => request(base + path, options);

  async function graphql(query, variables) {
    const data = await request(`${GITHUB_API}/graphql`, { method: "POST", body: { query, variables } });
    if (data.errors) throw new Error(`GitHub: ${data.errors.map((e) => e.message).join(" ; ")}`);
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
    if (!commit) throw new Error(`GitHub: repository or branch "${BRANCH}" not found for the dates.`);
    return new Map(paths.flatMap((path, i) => {
      const date = commit[`f${i}`].nodes[0]?.committedDate;
      return date ? [[path, new Date(date)]] : [];
    }));
  }

  let listed = null; // the last listing: its tree stays true for as long as the branch points at its commit
  let listedAt = -Infinity;
  let writes = 0;
  // After a write, refused or not, only the branch itself says what is there.
  const changed = () => ((listedAt = -Infinity), writes++);
  const copy = ({ entries, base, complete }) => ({ entries: [...entries], base: { ...base }, complete });

  // 409 = stale sha, 422 = sha missing for an existing file or non fast-forward ref update.
  const asConflict = (err) =>
    err.status === 409 || err.status === 422 ? new ConflictError("Changed elsewhere in the meantime.") : err;

  return {
    // Lists one exact commit; apply builds on that same commit, so a change pushed
    // in between makes the ref update fail (ConflictError) instead of being silently undone.
    async list() {
      if (now() - listedAt < FRESH_FOR) return copy(listed);
      const before = writes;
      const ref = await api(`/git/ref/heads/${BRANCH}`);
      if (listed?.base.commit !== ref.object.sha) {
        const data = await api(`/git/trees/${ref.object.sha}?recursive=1`);
        listed = {
          entries: data.tree.map(({ path, type, sha }) => ({ path, type, sha })),
          base: { commit: ref.object.sha, tree: data.sha },
          complete: !data.truncated, // GitHub stops at 100,000 entries or 7 MB
        };
      }
      if (before === writes) listedAt = now(); // a write that crossed this listing leaves it unfresh
      return copy(listed);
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
      } finally {
        changed();
      }
    },

    // A drawing moved by Skizz continues under its previous name, as the "move" commit records it.
    async history(path) {
      const versions = [];
      let name = path;
      let from = BRANCH;
      for (;;) {
        const commits = [];
        for (let page = 1, got = COMMITS_PER_PAGE; got === COMMITS_PER_PAGE; page++) {
          const next = await api(`/commits?path=${encodeURIComponent(name)}&sha=${from}&per_page=${COMMITS_PER_PAGE}&page=${page}`);
          commits.push(...next);
          got = next.length;
        }
        versions.push(...commits.map((c) => ({ id: c.sha, path: name, date: new Date(c.commit.committer.date) })));
        const oldest = commits.at(-1);
        if (!oldest?.commit.message.startsWith("move ")) return versions;
        const detail = await api(`/commits/${oldest.sha}`);
        const previous = detail.files?.find((f) => f.filename === name)?.previous_filename;
        if (!previous) return versions;
        name = previous;
        from = oldest.parents[0].sha;
      }
    },

    readAt: ({ path, id }) => api(`/contents/${encodePath(path)}?ref=${id}`, { raw: true }),

    // Skizz names each deletion "delete <path>".
    async deletions() {
      const pages = await Promise.all(Array.from({ length: DELETION_PAGES }, (_, i) =>
        api(`/commits?sha=${BRANCH}&per_page=${COMMITS_PER_PAGE}&page=${i + 1}`)));
      const commits = pages.flat();
      return commits
        .filter((c) => c.commit.message.startsWith("delete ") && c.parents.length)
        .map((c) => ({ path: c.commit.message.slice("delete ".length), date: new Date(c.commit.committer.date), parent: c.parents[0].sha }));
    },

    async filesAt(commit, path) {
      const { tree } = await api(`/git/trees/${commit}?recursive=1`);
      return tree
        .filter((e) => e.type === "blob" && (e.path === path || e.path.startsWith(`${path}/`)))
        .map(({ path, sha }) => ({ path, sha }));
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
      } finally {
        changed();
      }
    },
  };
}
