# Skizz — requirements

Each requirement is a **user journey with acceptance criteria** (D17). Its checks come from three questions:

1. Can it be written without ambiguity?
2. Is it already solved by a proven component (used under its contract)?
3. Would a failure cost a drawing or the user's trust?

The answers give the check:

| Check | When | Where |
|---|---|---|
| **Formal** | a failure costs data or trust, and the rule is unambiguous | a formula, a TLA+ model and property tests: [03-data-safety.md](03-data-safety.md) |
| **Component** | a proven component already solves it | its contract is in [04-assumptions.md](04-assumptions.md) |
| **Tests** | unambiguous, no data at stake | example or property tests on the pure code |
| **Static** | a rule about what the code may contain | a test that reads the sources |
| **Review** | look, feel, wording | the [end-to-end checklist](e2e-checklist.md) |
| **Measured** | a budget | measured in the browser |

"Done" means it works today on GitHub storage. Milestones (M…) are in [07-roadmap.md](07-roadmap.md).

## R1 — Sign in with one click (M1)
- The welcome screen shows **Continue with Google** and **Continue with GitHub** (D4).
- On first sign-in, the user's storage is prepared with nothing typed and no credential pasted (D5, D6):
  - on Drive, Skizz creates its folder by itself;
  - on GitHub, the user authorizes Skizz, and installs it the first time; Skizz then finds or creates the private repository itself (D6).
- Access is limited to that storage (Drive `drive.file`; GitHub App installed on the repositories the user chooses).
- Sessions stay signed in by themselves (D5, D6). If sign-in ends, Skizz asks to sign in again **without closing the drawing**, then saves the pending edit.
- Signing out never discards an unsaved edit: Skizz saves first, or refuses with a message.
- **Checks:** Component (Google sign-in library, GitHub App, A-GD-1, A-GH-4), Formal (F1 for the expiry case), Review (checklist 1).

