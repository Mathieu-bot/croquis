# Skizz — end-to-end checklist

Replayed in a real browser before every merge. Run only the steps whose milestone is done, and record the result in the pull request.

Work in a test folder (for example `zz-test/`) and delete it at the end (step 21). Run each storage provider that exists.

| # | Step | Expected | Milestone |
|---|---|---|---|
| 0 | Hard-reload (bypass the cache) and note the commit under test | the page runs the code under test | — |
| 1 | Sign in; sign out with an unsaved edit; sign in again; let the session expire during an edit | one click per provider; the edit is saved before signing out, or signing out is refused; after expiry, signing in again keeps the drawing open and saves the edit | today (token), M1 |
| 2 | Keyboard only: Tab through home, `/` focuses search, Enter opens a drawing, Escape closes a dialog | everything reachable, focus always visible | done |
| 3 | Look at home; search with and without accents | previews match the drawings; newest first; Today / This week / Earlier; folder counts match the cards | done |
| 4 | Create a drawing, draw, wait | status goes saving, then saved; the file appears in the storage | done |
| 5 | Rename and move a drawing, then a folder with drawings inside | address, tab title and island follow; nothing is left half-moved | done |
| 6 | Delete a drawing, then a folder; restore both from Recently deleted | they leave home; after restore, they are back with their content | done (delete), M3 (restore) |
| 7 | Switch the theme on home and in the editor; reload | home and editor always match; the choice survives the reload | done |
| 8 | At 360 px, then on a tablet with a pen | no horizontal scroll; on home, folders as chips, a sub-folder's chip reading "parent / child"; the editor's tools stay reachable; the pen draws | done (360 px); not yet on a real phone or tablet |
| 9 | Back right after opening a drawing; Back then Forward quickly; reload inside a drawing; open a broken link | screen and address always agree; reload reopens the drawing; a broken link shows a message on home | done |
| 10 | Open one drawing in two tabs; edit in A until saved; edit in B | B keeps a conflict copy and says so; A's version is intact | done (GitHub), M2 (Drive) |
| 11 | Switch the browser language between French and English | every text changes; none stays in the other language | M1 |
| 12 | Offline: edit, reload, reconnect. Close the tab within 1 s of an edit and reopen. Restore an old version from history | offline edits survive the reload and are saved on reconnect; the closed-tab edit is back; the restore adds a version and the others remain | M3 |
| 13 | Share read-only, open in a private window, save a change, then revoke; share "can edit" | the viewer sees the drawing and its update; after revoking, the link fails; an edit made in the private window reaches the owner's repository when the owner's app is open. Server logs show no readable content | done |
| 14 | As a guest on an "anyone" link, pick a name, pin a comment, reply, resolve; as the owner, see the badge on home, delete a reply, then the thread (second click); open a "signed-in only" link without signing in | the guest's name on pin and thread; home counts open threads; a deleted thread says so in the guest's open popover within 10 s; the second link refuses | done |
| 15 | Invite a second account to a shared folder; both edit; remove it | both see changes; the drawings are also in each member's storage; the removed member no longer gets new versions | done; needs a second real GitHub account, not yet replayed |
| 16 | Room between two browsers, with voice and screen sharing | changes and pointers live; both hear each other; the screen appears | M6 |
| 17 | Three frames; present from the computer, then control from a phone; export PDF | slides in the chosen order; the phone moves them; the PDF has one page per slide | M7 |
| 18 | AI without configuration, then with a key; generate from a selection | no AI control before configuration; the request leaves only on the action, with only the selection | M8 |
| 19 | Add a shape to the library; reload; open another drawing on another device | the shape is there | M3 |
| 20 | Home with 200 drawings: open `tests/browser/budget.html` (fake storage, 200 generated drawings), scroll the whole grid, then read page memory in the browser's task manager | under 150 MB | done (harness) |
| 21 | Delete the test folder | the storage is back to its earlier state, apart from history | — |
