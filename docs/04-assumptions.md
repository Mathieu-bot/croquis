# Skizz — assumptions about the providers

A formula of [03-data-safety.md](03-data-safety.md) holds only if these hold. Each gives its source, what relies on it, and **what happens if it is false**.

- *(assumed)*: the provider documents no such guarantee.
- *(recheck)*: a free-tier fact that changes over time. It is checked against the provider's pricing page right before the milestone that depends on it (O4).
- *(verified 2026-12-09)*: read in the provider's official documentation on that date.
- *(observed)*: seen in a real test, but not stated by the documentation.

| Id | Assumption | Source | Used by | If false |
|---|---|---|---|---|
| A-GH-1 | A contents `PUT` with a `sha` succeeds only if that sha is the current blob; otherwise it answers 409. The docs list 409 without saying when *(observed)* | GitHub REST docs, "Create or update file contents"; a two-tab test | F2 | two devices could overwrite each other. Fallback: save through a commit on the listed base, whose fast-forward rule is documented (A-GH-2) |
| A-GH-2 | Updating a branch without `force` succeeds only as a fast-forward | GitHub REST docs, "Update a reference" | F4 | a move built on a stale listing could undo a save |
| A-GH-3 | A commit stays readable while the branch reaches it | git object model | R5 history | history and recently deleted could lose versions |
| A-GH-4 | A GitHub App acting for a user reaches only repositories that both the app's installation and the user can reach. User tokens last 8 hours; renewal tokens last 6 months and change at each use; renewal needs the client secret *(verified 2026-12-09)* | GitHub Apps docs | R1, D6, F8 | a stolen token would reach more than the drawings |
| A-GH-5 | A recursive tree listing is complete unless it says `truncated` (above 100,000 entries or 7 MB) *(verified 2026-12-09)* | GitHub REST docs, "Get a tree" | R3, F4 | an incomplete home: Skizz refuses moves and deletes when truncated |
| A-GH-6 | Free accounts get private repositories. The REST quota is 5,000 requests per hour per user, **shared** with the user's other tokens and apps *(verified 2026-12-09)* | GitHub pricing and rate limits | R14 | saving stops with a clear message, never shown as saved (F1) |
| A-GH-7 | The contents API serves files up to 1 MB fully; the git blob API serves up to 100 MB | GitHub REST docs *(verified 2026-12-09)* | R4 | drawings with large images: Skizz reads by blob (as today) and refuses a drawing above 100 MB with a message |
| A-GH-8 | A repository created with a user token is reached by the app's installation on all repositories. A return from an installation comes without the `state` value *(GitHub docs; not yet replayed with a new account)* | GitHub Apps docs | R1, D6 | the first sign-in would ask to install again |
| A-GH-9 | The commits of a path stop at its rename; the renaming commit lists the file with its `previous_filename` | GitHub REST docs, "List commits" and "Get a commit" | R5 history | the history of a moved drawing would start at the move |
| A-GD-1 | `drive.file` is non-sensitive. Skizz sees only the files it created or that the user opened with it, so a file added from the Drive website is invisible *(verified 2026-12-09)* | Google Drive API docs, scopes | R1, F8, D5 | Skizz would see the whole Drive |
| A-GD-2 | An update **cannot** be made conditional: v3 has no etag and `files.update` no precondition *(verified 2026-12-09)* | Drive API v3 reference, v2-to-v3 guide | F2, D19 | (this one is false, by design of the API: hence D19) |
| A-GD-3 | An unmarked revision is purged 30 days after newer content, or once 100 unmarked revisions exist; up to 200 per file can be kept forever; the latest is never purged *(verified 2026-12-09)*. Trashed files stay 30 days *(recheck)* | Drive API, "Manage revisions" | R5, D7, D19 | shorter history on Drive, said on the history screen |
| A-GD-4 | Moving a folder is one change of its parent, so its content moves with it | Drive API docs | F4 | a folder move could be seen half-done |
| A-GD-5 | Browser-only Google sign-in gives a short-lived access token, no renewal token, and renews only through a dialog; the code mode gives a renewal token to a backend *(verified 2026-12-09)* | Google Identity Services, token and code model guides | D5 | — (this is why D5 uses the code mode) |
| A-GD-6 | The revision list shows a write as soon as the write returns *(open: O2)* | none yet | F2, D19 | an overwrite between two devices could go unnoticed; the prototype of M2 decides |
| A-CF-1 | Free Workers, D1 and Durable Objects need no payment method, have the quotas of D3 and no inactivity pause *(verified 2026-12-09, except "no payment method": recheck)* | Cloudflare pricing and limits pages | D3, R14 | sharing, comments and rooms stop until midnight UTC; saving goes on, and expired sessions wait (D2) |
| A-CF-3 | D1 holds 500 MB per free database and 2 MB per row; a free Workers request gets 10 ms of CPU, 50 subrequests, and 100,000 requests a day *(verified 2026-12-11; rows written a day: 100,000, from a secondary source)* | Cloudflare D1 and Workers limits pages | R7, R9, R14 | sharing stops with a message; saving goes on |
| A-CF-2 | Static files on Cloudflare Pages are free and unlimited, each project on its own `*.pages.dev` subdomain, which is on the Public Suffix List *(verified 2026-12-09)* | Cloudflare docs, publicsuffix.org | D18 | the app would share an origin or a site with others |
| A-NET-1 | The network eventually comes back (fairness) | a modelling choice | F1, F5 | edits stay as drafts on the device, and the status never says saved |
| A-BROWSER-1 | A request started while the tab closes may not finish | HTML page lifecycle | F5 | that is why drafts are written within 500 ms |
| A-BROWSER-2 | IndexedDB is kept until the user clears site data, or until eviction unless persistent storage is granted *(assumed)* | Storage standard | F5 | unsent drafts could be lost; Skizz asks for persistence and warns while drafts exist |
| A-BROWSER-3 | Pages of one origin share storage; every Pages site of one account shares `<account>.github.io` | HTML origin model | F8, O6 | true, hence O6 |
| A-EDITOR-1 | Every change to a scene raises the version of at least one element | the editor component's data model *(assumed)* | F1 | an edit might not be noticed; the property tests use real scenes |
| A-EDITOR-2 | Serializing then loading gives the same scene, files and library | the editor component's docs | F1, R6 | a save could drop embedded images |
| A-EDITOR-3 | The editor exports its list of languages, takes one by code, loads only that one, and falls back to English *(observed 2026-12-10: 27 languages, German shown)* | the editor component's docs and types | R13 | the menu or the editor would stay in English |
| A-CDN-1 | esm.sh serves the same code for the same pinned URL *(assumed)* | esm.sh docs | R15 | a changed build would run with the user's tokens ([05-threats.md](05-threats.md)) |
| A-CRYPTO-1 | Web Crypto AES-GCM with a random 96-bit IV per message gives confidentiality and integrity | Web Crypto spec, NIST SP 800-38D | F6 | our server could read or alter shared content |
| A-RTC-1 | WebRTC encrypts media between peers. Cloudflare's STUN is free and unlimited; TURN costs $0.05/GB outside its video product *(verified 2026-12-09)* | WebRTC spec, Cloudflare Realtime docs | R10, D12 | voice fails on networks that block direct connections: said plainly |
| A-AI-1 | The provider receives only what Skizz sends, under its own terms | the provider's terms | R12 | what was sent may be kept by the provider; Skizz sends only on an explicit action |

## What local tests do not cover

- The **fake storage** implements A-GH-1, A-GH-2 and A-GD-2 **as we read them**. If a provider behaves differently, the tests stay green while the app is wrong. Checklist step 10, with two real tabs on each provider, is the check against reality.
- The **TLA+ model** describes the protocol, not the JavaScript (see [03-data-safety.md](03-data-safety.md), "The model").
