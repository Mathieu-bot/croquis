# Skizz — attackers, threats and known limits

Each threat points to what covers it, or is declared **not covered**.

## Attackers

| Attacker | Controls | Can see | Cannot |
|---|---|---|---|
| Network attacker | the network | encrypted traffic (HTTPS everywhere) | read or change anything in transit |
| Anyone on the internet | the public app and its source | the code | reach a user's storage without their sign-in |
| Our server's operator, or whoever breaks into it | the Cloudflare account and its data | ids, sizes, times, comment policies, members' public identities, the GitHub login of signed-in commenters, which comments are replies or resolved, anonymous daily usage totals and hashed account counts (D20) | read a drawing, a comment or a key (F6) |
| Someone holding a share link | the link, including its key | what the link shares | change the owner's drawing behind their back: an edit link's changes reach the owner's storage only through the owner's app, under the conflict rule, 20 documents at most; see other drawings |
| A removed member of a shared folder | their old key and their own copy | what they had before removal | read versions made after the key rotation (D11) |
| A spammer | many requests to an open comment link | — | flood without limit: posts are rate-limited per address (120 per 10 minutes), comments capped per link (500) and per owner (4 MB); the owner deletes spam, a thread with its replies |
| Author of a drawing file the user opens | the content of one file | — | run a script in Skizz: text goes through `textContent`, and the content security policy forbids inline and foreign scripts |
| Another site in the same browser | its own origin | nothing of Skizz | read Skizz's storage, **unless** it shares the origin (limit 1) |
| A compromised CDN build | the editor bundle | everything the page sees | — : **not covered** (limit 2) |
| AI provider | its endpoint | the prompt and the texts announced before sending | anything else (R12) |

## Threats

| Kind | Threat | Coverage |
|---|---|---|
| Spoofing | a comment posted under someone else's name | a name our server checked at GitHub sign-in shows a verified mark on any share; a guest's name is the one they picked, shown without it; "signed-in only" links refuse guests (Google with M2) |
| Tampering | two devices write the same drawing | F2: conditional write, conflict copy |
| Tampering | a move built on a stale listing undoes a save | F4 |
| Tampering | the server alters shared content | F6: AES-GCM authenticates every message, so altered content fails to decrypt. A document is sealed together with its id and version, so it cannot pass for another drawing or for a newer one |
| Tampering | the server says a shared drawing is gone | F7: a deletion is itself sealed with the key. A drawing the server only hides or calls deleted stays in the user's storage |
| Tampering | a crafted drawing injects markup | `textContent` only; previews come from the editor's own export, with links disabled; content security policy |
| Repudiation | "I never deleted that" | GitHub: every change is a commit with a message. Drive: the file's activity log |
| Disclosure | a sign-in credential leaked in a URL, a log or a file | F8 |
| Disclosure | our server's data leaks | F6: only ciphertext and metadata |
| Disclosure | a share link is forwarded | anyone with the link has access, by design; the owner revokes it or its chosen expiry (30 days by default) stops it |
| Disclosure | drawing content sent to an AI provider by accident | R12: off by default, explicit action, selection only when there is one, else the drawing's texts, announced with their count |
| Denial of service | a free quota is exhausted | the feature stops with a message; personal saving never depends on our server (R14) |
| Elevation | a guest in a room writes to the owner's storage | guests hold no storage access; members with access save (D12) |

## Known limits (said plainly)

1. **Shared `github.io` origin, while that address is in use.**
   - Every Pages site of one GitHub account shares the same origin. Any other site of that account could read drawings that Skizz keeps offline in the browser.
   - Fixed by D18 on the `pages.dev` address. The `github.io` address keeps this limit until the user retires it.
2. **CDN supply chain.**
   - The editor loads from esm.sh at pinned versions. Dynamic ES module imports cannot carry integrity hashes, and esm.sh builds on demand (A-CDN-1).
   - Mitigation to evaluate: serve a fixed copy of the bundle from our own origin.
