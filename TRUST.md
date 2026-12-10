# What to read to judge how far Croquis can be trusted

The principle: **a human checks the choices and the formulas; tools check that the code follows them.** There is no need to read all the code. Read in this order. About an hour in total, 30 minutes for the ★ path.

1. ★ [docs/00-product.md](docs/00-product.md): what Croquis is, and what it is not.
2. ★ [docs/01-decisions.md](docs/01-decisions.md): every judgment call with its alternatives, and the open questions. Challenge these first: a well-checked wrong decision is still wrong.
3. [docs/02-requirements.md](docs/02-requirements.md): each journey's acceptance criteria and how it is checked.
4. ★ [docs/03-data-safety.md](docs/03-data-safety.md): the formulas for never losing or exposing a drawing. For each one, ask whether its translation really says what it says.
5. [docs/04-assumptions.md](docs/04-assumptions.md): what GitHub, Drive, Cloudflare and the browser must do. The fragile ones are marked *(assumed)* or *(recheck)*.
6. ★ [docs/05-threats.md](docs/05-threats.md): who could attack, and the known limits, said plainly.
7. [docs/06-architecture.md](docs/06-architecture.md) and [docs/e2e-checklist.md](docs/e2e-checklist.md): where each rule lives, and the scenario replayed before each merge.

## Current results

| Check | Result |
|---|---|
| Tests (`npm test`) | 50 passing: examples, property tests of the pure rules, of the save engine (F1–F3) and of moves and deletes (F4) on an in-memory fake storage, and the storage contract against the fake and the GitHub adapter's requests. Planted bugs (no queue, unsaved cleared after the write, no version check, stale base) each make one fail |
| Model of the save protocol (`npm run model`) | F1–F3 hold on 7,800 states; each of the 3 bug variants is caught. F5 (tab closed before saving) comes with drafts in M3 |
| Static checks | layer dependency rule, exact and shared esm.sh versions, CSP hosts (M0); credentials and languages come in M1 |
| End-to-end checklist | M0: steps 0, 2–7, 9 and 10 (two-tab conflict) passed in Chrome on 2026-12-10; step 1 needs the owner (signing in again with a token); step 8 not replayed (CSS unchanged since the last pass) |
| Home memory with 200 drawings (step 20) | JS heap 14 MB used, 33 MB allocated, with all 200 previews drawn (`tests/browser/budget.html`, fake storage). Full page memory in the task manager: to read by hand, budget 150 MB |
| Provider facts | checked in the official docs on 2026-12-09 (marked *verified* in docs/04-assumptions.md) |
| Open questions | O3 and O6 settled; O1, O2 (remaining part), O4, O5 and O7 settled by a prototype before their milestone |

Every "not yet" has its milestone in [docs/07-roadmap.md](docs/07-roadmap.md).
