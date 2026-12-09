# Croquis — specification

Every requirement of [00-requirements.md](00-requirements.md) that is not left to human review is written here as a formula: first-order logic, with `□` ("always") and `◇` ("eventually") for the properties that unfold over time. Each formula names:
- **Translation**: where the rule lives in code (today's file → planned path, see [04-architecture.md](04-architecture.md));
- **Checked by**: what verifies that translation;
- **Delivered in**: the pull request of [05-roadmap.md](05-roadmap.md) that implements or checks it.

The assumptions about GitHub, the browser and the other providers (A-…) are in [02-assumptions.md](02-assumptions.md): a formula holds only under them.

## Sorts, functions and predicates

| Sort | Meaning |
|---|---|
| `Path` | a file path in the drawings repository, `/`-separated |
| `Sha` | a git blob or commit identifier |
| `Edit` | one change made in the editor (a new scene version) |
| `Scene` | the serialized content of a drawing |
| `Op` | one repository operation: list, read, write, commit |
| `Instant` | time |

| Symbol | Meaning |
|---|---|
| `head(p)` | sha of the blob at path `p` on the branch tip (`⊥` if absent) |
| `base(w)` | sha the client believed current when it issued write `w` |
| `content(e)` | scene after edit `e` |
| `stored(e)` | some commit of the repository contains `content(e)` (or a later edit of the same drawing) at the drawing's path |
| `conflictCopy(e)` | some commit contains `content(e)` at `conflictPath(p, t)` |
| `draft(e)` | the device's draft store holds `content(e)` for path `p` |
| `saveState` | `saved`, `dirty`, `saving` or `error`, as shown to the user |
| `visible(p)` | `isDrawing(p) ∧ ¬∃ segment of p starting with "."` |
| `modified(p)` | date of the last commit that touched `p` |
| `norm(s)` | `s` decomposed (NFD), diacritics removed, lower-cased |

---

## F1 — No lost edit

```
∀e. edit(e) → ◇(stored(e) ∨ conflictCopy(e) ∨ draft(e))
∀e. edit(e) ∧ ¬(stored(e) ∨ conflictCopy(e)) → saveState ≠ saved          (never claim "saved" too early)
```
- **Translation**: `onChange`, `saveNow`, `saveConflictCopy`, `keepForRetry`, `saveThenFetchListing` in `app.js` → `src/app/sync-engine.js`. The model is `models/tla/SaveSync.tla`, properties `EditNeverLost` and `NoFalseSaved`.
- **Checked by**:
  - TLC, under fairness assumption A-NET-1: the network is eventually back.
  - Property tests of the sync engine against a fake repository that fails, conflicts and expires the token at random.
  - Checklist steps 4, 10, 11 and 12.
- **Relies on**: A-EDITOR-1 (every change raises an element version), A-EDITOR-2 (serialization round-trips), A-NET-1, A-BROWSER-1.
- **Known gap until PR H**: a tab closed within the 2-second autosave delay relies on A-BROWSER-1, which is not guaranteed. PR H closes it by writing a draft at most 500 ms after each change.
- **Delivered in**: C (model + tests), H (drafts).

## F2 — No silent overwrite

```
∀w write to p. applied(w) → head(p) = base(w) at the instant w applies
∀w. rejected(w, conflict) → ◇ conflictCopy(content(w))
```
- **Translation**: `writeFile(path, text, sha)` sends the sha; `ConflictError` leads to `saveConflictCopy` (`github.js`, `app.js` → `src/adapters/github-repository.js`, `src/app/sync-engine.js`). Model invariant: `NoSilentOverwrite`.
- **Checked by**:
  - TLC, with a second device writing the same path.
  - Property tests with the fake repository enforcing compare-and-swap.
  - Checklist step 10 (two tabs).
- **Relies on**: A-GH-1.
- **Delivered in**: C.

## F3 — One queue per tab

```
∀o₁ ≠ o₂ ∈ Op issued by one tab. ¬overlap(o₁, o₂)
```
- **Translation**: `exclusive(fn)` in `app.js` → `src/app/sync-engine.js`. Every write goes through it.
- **Checked by**:
  - TLC: the variant `SaveSyncNoQueue.tla` **must** fail.
  - A property test: random interleavings of edits, moves, deletes and navigations never run two operations at once.
  - A static test: no module outside `src/app/` calls the repository port.
- **Delivered in**: B (static test), C.

## F4 — Atomic moves and deletes

```
move(from, to) = one commit c with parent(c) = listedBase
  ∧ ∀p. isInside(p, from) → (head'(to + p[|from|:]) = head(p) ∧ head'(p) = ⊥)
  ∧ (tip ≠ listedBase → rejected)
delete(q) = one commit c ∧ ∀p. isInside(p, q) → head'(p) = ⊥
```
- **Translation**: `movePaths` (`lib.js` → `src/domain/paths.js`) and `commitChanges` (`github.js`).
- **Checked by**:
  - Property tests of `movePaths`: every file inside `from` is moved; nothing outside is touched; a target that exists or lies inside the source is refused.
  - A fake repository test: a concurrent commit makes the move fail without any partial change.
- **Relies on**: A-GH-2.
- **Delivered in**: B.

## F5 — Path rules

```
validName(n) ↔ trim(n) ≠ "" ∧ "/" ∉ n ∧ "\" ∉ n ∧ ¬startsWith(n, ".") ∧ ".." ∉ n
isInside(p, f) ↔ p = f ∨ startsWith(p, f + "/")
∀p, t₁ ≠ t₂ (to the second). conflictPath(p, t₁) ≠ conflictPath(p, t₂) ∧ isDrawing(conflictPath(p, t₁))
```
- **Translation**: `validName`, `isInside`, `conflictPath` in `lib.js` → `src/domain/paths.js`.
- **Checked by**: example tests in `lib.test.js` today; property tests after B.
- **Delivered in**: done (examples), B (properties).

## F6 — Listing consistency

```
grid = [d | d blob ∧ visible(d)]
∀f visible folder. count(f) = |{d ∈ grid : isInside(d, f)}|
```
- **Translation**: `listDrawings`, `listFolders` in `lib.js` → `src/domain/listing.js`. Both use the same `isHidden` rule.
- **Checked by**: example tests, including the regression for drawings under a hidden folder; property tests after B.
- **Relies on**: A-GH-6. When the listing is `truncated`, the grid may be incomplete, so moves and deletes are refused (added in B).
- **Delivered in**: done (examples), B.

## F7 — Order and recency groups

```
∀i < j. modified(grid[i]) ≥ modified(grid[j])          (unknown dates last; ties by name)
concat(groups) = grid ∧ ∀g. g ≠ []
∀d ∈ g. label(g) = Today ↔ sameDay(modified(d), now)
                 = This week ↔ 1 ≤ days(modified(d), now) < 7
                 = Earlier otherwise
```
- **Translation**: `listDrawings`, `groupByRecency`, `relativeTime` in `lib.js` → `src/domain/listing.js`, `src/domain/time.js`.
- **Checked by**: example tests; property tests after B.
- **Delivered in**: done (examples), B.

## F8 — Search

```
matches(d, q) ↔ norm(trim(q)) is a substring of norm(folder(d) + "/" + name(d))
```
- **Translation**: `matchesSearch` in `lib.js` → `src/domain/search.js`.
- **Checked by**: example tests; a property test (case and accents never change the result) after B.
- **Delivered in**: done (examples), B.

## F9 — Navigation

```
settled(queue) → (view = editor(p) ↔ hash = p ∧ p ∈ grid)
               ∧ (view = home ↔ hash = "" ∨ hash invalid ∨ p ∉ grid)
leaving the editor ∧ saveState = error → view stays editor(p) ∧ hash = p
```
- **Translation**: `followHash`, `mountDrawing`, `unmountDrawing` in `app.js` → `src/app/navigation.js`. The hash is read **inside** the queue.
- **Checked by**:
  - Property tests over random sequences of navigate, back, forward, failed save and slow mount.
  - Checklist step 9.
  - The PR #2 review scenarios (back during an opening, back then forward) are kept as regression tests.
- **Delivered in**: B.

## F10 — Preview fidelity

```
∀ card c. preview(c) = render(blob(sha(c)))     (a blob never changes, so the cache key is the sha)
render(blob) = "Empty" ↔ no non-deleted element
```
- **Translation**: `renderThumbnail`, `fillThumbnail` in `app.js` → `src/adapters/thumbnail-renderer.js`.
- **Checked by**: a property test with a fake renderer (the cache never serves one sha's preview for another); checklist step 3.
- **Delivered in**: B.

## F11 — One theme

```
□ theme(home) = theme(editor) = storedTheme
```
- **Translation**: `saveAndApplyTheme`, `onChange` in `app.js` → `src/ui/theme.js`.
- **Checked by**: a test with a fake editor bridge; checklist step 7.
- **Delivered in**: B.

## F12 — Complete translations

```
keys(fr) = keys(en)
∀ user-visible string s in src/ui. s is produced by t(key)
```
- **Translation**: `src/ui/i18n/fr.js`, `src/ui/i18n/en.js`, `t()`.
- **Checked by**:
  - A static test: same key set; no French or English literal passed to `textContent`, `title` or `aria-label` outside the dictionaries.
  - Human review of both languages (checklist step 13).
- **Delivered in**: D.

## F13 — Library persistence

```
load(save(L)) = L
∀ library change. saved through the queue (F3) with the F2 conflict rule
```
- **Translation**: planned `src/app/library.js`, file `.croquis/library.excalidrawlib`.
- **Checked by**: a round-trip property test; fake repository conflict test; checklist step 14.
- **Relies on**: A-EDITOR-2.
- **Delivered in**: E.

## F14 — Non-destructive history

```
restore(p, v) = write(p, content(p at v)) as a NEW commit
∀ commit v. v reachable after restore           (history is never rewritten)
deleted(p) → ∃ v. content(p at v) available in "recently deleted"
```
- **Translation**: planned `src/app/history.js`.
- **Checked by**: property tests on the fake repository (the history only grows); checklist step 15.
- **Relies on**: A-GH-3.
- **Delivered in**: F.

## F15 — Slide order

```
numbered(F) ↔ ∀ frame f ∈ F. name(f) starts with a number
order(F) = sort by that number         if numbered(F)
         = sort by (row(f), x(f))      otherwise, where row groups frames whose tops differ by less than half the smallest frame height
```
- **Translation**: planned `src/domain/presentation.js`.
- **Checked by**: property tests (the order is a permutation of the frames; it is stable when frames move without changing rows); checklist step 16.
- **Delivered in**: G.

## F16 — Offline drafts

```
□ (draft(p) ↔ ∃e. edit(e) on p ∧ ¬stored(e) ∧ ¬conflictCopy(e))      (after at most 500 ms)
draft deleted → its content is stored or in a conflict copy
online ∧ draft(p) → ◇ replay(p) under F2
```
- **Translation**: planned `src/adapters/indexeddb-draft-store.js`, `src/app/sync-engine.js`. Model actions `GoOffline`, `GoOnline`, `CloseTab` in `SaveSync.tla`.
- **Checked by**: TLC (invariant `DraftUntilStored`); property tests; checklist step 12 (Chrome offline mode).
- **Delivered in**: C (model), H.

## F17 — Token confinement

```
∀ request r carrying the token. host(r) = api.github.com ∧ token ∈ header(Authorization) ∧ token ∉ url(r)
token ∉ logs ∧ token ∉ repository ∧ token ∉ any other storage key than the login entry
CSP connect-src ⊆ {api.github.com, esm.sh}       (later: + the configured relay and AI endpoint)
every remote module URL carries an exact version
```
- **Translation**: `request` in `github.js` → `src/adapters/github-repository.js`; the CSP meta tag in `index.html`.
- **Checked by**: a static test reading the sources (one place builds the header; no `console.*` call receives the config; the CSP lists only allowed hosts; esm.sh URLs are pinned); a fine-grained token (A-GH-4).
- **Does not cover**: another site on the same `github.io` origin reading `localStorage` (A-BROWSER-3), or a compromised CDN build (A-CDN-1). Both are known limits in [03-threats.md](03-threats.md).
- **Delivered in**: B.

## F18 — Light on a modest computer

```
view = home → no editor mounted
home with 200 drawings: JS heap ≤ 150 MB after previews load; first card visible ≤ 3 s on a warm cache
previews requested only for cards within 200 px of the viewport
```
- **Translation**: `unmountDrawing`, `thumbnailObserver` in `app.js` → `src/ui/home.js`.
- **Checked by**: measurement in Chrome (performance panel and `performance.memory`) on a seeded test repository, recorded in [06-report.md](06-report.md). The numbers are a budget to keep, not a proof.
- **Delivered in**: B (first measurement), then re-measured at each feature.

## F19 — Encrypted collaboration rooms

```
∀ message m relayed. relay observes only (roomId, iv, AES-GCM(key, m))
key ∈ URL fragment only (never sent to any server)
only the owner's tab writes the shared drawing to the repository (F2 applies)
```
- **Translation**: planned `src/adapters/collab-relay.js`, `src/app/collaboration.js`.
- **Checked by**: B (Web Crypto AES-GCM); a property test (every frame sent by the adapter decrypts with the key and nothing else leaves); review of the relay code; checklist step 17.
- **Relies on**: A-WEBCRYPTO-1, A-HOST-1.
- **Delivered in**: I.

## F20 — Voice

```
media(peer₁, peer₂) flows peer to peer, or through a TURN server when the network requires it; the relay carries only signaling
```
- **Translation**: planned `src/adapters/voice.js`.
- **Checked by**: B (WebRTC, DTLS-SRTP encryption); checklist step 18 (two browsers).
- **Relies on**: A-RTC-1, A-RTC-2.
- **Delivered in**: J.

## F21 — AI only on request

```
∀ request r to the AI endpoint. ∃ explicit user action a just before r ∧ payload(r) ⊆ selection(a)
¬configured → no AI control is shown and no request is possible
```
- **Translation**: planned `src/app/assistant.js`, `src/adapters/ai-endpoint.js`.
- **Checked by**: a static test (the endpoint adapter is called from one use case only); a property test (the payload never contains elements outside the selection); checklist step 19.
- **Delivered in**: K.

## F22 — Accessibility

```
every action reachable by keyboard ∧ every control has an accessible name
text contrast ≥ 4.5:1 (AA) in both themes ∧ visible focus ∧ prefers-reduced-motion respected
usable at 360 px wide
```
- **Translation**: `index.html` styles, `src/ui/*`.
- **Checked by**: checklist steps 2, 8 and 20 (keyboard only, 390 px, contrast spot checks). Human review: there is no automated proof.
- **Delivered in**: every UI pull request.