3. **Metadata.** Our server sees who connects, when, and how much, even though it cannot read the content.
4. **A link is a key.** A forwarded link gives access until revoked or until its chosen expiry (24 hours, 7 days, 30 days — 30 days by default for links made in the dialog — or never if chosen), and a removed member keeps what they had already copied.
5. **Drive replaces, then repairs.** Drive cannot refuse a stale write, so two devices saving the same drawing can replace each other's version for a moment. Skizz detects it and restores the replaced version as a conflict copy (D19). This relies on A-GD-6, which is still open.
6. **While signed in**, copies of the drawings stay in this browser so they open offline (D15): anyone who can use the browser profile can read them. Sign out on a shared computer.
7. **Sign-in passes through our server.** It stores and logs no long-lived GitHub credential (F8), but whoever controls the Cloudflare account could change the server and interfere with a live sign-in. A short-lived credential already issued to a session stays valid until it expires (at most one hour), even after signing out or uninstalling.
8. **A script running on the page while you are signed in can act with your session.** It can ask our server to act on your behalf while the session is live. The content security policy allows only the page's own scripts and esm.sh, so this is as safe as esm.sh (limit 2).
9. **First-time installation can be redirected.** While an installation started in this browser is under way (10 minutes at most), a crafted return link could sign the user into another GitHub account, and drawings saved afterwards would go there.
10. **A malicious server could add itself to a shared folder.** Members' public keys pass through our server; whoever controls it could swap one and receive the next folder key. The member list shown before a removal is the only check. Content already encrypted stays unreadable.
11. **Shared folders keep what was copied.** A removed member, or a person who had an edit link, keeps their copy.
12. **Our server can hold changes back.** It can stop sending a drawing or its latest version; the copies already stored stay. A device with no memory of a drawing (a new device, a new member) accepts the first version it receives, even an old one. It can also let two members write apart, then show one of them the other's later deletion: an edit made meanwhile leaves that folder, and stays in its history.
13. **Comments live only on our server.** They are not copied to anyone's storage. If the server's data is lost, so are they, and a deleted comment cannot be restored.
14. **What surrounds a comment is not sealed.** Its text, name and pin are encrypted and bound to the drawing and its id. The server could still hide or delete a comment, resolve or reopen a thread, move a reply under another thread of the same drawing, or name any GitHub login as the checked author.
15. **A comment that cannot be decrypted is not shown,** so the owner cannot delete it. It counts against the comment limits until the link is revoked.
16. **A live link is the whole right to the room.** Whoever has it can join, draw and read for 24 hours, and can claim any name. What they change reaches the starter's drawing and is saved; its history brings back the earlier version. Stopping the session does not revoke the link: it only empties the room of honest clients.
17. **Private notes are sealed like link comments, with the same limits (13 to 15).** The server sees that an account has notes on a drawing, their number, sizes and times, never their text. Only the owner can open them; a server breach does not reveal the text, but the server could hide or delete notes.
18. **Reactions and mentions are comments, with the same limits (13 to 15).** A reaction is a sealed reply naming the message it is about, so the server cannot tell it from text, and each one counts toward the 500 comments of a space. Whoever may comment may react, under the name they typed (or their verified login): a guest can react in another name, as they can write in one. A mention highlights a name and flags a card; nothing is sent to anyone.
19. **A live room can be view-only, and the proof is a signature, not the screen.** The host makes a signing key pair for each room. The edit link carries both halves, the view link only the public one. Every message that changes the drawing or ends the session (`scene`, `file`, `end`) is signed, and every peer drops one whose signature does not check, so a viewer, who holds the room key and can read everything, cannot change anything for the others. The relay still sees nothing of it. Limits: anyone given the edit link can sign (and can pass it on); a link without the public key is of the older, unsigned kind where everyone edits; a viewer can still show a pointer and follow a view; the viewer's own screen is read-only only because we set it so, which it can undo for itself but never send. A viewer can also replay a message it saw, re-sealed with the room key: a signed scene replayed is older than what the room holds, so the merge keeps the newer, and a replayed end only matters after the session ended.
20. **A call is peer to peer, so people in it see each other's network addresses.** That is how WebRTC finds a path, and with STUN alone there is no relay in between. Anyone holding the live link can join the call (the link is the whole right to the room, item 16) and then hears the voices and sees a shared screen; there is no way to remove one person short of ending the session. The setup messages are sealed with the room's key; the audio and video are encrypted by WebRTC itself between the two browsers. The microphone and the screen picker are the browser's own prompts, and each stops when the person leaves.
