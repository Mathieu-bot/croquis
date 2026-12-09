# Croquis — roadmap

One line = one pull request, done in this order. Each one:
- runs `npm run verify`, which grows with the roadmap;
- has the checklist in [e2e-checklist.md](e2e-checklist.md) replayed in a real browser;
- updates [06-report.md](06-report.md);
- is reviewed against the six questions of [04-architecture.md](04-architecture.md).

A pull request that discovers a wrong requirement or formula fixes the spec **first**.

| PR | Content | Requirements | Formulas | Verify |
|---|---|---|---|---|
| A | This specification | all | all written | the spec cross-check (every R has a class and a formula or a review entry; every F has a check and a PR; every assumption is used) |
| B | Behavior-preserving refactor into `src/{domain,app,ports,adapters,ui}`, fake repository, dependency test, token and pinned-version static test, refusal to move or delete on a truncated listing | R2–R10, R16, R19, R20 | F3 (static), F4, F5, F6, F7, F8, F9, F10, F11, F17, F18 (first measurement) | `npm test` (domain properties, app tests on the fake repository, static tests); full checklist |
| C | `models/tla/SaveSync.tla` + `.cfg`; variants that **must** fail (`NoQueue`, `NoSha`, `ClearDirtyBeforeAck`); property tests of the sync engine with injected failures | R3, R4, R5, R15 (model part) | F1, F2, F3, F16 (model) | `npm run model`: no error on the correct model, a counterexample on each variant; `npm test` |
| D | French and English interface | R11 | F12 | static i18n test; checklist step 13 in both languages |
| E | Saved library | R12 | F13 | round-trip property, conflict test; checklist step 14 |
| F | Version history, restore, recently deleted | R13, R18 | F14 | history property tests; checklist step 15 |
| G | Presentation mode | R14 | F15 | order property tests; checklist step 16 |
| H | Offline: Service Worker cache, IndexedDB drafts, replay on reconnect, persistent storage request | R4, R15 | F1 (tab-close gap closed), F16 | model already covers it (C); property tests; checklist step 12 |
| I | Live collaboration: encrypted rooms, relay on a free host | R21 | F19 | recheck A-HOST-1; encryption property test; relay review; checklist step 17 |
| J | Voice calls | R22 | F20 | recheck A-RTC-2; checklist step 18 |
| K | AI help, opt-in | R23 | F21 | recheck A-AI-1; static + property tests; checklist step 19 |

Not planned:
- **Account system:** the GitHub token is the account.
- **Server-side storage:** it would break R1 and R2.
- **Automatic merge of conflicting edits:** see the choices table in [00-requirements.md](00-requirements.md).
