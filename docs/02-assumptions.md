# Croquis — assumptions about the providers

A formula from [01-specification.md](01-specification.md) only holds if these hold. Each assumption gives its source, the formulas that rely on it, and **what happens if it is false**.

- *(assumed)*: not verified, because the provider documents no such guarantee or it changes over time.
- *(recheck)*: free-tier facts that must be checked against the provider's current pages right before the pull request that depends on them.

| Id | Assumption | Source | Used by | If false |
|---|---|---|---|---|
| A-GH-1 | `PUT /repos/{o}/{r}/contents/{path}` with a `sha` succeeds only if that sha is the current blob at `path`; otherwise it answers 409 (or 422). Creating with no sha fails if the file exists | GitHub REST documentation, "Create or update file contents" | F2, F16 | Two devices could overwrite each other silently. The conflict copy would never be made |
| A-GH-2 | `PATCH /git/refs/heads/{branch}` without `force` succeeds only as a fast-forward; otherwise 422 | GitHub REST documentation, "Update a reference" | F4 | A move or delete built on a stale listing could undo a save made in between |
| A-GH-3 | Commits are never rewritten by GitHub itself; a blob stays readable by sha while a commit reaches it | git object model | F14, R18, R24 | History and "recently deleted" could lose versions |
| A-GH-4 | A fine-grained token limited to one repository with "Contents: read and write" can read and write that repository's files and nothing else | GitHub documentation on fine-grained tokens | F17, R16 | A stolen token would reach more than the drawings |
| A-GH-5 | Free accounts get unlimited private repositories and GitHub Pages for public repositories; the REST quota is 5,000 requests per hour per token; GraphQL 5,000 points per hour *(recheck)* | GitHub pricing and rate-limit pages | R1, F18 | A paid plan would be needed, or a quota error would block saves (shown as an error, never as "saved", by F1) |
| A-GH-6 | A recursive tree listing returns every entry unless `truncated` is true (above about 100,000 entries or 7 MB) | GitHub REST documentation, "Get a tree" | F6 | A huge repository would show an incomplete home screen. Croquis must refuse to move or delete when `truncated` is true *(to add in B)* |
| A-NET-1 | The network to GitHub is eventually available again (fairness) | none: it is a choice of model | F1, F16 (liveness) | Edits stay as drafts on the device (F16) and the save dot stays red; nothing claims "saved" |
| A-BROWSER-1 | A request started in `beforeunload` or `visibilitychange` may **not** finish: browsers do not guarantee it *(assumed false)* | HTML specification, page lifecycle | F1 | That is why PR H writes a local draft within 500 ms of each change. Until then, the last 2 seconds before closing the tab are at risk |
| A-BROWSER-2 | `localStorage` and IndexedDB are kept until the user clears site data or the browser evicts them under storage pressure | Storage specification; IndexedDB may be evicted unless `navigator.storage.persist()` is granted *(assumed)* | F16, R2 | Unsent offline drafts would be lost. PR H asks for persistent storage and shows a warning while drafts exist |
| A-BROWSER-3 | Two pages from the same origin share `localStorage`. All project sites of one GitHub account live on the same `<account>.github.io` origin | HTML origin model | F17 | This one is **true**, and that is the problem: see [03-threats.md](03-threats.md), known limit 1 |
| A-EDITOR-1 | Every change to the scene raises the `version` of at least one element, and deleting marks `isDeleted` while raising the version | editor component source and data model *(assumed)* | F1 (change detection) | An edit might not mark the drawing dirty, so it would not be saved. PT on the sync engine uses real scenes to catch this |
| A-EDITOR-2 | `serializeAsJSON` then `loadFromBlob` round-trips a scene, its embedded files and the library format | editor component documentation | F1, F13, R24 | A save could lose embedded images or library items |
| A-CDN-1 | esm.sh serves the same code for the same pinned version URL | esm.sh documentation *(assumed)*: it builds on demand, so the bytes are not guaranteed identical | F17, R20 | A changed or compromised build would run with access to the token: see [03-threats.md](03-threats.md), known limit 2 |
| A-HOST-1 | A free host can run a small WebSocket relay; it may sleep after about 15 minutes idle and wake in tens of seconds *(recheck)* | the host's free-tier page | R1, R21, F19 | Collaboration starts slowly after a pause, or needs another free host |
| A-RTC-1 | WebRTC encrypts media with DTLS-SRTP between peers | WebRTC specification | F20 | Voice could be overheard on the network |
| A-RTC-2 | Some networks need a TURN relay; free TURN capacity is limited *(recheck)* | providers' pages | F20, R1 | Voice fails on strict networks unless a TURN server is configured |
| A-AI-1 | The configured AI endpoint receives only what Croquis sends, and its use is governed by the provider's terms | the provider's terms *(user's choice)* | F21 | Sent content could be retained by the provider. Croquis sends only the selection, on an explicit action |
| A-WEBCRYPTO-1 | `crypto.subtle` AES-GCM with a random 96-bit IV per message gives confidentiality and integrity | Web Crypto specification, NIST SP 800-38D | F19 | The relay could read or alter collaboration traffic |

## What local tests do not cover

- **The fake repository** used by the property tests implements A-GH-1 and A-GH-2 **as we read them**. If GitHub behaves differently, those tests stay green while the app is wrong. Checklist step 10 (two real tabs against the real API) is the check against reality.
- **The TLA+ model** describes the protocol, not the JavaScript. The gap between the two is covered by the property tests, not by a proof.
