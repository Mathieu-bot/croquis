# M3 — Never lose

Covers R5 and R6 (F1 on tab close, F5). One pull request per task, each merged only with `npm test` green. The roadmap row says what M3 contains.

## Tasks
1. **Local drafts** (F5). `src/ports/drafts.js`, `src/adapters/indexeddb-drafts.js`, `src/app/recover-drafts.js`; the sync engine writes a draft within 500 ms of a change and removes it once the storage holds it. Drafts of closed tabs are saved at the next start and on reconnect, under the conflict rule. Sign-out is refused while a draft waits. TLA+ model: a tab that closes; a variant without drafts must fail.
   Verify: tests of the engine and of recovery; `npm run model`; checklist 12 (close within 1 s of an edit).
2. **History and restore.** `history(path)`, `readAt` on the storage port; "History" in a drawing's menu; restoring writes a new version.
   Verify: tests (order, restore adds a version); checklist 12.
3. **Recently deleted.** Built from the repository's deletion commits; restoring brings the files back in one commit.
   Verify: tests (delete then restore gives the same content); checklist 6.
4. **Synced library.** `.skizz/library.excalidrawlib`, loaded with the editor, saved on change.
   Verify: tests (load after save gives the same library); checklist 19.
5. **Offline.** Service worker for the app and the editor; drawings already opened are kept on the device and can be opened, edited and created without a network.
   Verify: checklist 12 offline.

## Decisions
- A draft belongs to one tab (Web Locks): a live tab's draft is never saved by another tab.
- Recovery is idempotent: a draft whose content is already stored is dropped.
- Recently deleted lists what Skizz deleted (its `delete …` commits). Files removed outside Skizz are in the history only.
- Library conflicts merge the two libraries by item (nothing is lost; a removed shape may come back).
- Offline needs D15 to allow keeping opened drawings on the device, erased at sign-out (changed in task 5).

## Edge cases
- Write applied but reply lost, then the tab closes (task 1: content comparison).
- The drawing was deleted or moved elsewhere while its draft waited (task 1: conflict copy).
- Restoring a deleted file whose name is taken (task 3: refused with a message).
- The browser denies IndexedDB (task 1: saving works as before; drafts are skipped with a console error).
