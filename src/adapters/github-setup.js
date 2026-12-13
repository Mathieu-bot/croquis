// Finds the repository where the user keeps drawings, among those the Skizz GitHub App can reach.
// GitHub lets no app install itself: the user installs Skizz once, on all their repositories or on
// chosen ones. Then Skizz creates its private "skizz-drawings" repository if needed (O1).
import { GITHUB_API } from "./github-api.js";

export const NEW_REPO_NAME = "skizz-drawings";
// Names a drawings repository goes by: Skizz's own, then the one it used under its former name, Croquis.
const KNOWN_NAMES = [NEW_REPO_NAME, "croquis-dessins"];
const PAGE = 100;

/**
 * @param {ReturnType<import("./github-api.js").createGitHubApi>} request
 * @param {string | null} remembered   "owner/name" chosen on an earlier sign-in, if any
 * @returns {Promise<
 *   { repo: { owner: string, name: string } } |
 *   { choices: { owner: string, name: string }[] } |
 *   { needsInstall: true, installed?: true }
 * >}
 *   needsInstall: Skizz is installed nowhere yet or, with `installed`, on no repository it can use: the
 *   user then changes that in GitHub's settings, as GitHub's install screen would not come back.
 */
export async function findDrawingsRepo(request, remembered) {
  const { installations } = await request(`${GITHUB_API}/user/installations?per_page=${PAGE}`);
  if (!installations.length) return { needsInstall: true };

  // Installed on all of the user's repositories: look up the known names directly, a user may own
  // hundreds of repositories. Only an installation on the signed-in user's own account counts: the list
  // also holds installations reached as a collaborator, and the repository Skizz creates below lands on
  // the token's account, not there.
  const me = (await request(`${GITHUB_API}/user`)).login;
  const own = installations.find((i) =>
    i.repository_selection === "all" && i.account.type === "User" && i.account.login === me);
  if (own) {
    const owner = own.account.login;
    const found = (await Promise.all(KNOWN_NAMES.map((name) => existing(request, owner, name)))).filter(Boolean);
    const chosen = found.find((r) => `${r.owner}/${r.name}` === remembered);
    if (chosen || found.length === 1) return { repo: chosen ?? found[0] };
    if (found.length > 1) return { choices: found };
    const created = await createRepo(request);
    return created ? { repo: created } : { needsInstall: true, installed: true };
  }

  // Installed on chosen repositories.
  const repos = await reposOf(request, installations);
  const known = repos.find((r) => `${r.owner}/${r.name}` === remembered) ?? repos.find((r) => KNOWN_NAMES.includes(r.name));
  if (known) return { repo: named(known) };
  // Never a public repository on Skizz's own say: the drawings would be for everyone to see.
  const hidden = repos.filter((r) => !r.public);
  if (hidden.length === 1) return { repo: named(hidden[0]) };
  if (hidden.length > 1) return { choices: hidden.map(named) };
  // Installed on no private repository: GitHub gives Skizz the repository it creates with the user's token.
  const created = await createRepo(request);
  const reached = created && (await reposOf(request, installations)).some((r) => r.owner === created.owner && r.name === created.name);
  return reached ? { repo: created } : { needsInstall: true, installed: true };
}

// The repository owner/name if it exists and Skizz can reach it, else null.
async function existing(request, owner, name) {
  try {
    const r = await request(`${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`);
    return { owner: r.owner.login, name: r.name };
  } catch (err) {
    if (err.status === 404) return null; // not there, or not given to Skizz: GitHub does not say which
    throw err; // a rate limit or a refusal is not "no repository": never guess from it
  }
}

const named = ({ owner, name }) => ({ owner, name });

// Every repository the given installations of Skizz can write to, page after page.
async function reposOf(request, installations) {
  const repos = [];
  for (const installation of installations) {
    if (installation.suspended_at) continue; // GitHub refuses everything on it
    for (let page = 1; ; page++) {
      const data = await request(`${GITHUB_API}/user/installations/${installation.id}/repositories?per_page=${PAGE}&page=${page}`);
      for (const r of data.repositories) {
        if (!r.archived && r.permissions?.push !== false) repos.push({ owner: r.owner.login, name: r.name, public: r.private === false });
      }
      if (data.repositories.length < PAGE) break;
    }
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
    // Not allowed, or the name is taken by a repository Skizz was not given.
    if (err.status === 403 || err.status === 404 || err.status === 422) return null;
    throw err;
  }
}
