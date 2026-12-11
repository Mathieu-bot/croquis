# Skizz — roadmap

Each milestone is one or more pull requests. Each pull request:
- implements part of the spec and runs its checks;
- replays the [end-to-end checklist](e2e-checklist.md) steps that exist so far;
- updates the results table in [TRUST.md](../TRUST.md);
- is reviewed against the code rules of [06-architecture.md](06-architecture.md).

A pull request that finds a wrong requirement or decision fixes the spec **first**.

Before a milestone starts, its open questions (O…) are settled by a small prototype, and its *(recheck)* assumptions are checked against the providers' current pages.

| Milestone | Content | Requirements | Formal | Open questions | Verify |
|---|---|---|---|---|---|
| M0 Foundations | behavior-preserving refactor into layers; React 19; storage port with the GitHub adapter and the fake; `SaveSync.tla` and its failing variants; sync-engine property tests | R2, R3, R4 | F1, F2, F3, F4 | — | `npm test`; `npm run model` (correct model passes, each variant fails); checklist 0–10 |
| M1 Sign-in (done) | serve new versions on Cloudflare Pages, with `github.io` frozen on a `stable` branch (D18); welcome screen; GitHub App and the Worker for the code exchange and renewal; French and English | R1, R13, R15 | F8 | O1 | static tests (credentials, both dictionaries); checklist 1, 11 |
| M2 Google Drive (postponed) | Drive adapter behind the same port, with detect and repair (D19); Google sign-in in code mode | R1, R4 on Drive | F2 on Drive | O2, O7 | the adapter contract tests; checklist 4, 10 on Drive |
| M3 Never lose (done) | offline drafts and app cache; recently deleted; history and restore; synced library | R5, R6 | F1 (tab close), F5 | — | `npm run model` with drafts; property tests; checklist 6, 12 |
| M4 Share and comment (done) | encrypted shares, read-only and edit (guest edits kept while the owner is offline); revocation; comments with per-share policy; rate limit; threads under a guest-chosen name; deletion by the owner; open-comment badge on home | R7, R8 | F6 | O4 | encryption property test; Worker tests; checklist 13, 14 (not yet replayed with two real GitHub accounts) |
| M5 Shared folders (done) | encrypted shared spaces; invitations good for seven days; key rotation; copies in each member's storage | R9 | F6, F7 | O4 | property tests with a vanishing server; checklist 15 (not yet replayed with two real GitHub accounts) |
| M6 Together | live rooms; voice and screen sharing | R10 | F6 | O4 | checklist 16 |
| M7 Present | slides from frames; phone remote; PDF | R11 | — | — | slide-order tests; checklist 17 |
| M8 AI | provider and key settings; text to diagram on the selection | R12 | F8 | O5 | static test; checklist 18 |

## Not planned

- PPTX export.
- Automatic merging of conflicting versions: both are kept.
- A native mobile app.
- Any readable copy of user data on our server.
