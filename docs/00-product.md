# Skizz — the product

## In one sentence

Skizz is a **free alternative to the paid tier of Excalidraw** (Excalidraw+): the same hand-drawn editor, plus the workspace features people pay for. Your drawings stay **in your own storage** (Google Drive or GitHub), so nothing is lost when a browser is cleared or a computer is wiped.

## Who it is for

Built first for one person who kept losing sketches on the free editor and would not pay for the paid one. Open to anyone who wants the same thing: sign-in must take one click, with nothing to set up by hand.

## Devices

| Device | Expected use |
|---|---|
| Computer | everything |
| Tablet with stylus | drawing (pen and touch), presenting |
| Phone | browsing, viewing, small edits, controlling a presentation |

## Feature parity with the paid tier

The paid tier's feature list is taken from its public pricing, roadmap and changelog pages (rechecked before each milestone).

| Feature | Free editor | Paid tier | Skizz | How Skizz does it for free |
|---|---|---|---|---|
| The drawing editor | yes | yes | yes | the open-source editor component, embedded unchanged |
| Drawings kept in the cloud, on every device | no (browser storage) | yes | **yes** | your Google Drive or your GitHub repository |
| Unlimited drawings, folders (nested) | no | yes | **yes** | folders in your storage |
| Home with previews, search | no | yes | **yes** | done |
| Autosave | browser only | yes | **yes** | done (GitHub); Drive with milestone M2 |
| Version history, restore | no | yes | **yes** | git history, or Drive revisions (limited, see [01-decisions.md](01-decisions.md) D7) |
| Archive / recover deleted | no | yes | **yes** | "recently deleted" from the history |
| Library synced across devices | no | yes | **yes** | a library file in your storage |
| Share link, read-only or editable | partly (live room) | yes | **yes** | end-to-end encrypted copy on our free server |
| Comments | no | yes | **yes** | encrypted, per-share policy (anyone or signed-in only) |
| Shared folders (team space) | no | yes | **yes** | encrypted space on our free server, mirrored to each member's storage |
| Live collaboration | yes | yes | **yes** | encrypted rooms on our free server |
| Voice and screen sharing | no | yes | **yes** | peer-to-peer (WebRTC); not on networks that block direct connections (D12) |
| Presentation from frames | no | yes | **yes** | frames as slides; phone as remote |
| PDF export | no | yes | **yes** | slides or whole drawing |
| PPTX export | no | yes | later | not planned in the first version |
| AI (text to diagram, etc.) | limited | more | **yes** | with your own key (a provider's free tier) |
| Offline editing | yes (local only) | — | **yes** | local drafts, synced on reconnect |
| French and English interface | yes | yes | **yes** | follows the browser |

## Not in scope

- Hosting anyone's drawings on our side in readable form. Our server only ever holds encrypted data.
- Paid plans, ads, analytics, tracking.
- A native mobile app (the web app works on phones and tablets).
- Automatic merging of two conflicting versions of a drawing: both are kept. The exception is a drawing people edit together through an edit link (D20).
