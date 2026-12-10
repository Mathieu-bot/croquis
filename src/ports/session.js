// The session port: what sign-in needs from the GitHub session (src/adapters/github-session.js).

/**
 * @typedef {object} Session
 * @property {boolean} signedIn   a session is kept in this browser (it may have ended on GitHub's side)
 * @property {(options: { install: boolean }) => Promise<void>} signIn
 *   Opens GitHub (its install screen when `install`) and resolves once signed in.
 * @property {() => Promise<boolean>} continueWithInstall
 *   Sends the GitHub window still open after authorizing on to the install screen, and resolves
 *   true once back; false when no GitHub window answers.
 * @property {() => void} closeSignInWindow   closes the GitHub window, if one still waits
 */
