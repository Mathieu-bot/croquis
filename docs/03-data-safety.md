# Skizz — data safety, written formally

Only the rules whose failure would **cost a drawing or expose it** are written as formulas. Each formula has:
- **Translation:** where it lives in the code (planned paths, see [06-architecture.md](06-architecture.md));
- **Checked by:** what verifies that translation;
- **Milestone:** when it is delivered ([07-roadmap.md](07-roadmap.md)).

A formula holds only under the assumptions it names ([04-assumptions.md](04-assumptions.md)).

`□` means "always" and `◇` "eventually".

## Symbols

| Symbol | Meaning |
|---|---|
| `e` | one edit made in the editor (a new version of the scene) |
| `stored(e)` | the user's storage holds `e`'s content, or a later edit of the same drawing, at the drawing's path |
| `conflictCopy(e)` | the storage holds `e`'s content under a conflict name |
| `draft(e)` | the device's draft store holds `e`'s content |
| `version(p)` | the storage's current version of path `p` (a git blob sha, or a Drive revision); `⊥` if absent |
| `status` | `saved`, `saving`, `not saved` or `offline`, as shown to the user |
| `server` | everything our Cloudflare server stores or relays |

## The storage contract

Every storage adapter (GitHub, Drive, and the in-memory fake used by the tests) must offer:

| Operation | Contract |
|---|---|
| `list()` | every drawing and folder, each with its version and last change date. Says when the list may be incomplete |
| `read(p)` | content and version of `p` |
| `write(p, content, expected)` | either refuses with `Conflict` when `version(p) ≠ expected` and changes nothing (**exact** adapters), or writes and reports every version it replaced that was not `expected` (**repairing** adapters) |
| `apply(changes, base)` | a move or delete of many paths, applied entirely or not at all, and refused if the storage changed since `base` |
| `trash(p)`, `restore(p)` | delete recoverably, and bring back |
| `history(p)`, `readAt(p, v)` | past versions |

- **GitHub** is exact for `write` and `apply` (A-GH-1, A-GH-2).
- **Drive** cannot refuse a stale write (A-GD-2), so its adapter is repairing (D19). It compares the revision list before and after writing, and reports the replaced revision, which Drive still keeps (A-GD-3). The sync engine turns every reported version into a conflict copy, so the formulas below hold for both kinds.

## F1 — No edit is lost
```
∀e. edit(e) → ◇(stored(e) ∨ conflictCopy(e))
∀e. edit(e) ∧ ¬(stored(e) ∨ conflictCopy(e)) → □(status ≠ saved ∨ a later edit is stored)
```
- **Translation:** `src/app/sync-engine.js`.
- **Checked by:**
  - TLC on `models/tla/SaveSync.tla`, properties `EditNeverLost` and `NoFalseSaved`, under the fairness assumption A-NET-1.
  - Property tests of the sync engine on the fake storage, which fails, conflicts and expires sessions at random.
- **Relies on:** A-NET-1, A-EDITOR-1, A-EDITOR-2, and F5 for a tab closed before saving.
- **Milestone:** M0 (model and tests); M3 (drafts close the tab-close gap).

## F2 — Nothing is overwritten silently
```
exact:      ∀ write w to p. applied(w) → version(p) = expected(w) when w applies
            ∀w. rejected(w, Conflict) → ◇ conflictCopy(content(w))
repairing:  ∀ version v replaced by w. v ≠ expected(w) → ◇ conflictCopy(v)
both:       no version that was ever stored is lost without a copy
```
- **Translation:** the adapters' `write` (`src/adapters/*-storage.js`) and conflict handling in `src/app/sync-engine.js`.
- **Checked by:**
  - TLC: a second device writes the same path (invariant `NoSilentOverwrite`), with an exact storage (M0) and later with a repairing one (M2).
  - Property tests on the fake storage.
  - An adapter contract test run against each real adapter's request builder.
  - Checklist step 10, with two real tabs.
- **Relies on:** A-GH-1 for GitHub; A-GD-3 and A-GD-6 for Drive.
- **Milestone:** M0 (GitHub), M2 (Drive).

## F3 — One tab never runs two storage operations at once
```
∀ o₁ ≠ o₂ storage operations of one tab. ¬overlap(o₁, o₂)
```
- **Translation:** the sync engine's single queue. Nothing outside `src/app/` calls the storage port, except previews: they read a stored version by its id, and a stored version never changes, so they cannot interfere with a save.
- **Checked by:**
  - TLC: the variant `SaveSyncNoQueue.cfg` **must** fail.
  - A property test with random interleavings of edits, moves, deletes and navigation.
  - A static test on imports.
- **Milestone:** M0.

## F4 — A move or delete is all or nothing
```
apply(changes, base) → (all changes applied ∧ storage unchanged since base) ∨ nothing applied
```
- **Translation:** `movePaths` (`src/domain/paths.js`) builds the change list; the adapter's `apply` runs it.
  - GitHub: one commit on `base`.
  - Drive: moving a folder is one change of its parent, and deleting is one trash call.
- **Checked by:**
  - Property tests of `movePaths`: everything inside moves, nothing outside does, and a target inside the source is refused.
  - A fake-storage test: a concurrent change makes the move fail with no partial result.
