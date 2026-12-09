# What to read to judge how far Croquis can be trusted

The principle: **a human reads the specification and checks that each translation says what its formula says; tools check the rest.** There is no need to read all the code. Read the files below in order. At each step, ask whether the translation really says what the formula says: a check of the wrong rule guarantees nothing.

About two hours for everything, 45 minutes for the ★ path.

## 1. Requirements and choices (15 min) ★

- [docs/00-requirements.md](docs/00-requirements.md): every requirement, how it is classified, and **the choices made on ambiguous points**. Validate these first.
- [docs/02-assumptions.md](docs/02-assumptions.md): what GitHub, the browser and the other providers must do for the formulas to hold. The fragile ones are marked *(assumed)* or *(recheck)*.

## 2. The specification (20 min) ★

- [docs/01-specification.md](docs/01-specification.md): formulas F1 to F22, each with its translation, what checks it, and when.

## 3. The translations, by level of guarantee

### Model-checked: never losing a drawing ★ (from PR C)
| Read | To check that… |
|---|---|
| `models/tla/SaveSync.tla`: `EditNeverLost`, `NoFalseSaved`, `NoSilentOverwrite`, `DraftUntilStored`, and the fairness assumption | the properties are F1, F2 and F16, and the fairness (A-NET-1) is acceptable |
| `src/app/sync-engine.js` | the code follows the model's actions: one queue, write with sha, conflict copy, dirty cleared only after GitHub acknowledges. **This is the gap between model and code**; tests cover it, not a proof |
| `tests/app/sync-engine.test.js` | the oracles are written **from the formulas**, and failures are injected at random |

### Property-tested: the rules shown on screen
- `src/domain/*` and `tests/domain/*` (today: [lib.js](lib.js), [lib.test.js](lib.test.js)): paths, listing, order, search (F5–F8).

### Static checks: what the code is allowed to do
- `tests/static/*` (from PR B): the dependency direction between layers, the token confinement and pinned versions (F17), complete translations (F12, from PR D).

### Proven components and their usage contract
- GitHub compare-and-swap writes and fast-forward-only branch updates (A-GH-1, A-GH-2): [github.js](github.js) → `src/adapters/github-repository.js`. Check that every write sends the sha and every commit names its base.

### Human review only
- The end-to-end scenario: [docs/e2e-checklist.md](docs/e2e-checklist.md).
- The look and feel, the wording in both languages, accessibility beyond the checklist.

## 4. Threats, limits and what was missed (15 min) ★

- [docs/03-threats.md](docs/03-threats.md): who could attack, what covers each threat, and **the known limits**: shared `github.io` origin, CDN supply chain, the tab-close window before offline drafts.
- [docs/06-report.md](docs/06-report.md): the mistakes caught so far and the check that caught each, then what is not done yet.

## Current results

| Check | Result |
|---|---|
| Example tests (`npm test`) | 13 passing |
| Model of the save protocol | not written yet (PR C) |
| Property tests | not written yet (PR B, C) |
| Static checks | not written yet (PR B) |
| End-to-end checklist | steps 1 and 3–9 replayed by hand for the redesign (PR #2); steps 2, 10, 11, 12 and 20 not yet |
| Memory budget (F18) | not measured yet |

Every line marked "not yet" is planned in [docs/05-roadmap.md](docs/05-roadmap.md).
