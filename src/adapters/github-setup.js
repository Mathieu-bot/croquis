// Finds the repository where the user keeps drawings, among those the Skizz GitHub App can reach.
// GitHub lets no app install itself: the user installs Skizz once, on all their repositories or on
// chosen ones. Then Skizz creates its private "skizz-drawings" repository if needed (O1).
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
 *   needsInstall: Skizz is installed nowhere yet, or on no repository it can use.
 */
export async function findDrawingsRepo(request, remembered) {
  const { installations } = await request(`${GITHUB_API}/user/installations?per_page=100`);
  if (!installations.length) return { needsInstall: true };
  const repos = await reposOf(request, installations);
  const known = repos.find((r) => `${r.owner}/${r.name}` === remembered) ?? repos.find((r) => r.name === NEW_REPO_NAME);
  if (known) return { repo: known };
  const onAll = installations.some((i) => i.repository_selection === "all");
  if (!onAll && repos.length === 1) return { repo: repos[0] };
  if (!onAll && repos.length > 1) return { choices: repos };
  // Installed on all repositories (new ones included), or on none: create the drawings repository,
  // then check the installation reaches it.
  const created = await createRepo(request);
  // An installation on all of an organization's repositories does not cover the user's own account.
  const coversAll = installations.some((i) => i.repository_selection === "all" && i.account?.login === created?.owner);
  const reached = created && (coversAll || (await reposOf(request, installations)).some((r) => r.owner === created.owner && r.name === created.name));
  return reached ? { repo: created } : { needsInstall: true };
}

// Every repository the given installations of Skizz can reach.
async function reposOf(request, installations) {
  const repos = [];
  for (const installation of installations) {
    // shortcut: reads the first 100 repositories of each installation, page through them if a user installs Skizz on more.
    const data = await request(`${GITHUB_API}/user/installations/${installation.id}/repositories?per_page=100`);
    for (const r of data.repositories) repos.push({ owner: r.owner.login, name: r.name });
  }
  return repos;
}

// Creates the private drawings repository with a first commit (a repository with no commit has no
// branch to save into). Returns null when GitHub refuses.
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
