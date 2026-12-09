# Croquis — verification report

The code, the tests and this specification are written with an AI coding agent. The agent is treated as an **untrusted component**: this report lists the mistakes that were caught and **which check caught them**, then the state of every formula. Nothing is marked done without a check that ran.

## Status per formula (as of PR A)

| Formula | State | Evidence today |
|---|---|---|
| F1 No lost edit | partial | logic reviewed twice (PR #1, PR #2); autosave seen in Chrome. No model, no property test yet (C). Tab-close gap open (H) |
| F2 No silent overwrite | partial | sha sent on every write and conflict path reviewed; not yet replayed with two real tabs (checklist step 10). No model yet (C) |
| F3 One queue | partial | `exclusive()` used for every write (review). No static or model check yet (B, C) |
| F4 Atomic moves | partial | `movePaths` example tests (2); move and delete done in Chrome |
| F5 Path rules | examples | `lib.test.js`: path helpers, `validName`, `conflictPath` |
| F6 Listing consistency | examples | `listDrawings`, `listFolders`, the hidden-folder regression test |
| F7 Order and groups | examples | `relativeTime`, `groupByRecency` tests |
| F8 Search | examples | `matchesSearch` test |
| F9 Navigation | manual | the PR #2 review scenarios replayed in Chrome (back during opening, back then forward, malformed link) |
| F10 Previews | manual | checked in Chrome; "Empty" confirmed against a drawing with 0 elements |
| F11 One theme | manual | both directions checked in Chrome |
| F12–F16, F19–F21 | not started | features not built yet |
| F17 Token confinement | review only | CSP present; static test planned (B) |
| F18 Budget | not measured | |
| F22 Accessibility | partial | labels and keyboard focus reviewed; no full keyboard pass yet |

Test count: 13 example tests, all passing.

## Mistakes caught, and what caught them

| # | Mistake | Caught by | Fix |
|---|---|---|---|
| 1 | A save landing in the middle of a move rewrote the old path and left a stale sha | manual test in Chrome | one queue for every repository operation (F3) |
| 2 | A failed save followed by opening another drawing dropped the unsaved edits | code review (separate agent) | block the operation while the open drawing is dirty |
| 3 | Closing the tab during an in-flight save went unnoticed | code review | pending-operation counter + `visibilitychange` flush |
| 4 | The saved sha could differ from the content read (two separate reads) | code review | read by blob sha |
| 5 | A move could undo a concurrent save | code review | commit on the listed base, non-fast-forward rejected (F4) |
| 6 | A dialog ran whichever action was current when its turn came | code review | capture the action before queueing |
| 7 | Two conflicts in the same minute produced the same file name | code review | seconds in the conflict name (F5) |
| 8 | A test expected the 4th of the month to be "earlier" when it was 5 days before the 9th | the test itself, failing | test date corrected (the code was right) |
| 9 | Back/forward while a drawing was opening left screen and address out of step | code review | read the hash inside the queue (F9) |
| 10 | After re-entering an expired token, the login form stayed over the open drawing and its edits were not retried | code review | show the editor again and flush |
| 11 | A failing date query blocked saves, moves and opening drawings | code review | dates made optional, failure logged |
| 12 | Sign-out ignored a failed save | code review | sign-out cancelled while the drawing is dirty |
| 13 | Escape could close a dialog whose action was still running, hiding its error | code review | dialog locked while busy |
| 14 | A malformed link broke startup, then showed a raw "URI malformed" | code review, then manual test | parse inside the queue, plain message |
| 15 | Folder counts included drawings the grid hides | code review | same hidden rule in both, plus a regression test (F6) |
| 16 | A first verification of fix 14 ran against the old cached script and seemed to fail | reading the stack trace line numbers | hard reload before every manual check (checklist step 0) |

## Not done, or not done the way the method asks

| Point | State | What it would take |
|---|---|---|
| Model of the save protocol | not written | PR C |
| Property tests | none yet (examples only) | PR B and C |
| End-to-end automation | manual checklist by choice (no browser download) | an automated browser runner if the checklist grows too long |
| Token isolation from other `github.io` sites | open (known limit 1) | dedicated account, custom domain or `sessionStorage` |
| Vendored editor bundle with integrity | open (known limit 2) | evaluate size and update process |
