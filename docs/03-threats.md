# Croquis — attackers, threats and known limits

Each threat points to the formula that covers it, or is declared **not covered**.

## Attackers

| Attacker | Controls | Sees | Cannot |
|---|---|---|---|
| Network attacker | the network | encrypted traffic (HTTPS everywhere) | read or change drawings or the token in transit |
| Anyone on the internet | the public app and its source | the code (public), nothing of the user's data | read the private drawings repository without the token |
| Author of a drawing file the user opens | the content of one `.excalidraw` file | — | run script in Croquis: names and text go through `textContent`; the CSP forbids inline and foreign scripts (F17) |
| Another site in the same browser | its own origin | nothing of Croquis (same-origin policy) | read `localStorage` of Croquis — **unless** it is on the same `github.io` origin (limit 1) |
| Compromised CDN build | the editor bundle served by esm.sh | everything the page sees, including the token | — : **not covered** (limit 2) |
| Someone with the unlocked computer | the browser profile | the token in `localStorage`, the drawings | — : out of scope; sign out on shared computers |
| Collaboration relay operator | the relay | room ids, sizes and timing of messages | read or change drawing content (F19) |
| AI provider | its endpoint | what the user explicitly sent | see anything not selected and sent (F21) |

## STRIDE

| Category | Threat | Coverage |
|---|---|---|
| Spoofing | another device writes the same drawing at the same time | F2: compare-and-swap, conflict copy |
| Tampering | a move or delete built on a stale listing undoes a save | F4: commit on the listed base, non-fast-forward rejected (A-GH-2) |
| Tampering | a crafted drawing file injects markup | names via `textContent`; previews come from the editor's own SVG export, with links disabled (`pointer-events: none`); CSP |
| Repudiation | "I never deleted that" | every operation is a commit with a message (`save`, `move`, `delete`, `conflict copy of`) |
| Information disclosure | token leaked in a URL, a log or the repository | F17 (static test) |
| Information disclosure | token used against other repositories | A-GH-4: fine-grained token limited to one repository |
| Information disclosure | relay reads collaboration content | F19: end-to-end AES-GCM, key only in the URL fragment |
| Information disclosure | drawing content sent to an AI provider by accident | F21: no endpoint by default, explicit action, selection only |
| Denial of service | GitHub quota exhausted | shown as an error; edits stay dirty or in drafts (F1) |
| Denial of service | relay asleep or down | collaboration unavailable; solo editing and saving unaffected |
| Elevation of privilege | a guest in a collaboration room writes to the owner's repository | only the owner's tab holds the token and writes (F19) |

## Known limits (said plainly)

1. **Shared `github.io` origin.** Every GitHub Pages project site of one account is served from the same origin. Any other site published from the same account can read the token in `localStorage`.
   - Mitigations: publish Croquis from a dedicated account or organization; or use a custom domain; or keep the token in `sessionStorage` (sign in again on each visit). Not fixed yet.
2. **CDN supply chain.** The editor and React load from esm.sh with pinned versions. Dynamic ES module imports cannot carry Subresource Integrity hashes, and esm.sh builds on demand (A-CDN-1). A compromised build would see the token.
   - Mitigation to evaluate: vendor a fixed bundle into the repository and serve it from Pages.
3. **Closing the tab right after an edit.** Until offline drafts exist (PR H), a tab closed within the 2-second autosave delay may lose that last edit (A-BROWSER-1). The browser's "leave page?" prompt warns, but does not guarantee.
4. **Clearing site data while offline** loses unsent drafts (A-BROWSER-2). Croquis will warn while drafts exist.
5. **Metadata in collaboration.** The relay sees who is in a room (IP addresses), how much they send and when, even though it cannot read the content.
6. **The repository is the source of truth.** Anyone with write access to it can change drawings. Croquis detects concurrent changes (F2), not malicious ones.
