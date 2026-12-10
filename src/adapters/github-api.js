// One authenticated request to the GitHub API. The only place, with github-session.js, that puts a
// GitHub credential in a request, and only in its Authorization header, only to api.github.com (F8).
import { AuthError } from "../ports/storage.js";
import { UserError } from "../domain/errors.js";

export const GITHUB_API = "https://api.github.com";

/** @param {() => Promise<string>} getToken   a current user access token */
export function createGitHubApi(getToken) {
  return async function request(url, { method = "GET", body, raw = false } = {}) {
    if (!url.startsWith(GITHUB_API)) throw new Error(`refusing to send a GitHub token to ${url}`);
    const token = await getToken();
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
      throw new UserError("error.offline");
    }
    if (res.status === 401) throw new AuthError("GitHub refused the session.");
    if (!res.ok) {
      const err = new Error(`GitHub ${res.status} : ${(await res.text()).slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }
    return raw ? res.text() : res.json();
  };
}
