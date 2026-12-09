# Croquis — assumptions about the providers

A formula of [03-data-safety.md](03-data-safety.md) holds only if these hold. Each gives its source, what relies on it, and **what happens if it is false**.

- *(assumed)*: the provider documents no such guarantee.
- *(recheck)*: a free-tier fact that changes over time. It is checked against the provider's pricing page right before the milestone that depends on it (O4).

| Id | Assumption | Source | Used by | If false |
|---|---|---|---|---|
| A-GH-1 | A contents `PUT` with a `sha` succeeds only if that sha is the current blob; creating without a sha fails if the file exists | GitHub REST docs, "Create or update file contents" | F2 | two devices could overwrite each other |
| A-GH-2 | Updating a branch without `force` succeeds only as a fast-forward | GitHub REST docs, "Update a reference" | F4 | a move built on a stale listing could undo a save |
| A-GH-3 | A commit stays readable while the branch reaches it | git object model | R5 history | history and recently deleted could lose versions |
| A-GH-4 | A GitHub App installed on one repository, acting for the user, reaches that repository only; user tokens expire after 8 hours and refresh *(recheck)* | GitHub Apps docs | R1, F8 | a stolen token would reach more than the drawings |
| A-GH-5 | A recursive tree listing is complete unless it says `truncated` | GitHub REST docs, "Get a tree" | R3, F4 | an incomplete home: Croquis refuses moves and deletes when truncated |
| A-GH-6 | Free accounts get private repositories; the REST quota is 5,000 requests per hour per user *(recheck)* | GitHub pricing and rate limits | R14 | saving stops with a clear message, never shown as saved (F1) |
| A-GD-1 | With the `drive.file` scope, Croquis sees only the files it created or that the user opened with it | Google Drive API docs, scopes | R1, F8 | Croquis would see the whole Drive |
| A-GD-2 | An update can be made conditional on the file's current version *(open: O2)* | Drive API docs | F2 | the adapter checks just before writing, leaving a one-request race window (declared) |
| A-GD-3 | Trashed files stay restorable for 30 days; old revisions are kept about 30 days or 100 revisions unless marked "keep forever" *(recheck)* | Drive help and API docs | R5, D7 | shorter history on Drive, said on the history screen |
| A-GD-4 | Moving a folder is one change of its parent, so its content moves with it | Drive API docs | F4 | a folder move could be seen half-done |
| A-CF-1 | Free Workers, D1, R2 and Durable Objects never pause, and their daily quotas cover a small app *(recheck)* | Cloudflare pricing pages | D3, R14 | sharing, comments and rooms stop until the next day; personal saving is unaffected |
| A-NET-1 | The network eventually comes back (fairness) | a modelling choice | F1, F5 | edits stay as drafts on the device, and the status never says saved |
| A-BROWSER-1 | A request started while the tab closes may not finish | HTML page lifecycle | F5 | that is why drafts are written within 500 ms |
| A-BROWSER-2 | IndexedDB is kept until the user clears site data, or until eviction unless persistent storage is granted *(assumed)* | Storage standard | F5 | unsent drafts could be lost; Croquis asks for persistence and warns while drafts exist |
| A-BROWSER-3 | Pages of one origin share storage; every Pages site of one account shares `<account>.github.io` | HTML origin model | F8, O6 | true, hence O6 |
| A-EDITOR-1 | Every change to a scene raises the version of at least one element | the editor component's data model *(assumed)* | F1 | an edit might not be noticed; the property tests use real scenes |
| A-EDITOR-2 | Serializing then loading gives the same scene, files and library | the editor component's docs | F1, R6 | a save could drop embedded images |
| A-CDN-1 | esm.sh serves the same code for the same pinned URL *(assumed)* | esm.sh docs | R15 | a changed build would run with the user's tokens ([05-threats.md](05-threats.md)) |
| A-CRYPTO-1 | Web Crypto AES-GCM with a random 96-bit IV per message gives confidentiality and integrity | Web Crypto spec, NIST SP 800-38D | F6 | our server could read or alter shared content |
| A-RTC-1 | WebRTC encrypts media between peers; strict networks need a TURN relay, whose free capacity is limited *(recheck)* | WebRTC spec, providers' pages | R10 | voice fails on strict networks |
| A-AI-1 | The provider receives only what Croquis sends, under its own terms | the provider's terms | R12 | what was sent may be kept by the provider; Croquis sends only on an explicit action |

## What local tests do not cover

- The **fake storage** implements A-GH-1, A-GH-2 and A-GD-2 **as we read them**. If a provider behaves differently, the tests stay green while the app is wrong. Checklist step 10, with two real tabs on each provider, is the check against reality.
- The **TLA+ model** describes the protocol, not the JavaScript (see [03-data-safety.md](03-data-safety.md), "The model").
