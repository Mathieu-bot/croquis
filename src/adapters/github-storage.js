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


// The branch Skizz creates its repository with; a repository the user picked may use another one.
const USUAL_BRANCH = "main";

const encodePath = (path) => path.split("/").map(encodeURIComponent).join("/");
const firstLine = (message) => String(message ?? "").split("\n")[0];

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
 * @param {{ name: string, email: string, coAuthor?: { name: string, email: string } } | (() => Promise<object> | object)} [config.commit]
 */
export function createGitHubStorage({ owner, repo, request, commit, now = Date.now }) {
  const base = `${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

  const api = (path, options) => request(base + path, options);
  let branch = USUAL_BRANCH;

  // Commit identity is supplied by our server, never by the page.
  async function commitData(message) {
    const who = typeof commit === "function" ? await commit() : commit;
    if (!who?.name || !who?.email) return { message };
    let text = message;
    if (who.coAuthor?.name && who.coAuthor?.email) {
      const trailer = `Co-authored-by: ${who.coAuthor.name} <${who.coAuthor.email}>`;
      if (!text.split("\n").includes(trailer)) text = `${text}\n\n${trailer}`;
    }
    return { message: text, author: { name: who.name, email: who.email }, committer: { name: who.name, email: who.email } };
  }

  // The tip of the branch. A repository with no commit yet has no branch at all (the user made it by hand):
  // it gets a first file. A repository whose branch is named otherwise is read on its own one.
  async function head() {
    try {
      return await api(`/git/ref/heads/${branch}`);
    } catch (err) {
      if (err.status !== 404 && err.status !== 409) throw err;
      if (err.status === 409) {
        const body = { ...(await commitData("start the drawings repository")), content: toBase64("# Drawings saved by Skizz\n") };
        await api("/contents/README.md", { method: "PUT", body }).catch((e) => {
          if (e.status !== 409 && e.status !== 422) throw e; // another tab made it first
        });
      }
      const { default_branch: theirs = USUAL_BRANCH } = await api(""); // 404 when the repository is gone
      if (err.status === 404 && theirs === branch) throw err;
      branch = theirs;
      return api(`/git/ref/heads/${branch}`);
    }
  }

  async function graphql(query, variables) {
    const data = await request(`${GITHUB_API}/graphql`, { method: "POST", body: { query, variables } });
    if (data.errors) throw new Error(`GitHub: ${data.errors.map((e) => e.message).join(" ; ")}`);
    return data.data;
  }

  // Date of the last commit that touched each path, as a Map path -> Date (absent when unknown).
  async function lastCommitDates(paths) {
    const variables = { owner, repo, branch };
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
    if (!commit) throw new Error(`GitHub: repository or branch "${branch}" not found for the dates.`);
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
      const ref = await head();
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
          body: { ...(await commitData(message)), content: toBase64(text), sha, branch },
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
      let from = branch;
      for (;;) {
        const commits = [];
        for (let page = 1, got = COMMITS_PER_PAGE; got === COMMITS_PER_PAGE; page++) {
          const next = await api(`/commits?path=${encodeURIComponent(name)}&sha=${from}&per_page=${COMMITS_PER_PAGE}&page=${page}`);
          commits.push(...next);
          got = next.length;
        }
        versions.push(...commits.map((c) => ({ id: c.sha, path: name, date: new Date(c.commit.committer.date) })));
        const oldest = commits.at(-1);
        if (!firstLine(oldest?.commit.message).startsWith("move ")) return versions;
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
        api(`/commits?sha=${branch}&per_page=${COMMITS_PER_PAGE}&page=${i + 1}`)));
      const commits = pages.flat();
      return commits
        .filter((c) => firstLine(c.commit.message).startsWith("delete ") && c.parents.length)
        .map((c) => {
          const line = firstLine(c.commit.message);
          return { path: line.slice("delete ".length), date: new Date(c.commit.committer.date), parent: c.parents[0].sha };
        });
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
          body: { ...(await commitData(message)), tree: tree.sha, parents: [base.commit] },
        });
        await api(`/git/refs/heads/${branch}`, { method: "PATCH", body: { sha: commit.sha } });
      } catch (err) {
        throw asConflict(err);
      } finally {
        changed();
      }
    },
  };
}
