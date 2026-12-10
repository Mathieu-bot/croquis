// Finds the repository where the user keeps drawings: one the Skizz GitHub App is installed on.
// With none, it creates a private "skizz-drawings" repository (O1 in docs/01-decisions.md).
import { GITHUB_API } from "./github-api.js";

export const NEW_REPO_NAME = "skizz-drawings";

/**
 * @param {ReturnType<import("./github-api.js").createGitHubApi>} request
 * @param {string | null} remembered   "owner/name" chosen on an earlier sign-in, if any
 * @returns {Promise<
 *   { repo: { owner: string, name: string } } |
 *   { choices: { owner: string, name: string }[] } |
 *   { needsInstall: true }
 * >}
 *   needsInstall: Skizz must be installed (on the repository just created, or on an existing one).
 */
export async function findDrawingsRepo(request, remembered) {
  const repos = await installedRepos(request);
  if (repos === null) return { needsInstall: true, created: await createRepo(request) };
  const chosen = repos.find((r) => `${r.owner}/${r.name}` === remembered);
  if (chosen) return { repo: chosen };
  if (repos.length === 1) return { repo: repos[0] };
  if (repos.length > 1) return { choices: repos };
  // Installed on no repository yet: create one, then check the installation reaches it (O1).
  const created = await createRepo(request);
  const after = await installedRepos(request);
  const reached = after?.find((r) => r.owner === created?.owner && r.name === created?.name);
  return reached ? { repo: reached } : { needsInstall: true, created };
}

// Every repository the user's installations of Skizz can reach, or null when Skizz is installed nowhere.
async function installedRepos(request) {
  const { installations } = await request(`${GITHUB_API}/user/installations?per_page=100`);
  if (!installations.length) return null;
  const repos = [];
  for (const installation of installations) {
    // shortcut: reads the first 100 repositories of each installation, page through them if a user installs Skizz on more.
    const data = await request(`${GITHUB_API}/user/installations/${installation.id}/repositories?per_page=100`);
    for (const r of data.repositories) repos.push({ owner: r.owner.login, name: r.name });
  }
  return repos;
}

// Creates the private drawings repository with a first commit (a repository with no commit has no
// branch to save into). Returns null when GitHub refuses: the user then creates or picks one while
// installing Skizz.
async function createRepo(request) {
  try {
    const r = await request(`${GITHUB_API}/user/repos`, {
      method: "POST",
      body: { name: NEW_REPO_NAME, private: true, auto_init: true, description: "Drawings saved by Skizz" },
    });
    return { owner: r.owner.login, name: r.name };
  } catch (err) {
    if (err.status === 403 || err.status === 404 || err.status === 422) return null; // not allowed, or the name is taken
    throw err;
  }
}
