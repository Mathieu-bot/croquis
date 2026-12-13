// The drawings repository through GitHub's contents API. The token goes only in the Authorization header of a
// request to api.github.com, and is never logged or returned.

const API = "https://api.github.com";

/** @param {{ repo: string, token: string, fetchFn?: typeof fetch }} options   `repo` is "owner/name" */
export function createRepo({ repo, token, fetchFn = fetch }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? "")) throw new Error("SKIZZ_REPO must look like owner/name");
  if (!token) throw new Error("SKIZZ_GITHUB_TOKEN is not set");
  if (!/^[\x21-\x7e]+$/.test(token)) throw new Error("SKIZZ_GITHUB_TOKEN holds a space or an unusual character: check how it was copied."); // a bad header value would echo the token in an error

  async function call(path, { method = "GET", body, raw = false } = {}) {
    let response;
    try {
      response = await fetchFn(`${API}/repos/${repo}${path}`, {
      method,
      signal: AbortSignal.timeout(20_000),
      headers: { Authorization: `Bearer ${token}`, Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", ...(body && { "Content-Type": "application/json" }) },
      body: body && JSON.stringify(body),
      });
    } catch {
      throw new Error("Could not reach GitHub."); // never the underlying message: it may quote the request
    }
    if (response.status === 401 || response.status === 403) throw new Error("GitHub refused the token: check that it can read and write the contents of this repository.");
    if (method === "GET" && (response.status === 404 || response.status === 409)) return null; // a missing file, or an empty repository
    if (response.status === 404) throw new Error("GitHub did not accept the write: check that the token may write to this repository.");
    if (method === "PUT" && (response.status === 409 || response.status === 422)) throw Object.assign(new Error("The drawing changed meanwhile: read it again before writing."), { conflict: true });
    if (!response.ok) throw new Error(`GitHub answered ${response.status}.`);
    return raw ? response.text() : response.json();
  }

  const encoded = (path) => path.split("/").map(encodeURIComponent).join("/");

  return {
    /** The paths of every file in the repository, or an error when GitHub cut the list short. */
    async paths() {
      const tree = await call("/git/trees/HEAD?recursive=1");
      if (!tree) return [];
      if (tree.truncated) throw new Error("The repository is too large to be listed in full.");
      return tree.tree.filter((e) => e.type === "blob").map((e) => e.path);
    },

    /** @returns {Promise<{ text: string, sha: string } | null>} */
    async read(path) {
      const file = await call(`/contents/${encoded(path)}`);
      if (!file) return null;
      // Past 1 MB the contents API leaves `content` empty: the raw form has the whole file.
      const text = file.content ? Buffer.from(file.content, "base64").toString("utf8") : file.size ? await call(`/contents/${encoded(path)}`, { raw: true }) : "";
      return { text, sha: file.sha };
    },

    /** Writes `text`; `sha` is the version being replaced (none for a new file). */
    async write(path, text, sha, message) {
      await call(`/contents/${encoded(path)}`, { method: "PUT", body: { message, content: Buffer.from(text, "utf8").toString("base64"), ...(sha && { sha }) } });
    },
  };
}