## R2 — Organize drawings (done)
- Folders nest. Folders and drawings can be created, renamed, moved and deleted.
- Moving or renaming a folder moves everything inside it in one step: never half-moved (F4).
- Names cannot be empty, contain `/` or `\`, start with `.`, or contain `..`.
- Files and folders whose name starts with `.` belong to Skizz and stay hidden.
- **Checks:** Tests (path rules as properties), Formal (F4).

## R3 — Find a drawing (done)
- Home shows a preview of every drawing in the current folder and its subfolders, **newest first**.
  - "Newest" is the last time the drawing was saved, moved or renamed.
  - Drawings are grouped as Today, This week and Earlier.
- A folder's count equals the number of drawings shown when it is selected.
- Search matches the folder path and name, ignoring case and accents.
- **Checks:** Tests (listing, order, groups and search as properties). An incomplete listing (A-GH-5) blocks moves and deletes.

## R4 — Draw without thinking about saving (done)
- There is no save button.
  - A change is saved about 2 seconds after the last edit.
  - It is retried every 10 seconds while saving fails.
- The status shows **saved**, **saving**, **not saved** (with the reason) or **offline**.
  - It never shows "saved" before the storage has confirmed the write (F1).
- A drawing with large images opens (up to 100 MB on GitHub, A-GH-7). A drawing too large to save shows a message, never a silent failure.
- If the drawing changed elsewhere since it was opened, **both versions are kept**. On GitHub, the stale write is refused; on Drive, it is detected right after and repaired from the revisions (D19).
  - The new one is saved as "name (conflict DATE TIME)".
  - Nothing is ever overwritten silently (F2).
- **Checks:** Formal (F1, F2, F3), Review (checklist 4, 10).

## R5 — Never lose a drawing (M3)
- A deleted drawing or folder goes to **Recently deleted** and can be restored from there.
  - On GitHub, it stays recoverable from the history forever (A-GH-3).
  - On Drive, it can be restored for 30 days (A-GD-3).
- **History:** every drawing has its versions, and restoring one adds a new version, so it never erases the others.
  - Drive keeps a shorter history (D7); the history screen says how far back it goes.
- **Offline:** without a network, the user can still open drawings already seen on that device, edit them and create new ones. Edits are kept as local drafts and saved on reconnect, under the conflict rule (D15; F1, F2, F5).
- **Closing the tab** within 2 seconds of an edit loses nothing: a local draft exists within half a second of every change (F5).
- **Leaving Skizz** loses nothing: drawings are plain `.excalidraw` files in the user's storage, which the free editor opens.
- **Checks:** Formal (F1, F5), Tests (history order, restore), Review (checklist 6, 12).

## R6 — Same library everywhere (M3)
- Shapes added to the library appear on every device after reload.
- The library is a file in the user's storage (`.skizz/library.excalidrawlib`) and follows the conflict rule.
- **Checks:** Tests (load after save gives the same library), Formal (F2), Review (checklist 19).

## R7 — Share a drawing (done)
- The owner creates a **read-only** link or a **can edit** link (D9). Each link has its own comment policy (R8).
- **Read-only:** the visitor sees the drawing without an account, refreshed each time the owner saves.
- **Can edit:** the guest changes the drawing without an account. Their edits reach the owner's storage when the owner's app is next open, under the conflict rule (D9). Seeing each other live comes with M6 (R10).
- A drawing too large to share (over 10 MB once compressed) is refused with a message; saving it goes on as usual.
- **Revoking** a link makes it stop working at once. A link also expires after **24 hours, 7 days or 30 days** (30 days by default; never can be chosen), enforced by the server; the share dialog shows the expiry date and expired links, and still lets the owner remove them.
- An edit link adds at most 20 documents (conflict copies included).
- Our server never receives the drawing in readable form, nor the key (F6).
- **Checks:** Formal (F6), Tests (revocation, refresh), Review (checklist 13).

## R8 — Comments (done)
- A comment opens a thread pinned to a point of the drawing, shown beside its pin. Anyone allowed to comment replies, resolves or reopens it.
- The share decides who may comment: **anyone with the link** or **signed-in people only** (D10). A guest picks a name when joining (one is offered, and it can be changed); a GitHub sign-in shows a verified mark.
- The owner deletes a comment, or a thread with its replies, after a second click. It is gone for everyone and frees the quota.
- Comments are encrypted like the share (F6). Posting is rate-limited per address (per account when signed in). At most 500 comments per link and 4 MB per owner.
- Home shows the number of open threads on each shared drawing that takes comments.
- **Checks:** Formal (F6), Tests (policy and owner-only deletion on the server; the panel and the home badge without a browser), Review (checklist 14).

## R9 — Shared folders (done)
- The owner invites members with a link. Every member sees and edits the folder's drawings, in a folder of their own storage.
- Two members changing a drawing at the same moment get two versions: nothing is lost.
- Removing a member stops their access to new versions (D11).
- Members need a GitHub account. An invitation is good for seven days, and the owner makes a new one. A member can leave; the owner can stop sharing.
- Each member's app keeps a copy of the shared drawings in their own storage. If our server disappears, nothing a member has opened is lost (F7).
- **Checks:** Formal (F6, F7), Tests (membership, key rotation), Review (checklist 15).

## R10 — Draw together, talk, share a screen (M6)
- Everyone in a room sees changes and pointers live.
- Voice and screen sharing go directly between participants; our server only connects them (D12). On a network that blocks direct connections, Skizz says voice is unavailable.
- Room messages are end-to-end encrypted (F6).
- Only members with access to the drawing's storage save it, under R4's rules.
- **Checks:** Formal (F6), Component (WebRTC, A-RTC-1), Review (checklist 16).

## R11 — Present (M7)
- Frames become slides, in the order of D13. Arrows move between slides; Escape exits.
- A phone can act as a remote by scanning a code.
- The slides or the whole drawing can be exported as PDF.
- **Checks:** Tests (slide order), Review (checklist 17).

## R12 — AI with your own key (M8)
- AI is off until the user enters a provider and a key, kept in memory only and never stored in the browser.
- Nothing leaves the device for the AI provider except after an explicit action: the prompt, with the texts of the selection or, with no selection, of the open drawing, announced before sending (D14, D26, A-AI-1).
- **Checks:** Static (only the AI module talks to the AI endpoint), Tests, Review (checklist 18).

## R13 — Works on every device, in two languages (done; not yet checked on a real phone or tablet)
- Usable from 360 px wide. Pen and touch work on tablets.
- On phones, home shows folders as chips (a sub-folder as "parent / child"), two drawings a row and "New" within thumb reach; tablets get a narrower sidebar.
- Skizz's screens in French and English, following the browser, with no string left in the other language. The editor in every language it offers. The account menu changes the language at once (D16).
- Light and dark themes, identical on home and in the editor. The theme is remembered per device.
- Every action is reachable with the keyboard, with a visible focus. Text contrast is at least 4.5:1.
- **Checks:** Static (both dictionaries have the same keys, every key is used, no French text outside them), Review (checklist 2, 7, 8, 11).

## R14 — Light and free (all milestones)
- **Light:** no build step, and the app installs nothing.
  - The editor is unloaded on the home screen; previews load only when visible.
  - Home with 200 drawings stays under 150 MB of page memory.
- **Free:** it costs nothing to run.
  - Only free tiers are used (A-GH-6, A-CF-1). Their limits are rechecked before each milestone that depends on them (O4).
  - When a limit is reached, the affected feature stops with a clear message. Saving to the user's own storage never depends on our server's data; only sign-in and shared features need it, and edits wait as drafts meanwhile (D2).
- **Checks:** Measured (memory, checklist 20), Review.

## R15 — Private and safe (all milestones)
- Sign-in credentials and the AI key go only to their own provider. They never appear in a URL, a log or a stored drawing (F8).
- The page runs only its own scripts and pinned versions of its libraries.
- **Checks:** Static (F8, pinned versions, allowed hosts), [05-threats.md](05-threats.md).
