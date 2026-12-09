# Croquis — requirements and how each one is checked

Every requirement goes through three questions, in this order:

1. **Can it be written without ambiguity?** If not: plain language, examples, human review.
2. **Is it a generic problem already solved by a proven component?** If so: use the component, and specify *how we use it* (its usage contract).
3. **Would a failure cost data or trust?** If so: a formal check (model checking) on top of tests. Otherwise: property tests.

The answer picks the technique. Effort goes where a mistake would hurt: losing a drawing is the worst failure Croquis can have, so the save protocol gets a model checker; the order of cards on the home screen only gets property tests.

**Legend:**
- **MC**: model checking (TLA+ checked by TLC)
- **PT**: property tests (random inputs against an oracle written from the formula)
- **Ex**: examples + human review
- **B**: proven component + usage contract
- **S**: static check (a test that reads the source code)
- **M**: measured budget

"Where" names today's file and, after the refactor, the planned path from [04-architecture.md](04-architecture.md).

| # | Requirement | Q1 | Q2 | Q3 | Class | Formulas | Where |
|---|---|---|---|---|---|---|---|
| R1 | Free: only free tiers (GitHub repository and Pages; an optional free relay host for collaboration) | yes | yes (GitHub) | trust | **B** + review | — | [02-assumptions.md](02-assumptions.md) A-GH-5, A-HOST-* |
| R2 | Nothing lives only on the device: a system wipe loses no drawing. The device keeps only the token, preferences and temporary offline drafts | yes | git | data | **B** + **PT** | F1, F16 | `github.js` → `src/adapters/github-repository.js` |
| R3 | No manual save: autosave about 2 s after the last edit | yes | no | data | **MC** + **PT** | F1 | `app.js` → `src/app/sync-engine.js` |
| R4 | An edit is never lost: failed save, tab closed, expired token, offline | yes | no | **data** | **MC** + **PT** | F1, F3, F16 | `SaveSync.tla`, `src/app/sync-engine.js` |
| R5 | A newer remote version is never silently overwritten | yes | yes (git sha compare-and-swap) | **data** | **MC** + **B** + **PT** | F2 | `SaveSync.tla`, `writeFile` |
| R6 | Nested folders: create, rename, move, delete | yes | yes (git trees) | data | **B** + **PT** | F4, F5 | `movePaths`, `commitChanges` |
| R7 | Home: previews, newest first, recency groups, accent-insensitive search | yes | no | low | **PT** + Ex | F6, F7, F8, F10 | `lib.js` → `src/domain/*` |
| R8 | Editor: the full editor, minimal chrome, save state always visible | partly ("minimal") | yes (editor component) | trust | **B** + Ex | F1 (visible state) | `index.html`, `src/ui/editor.js` |
| R9 | Light on a modest computer: no build step, no editor mounted on the home screen, previews loaded only near the screen | partly ("light") | no | trust | **M** + **S** | F18 | `src/ui/home.js` |
| R10 | Light and dark themes, shared by home and editor | yes | no | low | **PT** + Ex | F11 | `saveAndApplyTheme` |
| R11 | French and English interface, following the browser, French by default | yes | no | trust | **S** + Ex | F12 | `src/ui/i18n/{fr,en}.js` (planned) |
| R12 | Saved library of reusable shapes | yes | yes (editor library format) | data | **PT** | F13 | planned |
| R13 | Version history with non-destructive restore | yes | yes (git history) | data | **B** + **PT** | F14 | planned |
| R14 | Presentation mode from frames | partly (order) | no | low | **PT** + Ex | F15 | planned |
| R15 | Offline: open drawings already seen, edit them, sync on reconnect | yes | partly (Service Worker, IndexedDB) | **data** | **MC** + **PT** | F16 | planned |
| R16 | The token stays confidential and has least privilege | yes | yes (fine-grained token) | **data** | **B** + **S** | F17 | `github.js`, CSP in `index.html` |
| R17 | Accessible (keyboard, labels, contrast) and usable down to 360 px wide | partly | no | trust | Ex + checklist | F22 | [e2e-checklist.md](e2e-checklist.md) |
| R18 | A deletion stays recoverable | yes | yes (git history) | data | **B** + **PT** | F4, F14 | `deleteItem` |
| R19 | Navigation: back/forward work, a reload reopens the open drawing | yes | no | trust | **PT** | F9 | `followHash` → `src/app/navigation.js` |
| R20 | Supply chain: every remote module has a pinned version | yes | partly (CDN) | data | **S** + review | F17 | `index.html`, `app.js` |
| R21 | Live collaboration in end-to-end encrypted rooms over a free relay | yes | yes (Web Crypto, relay) | **data** | **B** + **PT** + review | F19 | planned |
| R22 | Voice calls between collaborators | yes | yes (WebRTC) | trust | **B** + Ex | F20 | planned |
| R23 | AI help: opt-in, with the user's own key, nothing sent without an explicit action | yes | yes (the provider's API) | **data** | **S** + **PT** | F21 | planned |
| R24 | Usable without the app: plain `.excalidraw` files in a git repository | yes | yes (git, file format) | data | **B** | — | repository layout |

## Ambiguous requirements and the choices made (to be validated)

A proof of the wrong rule is worth nothing, so these choices come first.

| Ambiguity | Choice | Consequence |
|---|---|---|
| "Last modified": last edit inside the drawing, or last change to the file? | The date of the **last commit touching the path** | A move or rename counts as a modification and brings the drawing to the top |
| Two devices edited the same drawing: merge or keep both? | **Keep both**, never merge automatically | A "(conflit date)" copy appears; the user picks what to keep |
| Does "delete" erase for good? | **No.** The file leaves the tip of the branch and stays in the history | Restoring a deleted drawing comes with the history feature (a "recently deleted" view) |
| "Nothing stored on the computer" vs offline editing | Offline **drafts** in IndexedDB are the only exception | A draft is deleted as soon as GitHub has its content. Clearing site data while offline loses unsent drafts (see [03-threats.md](03-threats.md)) |
| One library per drawing, or one for everything? | **One per repository**, in `.croquis/library.excalidrawlib` | The same shapes appear in every drawing and on every device |
| Theme and language: per device or per account? | **Per browser**, not stored in the repository | Another browser starts with its own system language and the light theme |
| Slide order in presentation mode | By **frame name** if every frame name starts with a number; otherwise **top to bottom, then left to right** | Renaming frames "1 …", "2 …" gives full control |
| Who saves a shared drawing during live collaboration? | **Only the owner's tab** writes to the repository; guests edit through the room | A guest needs no token. Without the owner online, guests' changes are not saved |
| Which AI provider? | **None by default.** The user configures an endpoint and a key; the feature stays hidden otherwise | No drawing content leaves without that configuration and an explicit action |
| Autosave delay | **2 s** after the last change, a retry every **10 s** on failure | A burst of edits makes one commit, not one per stroke |
