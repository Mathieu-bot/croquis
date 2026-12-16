// The session port: what sign-in needs from the GitHub session (src/adapters/github-session.js).

/**
 * @typedef {object} GitHubSetup
 * @property {{ owner: string, name: string }} [repo]
 * @property {{ owner: string, name: string }[]} [choices]
 * @property {true} [needsInstall]
 * @property {true} [installed]
 *
 * @typedef {object} Session
 * @property {boolean} signedIn   a session is hinted in this browser (it may have ended on GitHub's side)
 * @property {(options: { install: boolean, remembered?: string | null }) => Promise<GitHubSetup>} signIn
 *   Opens GitHub (its install screen when `install`) and resolves with the repository setup.
 * @property {(options?: { remembered?: string | null }) => Promise<GitHubSetup | false>} continueWithInstall
 *   Sends the GitHub window still open after authorizing on to the install screen; false when no window answers.
 * @property {(repo: { owner: string, name: string }) => Promise<GitHubSetup>} choose
 *   Completes a sign-in where several repositories were offered.
 * @property {() => GitHubSetup | null} takeSetup   takes the setup result of a redirected return from GitHub.
 * @property {() => void} closeSignInWindow   closes the GitHub window, if one still waits
 */
