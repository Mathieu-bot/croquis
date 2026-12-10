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
| Example tests (`npm test`) | 13 passing (path rules, listing, order, search) |
| Model of the save protocol (F1–F3, F5) | not written yet (M0) |
| Property tests | not written yet (M0) |
| Static checks (layers, credentials, languages) | not written yet (M0, M1) |
| End-to-end checklist | steps 1 and 3–9 replayed by hand for the redesign; steps 2, 10 and 20 not yet |
| Provider facts | checked in the official docs on 2026-12-09 (marked *verified* in docs/04-assumptions.md) |
| Open questions | O3 and O6 settled; O1, O2 (remaining part), O4, O5 and O7 settled by a prototype before their milestone |

Every "not yet" has its milestone in [docs/07-roadmap.md](docs/07-roadmap.md).