- **Relies on:** A-GH-2, A-GD-4.
- **Milestone:** M0.

## F5 — A draft exists until the edit is stored
```
∀e. edit(e) → within 500 ms draft(e)
∀e. draft(e) is removed → stored(e) ∨ conflictCopy(e)
```
- **Translation:** the sync engine writes a draft 300 ms after a change (`src/adapters/indexeddb-drafts.js`) and removes it once the storage holds it. `src/app/recover-drafts.js` saves the drafts of closed tabs at the next start and on reconnect, through the same `write` (so F2 still applies).
- **Checked by:** TLC (a tab that closes; without drafts it must fail); tests of the engine and of the recovery; checklist step 12.
- **Relies on:** A-BROWSER-2.
- **Milestone:** M3.

## F6 — Our server never sees a drawing, a comment or a key
```
∀ m ∈ server. m = encrypt(k, x) for a key k never sent to the server
∀ link. key(link) is only in the part after "#"
```
- **Translation:** `src/adapters/crypto.js` (Web Crypto AES-GCM, a random IV per message). Every call to the server goes through `src/adapters/server-client.js`, which accepts only ciphertext. Paths are inside the ciphertext.
- **Checked by:**
  - A property test: every request body the server client sends decrypts with the key, and contains no plaintext field other than ids, sizes and policy flags.
  - A static test: nothing else calls the server.
  - Review of `functions/`.
- **Relies on:** A-CRYPTO-1.
- **Does not hide:** who talks to whom, when, and how much (metadata, [05-threats.md](05-threats.md)).
- **Milestone:** M4.

## F7 — A shared drawing survives our server
```
∀ member m, shared drawing d. opened(m, d) → ◇ inOwnStorage(m, d)
∀ d removed or taken back to an older version in a storage by a sync. a holder of the key wrote that
```
- **Translation:** `src/app/mirror.js` writes the member's copy into their storage, through the sync engine's queue and conditional writes (F2, F3). `src/app/space-storage.js` seals each document with its id and version, and a deletion as a sealed marker, so only a holder of the key can remove a drawing; each device remembers the highest version it has seen. Through a share link, nothing removes the owner's drawing.
- **Checked by:** property tests with a server that vanishes at a random moment; tests with a server that hides, flags or replays documents; checklist step 15.
- **Does not cover:** a device that sees a drawing for the first time trusts the version it is given.
- **Milestone:** M5.

## F9 — No edit made in a shared space is lost
```
∀e by an owner, member or guest. edit(e) → ◇(inSpaceAndStorage(e) ∨ conflictCopy(e))
∀ write w to a space document d. applied(w) → version(d) = expected(w) when w applies
```
- **Translation:** `src/domain/plan-sync.js` decides, `src/app/mirror.js` applies, the server refuses a stale write (412).
- **Checked by:** one test per rule of the plan; a property test with random changes on both sides and failures: both sides converge and no content disappears.
- **Milestone:** M4.

## F8 — Credentials go only to their owner
```
∀ request r carrying a credential c. host(r) = provider(c) ∧ c ∈ header(r)
∀c. c ∉ URL ∪ logs ∪ storage files ∪ server storage
```
- **Translation:** one module per provider builds the authorization header.
- **Checked by:**
  - A static test: no other module reads a credential; no `console.*` receives one; the content security policy lists only allowed hosts.
  - Review of the Worker: it exchanges and renews GitHub and Google codes with the app secrets, returns the tokens to the browser, and stores and logs none of them.
- **Does not hide:** the Worker sees each token while it passes through. Whoever controls the Worker could keep them ([05-threats.md](05-threats.md)).
- **Relies on:** A-BROWSER-3 (the limit that motivates O6).
- **Milestone:** M1, and every milestone after it.

## The model

`models/tla/SaveSync.tla` describes one drawing, two devices, an exact storage with versions, and a network that loses requests or replies, then comes back. M2 adds a repairing storage (`SaveSyncRepairing.cfg`); M3 added a tab that closes and is opened again, and drafts (F5).

Fairness (A-NET-1): autosave timers fire, requests that are not lost are eventually answered, and failures are bounded (`MaxFailures`), so the network comes back. A refused session stops the retries until the user signs in again; that wait is outside the model, and the property tests cover the save after signing in again.

| Must hold | Must fail (proves the property is not empty) |
|---|---|
| `SaveSync.cfg`: F1 (`NoFalseSaved`, `EditNeverLost`), F2 (`NoSilentOverwrite`), F3 (`AtMostOneInFlight`) | `SaveSyncNoQueue` (saves do not wait for each other), `SaveSyncNoVersion` (writes without `expected`), `SaveSyncClearAfterAck` (the edit is marked saved when the write returns, so an edit made meanwhile is dropped), `SaveSyncNoDrafts` (a closed tab loses its unsaved edits) |

`npm run tools` downloads TLC once (its checksum is pinned); `npm run model` runs TLC on each configuration and fails if the protocol breaks a property or a variant passes. `npm run verify` runs the tests, then the model. The model covers the protocol, not the JavaScript. The gap between the two is covered by the property tests, which drive the real sync engine through the same failures. That is a test, not a proof.
