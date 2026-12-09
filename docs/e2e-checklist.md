# Croquis — end-to-end checklist

Replayed in a real browser before every merge. Only the steps whose feature exists are run; record the result in the pull request.

Work in a **test folder** (for example `zz-test/`) of the drawings repository, and delete it at the end (step 21). Desktop width first, then 390 px for step 8.

| # | Step | Expected | Formula |
|---|---|---|---|
| 0 | Hard-reload the page (bypass the cache) and note the commit being tested | the page runs the code under test, not a cached script | — |
| 1 | Sign in; then sign out and sign in with a wrong token | home appears; with the wrong token, a plain message says the token was refused | F17 |
| 2 | Keyboard only: Tab through the home screen, `/` focuses search, Enter opens a card, Escape closes a dialog | everything is reachable with a visible focus ring | F22 |
| 3 | Look at the home screen | previews match the drawings; an empty drawing says "Empty"; newest first; recency groups; folder counts match the cards | F6, F7, F10 |
| 4 | Create a drawing in the test folder, draw a shape, wait | the dot turns grey, then shows "Saving…", then turns green; a `save` commit appears on GitHub | F1 |
| 5 | Rename and move it from the editor's name, then again from the card's ⋯ menu | address, tab title and island follow; one `move` commit each | F4, F9 |
| 6 | Delete the drawing, then a folder with drawings inside | they leave the home screen; a `delete` commit; the files are still in the GitHub history | F4, F14 |
| 7 | Switch the theme from the account menu, then inside the editor; reload | home and editor always match; the choice survives the reload | F11 |
| 8 | At 390 px: home and editor | no horizontal scroll; folders in a strip; the island does not cover the toolbar | F22 |
| 9 | Open a drawing and press Back at once; open, Back then Forward quickly; reload while a drawing is open; open a link with a broken `#` | screen and address always agree; the reload reopens the drawing; the broken link shows a plain message on home | F9 |
| 10 | Open the same drawing in two tabs; edit in tab A and wait for green; edit in tab B | tab B saves a "(conflit …)" copy and says so; tab A's version is intact | F2 |
| 11 | Edit, then replace the stored token with an invalid value before the save | the login form appears; after entering the right token, the editor comes back and the edit is saved | F1 |
| 12 | Cut the network (developer tools, offline), edit, then restore it | the dot never turns green while offline; an error is shown; after reconnecting, the edit is saved. After PR H: reload while offline restores the draft | F1, F16 |
| 13 | After PR D: switch the browser language between French and English | every text changes; nothing stays in the other language | F12 |
| 14 | After PR E: add a shape to the library, reload, open another drawing | the shape is still in the library; `.croquis/library.excalidrawlib` changed on GitHub | F13 |
| 15 | After PR F: make three versions, restore the first, then restore a deleted drawing | content matches the first version; all versions remain in the history; the deleted drawing is back | F14 |
| 16 | After PR G: three frames, present | slides follow the chosen order; arrows navigate; Escape exits | F15 |
| 17 | After PR I: open a room in two browsers | edits appear in both; the relay log shows no readable content | F19 |
| 18 | After PR J: start a call between two browsers | both hear each other; the relay carries only signaling | F20 |
| 19 | After PR K: without configuration, then with a test endpoint | no AI control without configuration; with it, the request is sent only after the action and contains only the selection | F21 |
| 20 | Contrast spot checks in both themes; system setting "reduce motion" on | text contrast at least 4.5:1; no pulsing animation | F22 |
| 21 | Delete the test folder | the repository is back to its state before step 4 (apart from history) | — |
