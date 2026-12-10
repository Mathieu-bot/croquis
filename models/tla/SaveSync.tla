---------------------------- MODULE SaveSync ----------------------------
(* The save protocol of src/app/sync-engine.js, for one open drawing.       *)
(* The device edits, saves through one queue, retries after failures, and  *)
(* writes a conflict copy when the stored version moved. Another device    *)
(* writes the same file at any time. The storage is exact: a write names   *)
(* the version it expects, and is refused if that version is not current.  *)
(* The tab may close: what only memory held is lost, and the next tab      *)
(* saves the draft kept on the device (src/app/recover-drafts.js).          *)
(* Constants switch known bugs on, to show the properties catch them        *)
(* (docs/03-data-safety.md, F1-F3 and F5; checked by scripts/model.mjs).   *)
EXTENDS Integers, FiniteSets

CONSTANTS
  MaxEdits,       \* edits the user makes
  MaxExternal,    \* writes by the other device
  MaxFailures,    \* lost requests or lost replies (the network comes back after them)
  MaxCloses,      \* times the tab closes and is opened again
  Drafts,         \* TRUE: unstored edits are kept on the device
  Queue,          \* TRUE: one storage operation at a time
  CheckVersion,   \* TRUE: a write sends the version it expects
  ClearAfterAck   \* TRUE (bug): "unsaved" is cleared when the write returns, not when it starts

VARIABLES
  edit,       \* latest edit; edit n's scene contains every edit before it. 0 = the drawing as opened
  dirty,      \* an edit is not in any write sent so far
  status,     \* what the screen says
  target,     \* the file the open drawing lives in
  known,      \* the version of `target` this device last saw
  file,       \* the storage: file[p] = [v |-> version, c |-> content]; v = 0 means no file
  stored,     \* every scene this device ever got into storage
  overwrote,  \* a write of this device replaced a version it had not seen
  inflight,   \* requests sent and not answered yet
  ext,        \* writes made by the other device
  fails,      \* failures so far
  closes,     \* times the tab closed so far
  read,       \* the version of the main file loaded when the tab was last opened again, 0: none
  draft       \* the draft on the device: [t |-> path, c |-> content, base |-> version], c = -1: none

vars == <<edit, dirty, status, target, known, file, stored, overwrote, inflight, ext, fails, closes, read, draft>>

None == [t |-> "main", c |-> -1, base |-> 0]

Paths == {"main", "copy"}   \* "copy" stands for the newest conflict copy (each has a fresh name)

Init ==
  /\ edit = 0
  /\ dirty = FALSE
  /\ status = "saved"
  /\ target = "main"
  /\ known = 1
  /\ file = [main |-> [v |-> 1, c |-> 0], copy |-> [v |-> 0, c |-> 0]]
  /\ stored = {0}
  /\ overwrote = FALSE
  /\ inflight = {}
  /\ ext = 0
  /\ fails = 0
  /\ closes = 0
  /\ read = 0
  /\ draft = None

TypeOK ==
  /\ edit \in 0..MaxEdits
  /\ dirty \in BOOLEAN
  /\ status \in {"saved", "dirty", "saving", "error"}
  /\ target \in Paths
  /\ inflight \subseteq [t : Paths, c : Int, exp : Int, kind : {"save", "copy"}]

\* The user draws.
Edit ==
  /\ edit < MaxEdits
  /\ edit' = edit + 1
  /\ dirty' = TRUE
  /\ status' = "dirty"
  /\ draft' = IF Drafts THEN [t |-> target, c |-> edit', base |-> known] ELSE None
  /\ UNCHANGED <<target, known, file, stored, overwrote, inflight, ext, fails, closes, read>>

\* The autosave timer (or a flush) sends the current scene.
StartSave ==
  /\ dirty
  /\ Queue => inflight = {}
  /\ Cardinality(inflight) < 2
  /\ inflight' = inflight \cup {[t |-> target, c |-> edit, exp |-> IF CheckVersion THEN known ELSE -1, kind |-> "save"]}
  /\ dirty' = IF ClearAfterAck THEN dirty ELSE FALSE
  /\ status' = "saving"
  /\ UNCHANGED <<edit, target, known, file, stored, overwrote, ext, fails, closes, read, draft>>

\* A conflict copy gets a fresh name, so it is always a new file.
WriteCopy(r) == file' = [file EXCEPT !.copy = [v |-> 1, c |-> r.c]]

\* The storage applies a save. This device never reads the other device's versions (negative
\* contents), so replacing one means overwriting a version it had not seen.
WriteSave(r) ==
  /\ file' = [file EXCEPT ![r.t] = [v |-> @.v + 1, c |-> r.c]]
  /\ overwrote' = (overwrote \/ (file[r.t].c < 0 /\ file[r.t].v # read))

\* exp = -1 means "no version sent": the storage takes the write whatever its current version.
Accepted(r) == r.kind = "copy" \/ r.exp = -1 \/ file[r.t].v = r.exp

\* A request reaches the storage and its reply comes back.
Deliver(r) ==
  /\ r \in inflight
  /\ IF ~Accepted(r)
       THEN \* stale version: the same operation writes the scene to a conflict copy
            /\ inflight' = (inflight \ {r}) \cup {[t |-> "copy", c |-> r.c, exp |-> 0, kind |-> "copy"]}
            /\ UNCHANGED <<edit, dirty, status, target, known, file, stored, overwrote, ext, fails, closes, read, draft>>
       ELSE /\ inflight' = inflight \ {r}
            /\ stored' = stored \cup {r.c}
            /\ dirty' = IF ClearAfterAck THEN FALSE ELSE dirty
            /\ IF r.kind = "copy"
                 THEN /\ WriteCopy(r)
                      /\ target' = "copy"
                      /\ known' = 1
                      /\ status' = "error"   \* "Modifié ailleurs : ta version est dans la copie « conflit »."
                      /\ UNCHANGED overwrote
                 ELSE /\ WriteSave(r)
                      /\ known' = IF r.t = target THEN file[r.t].v + 1 ELSE known
                      /\ status' = IF dirty' THEN "dirty" ELSE "saved"
                      /\ UNCHANGED target
            /\ draft' = IF draft.c = -1 \/ draft.c <= r.c THEN None
                        ELSE [t |-> target', c |-> draft.c, base |-> known']
            /\ UNCHANGED <<edit, ext, fails, closes, read>>

\* The request is lost, or the storage applied it and the reply is lost.
\* Either way the device sees a failure, marks the drawing unsaved and retries later.
Fail(r) ==
  /\ fails < MaxFailures
  /\ r \in inflight
  /\ fails' = fails + 1
  /\ inflight' = inflight \ {r}
  /\ dirty' = TRUE
  /\ status' = "error"
  /\ \/ UNCHANGED <<file, stored, overwrote>>
     \/ /\ Accepted(r)
        /\ stored' = stored \cup {r.c}
        /\ IF r.kind = "copy" THEN WriteCopy(r) /\ UNCHANGED overwrote ELSE WriteSave(r)
  /\ UNCHANGED <<edit, target, known, ext, closes, read, draft>>

\* The other device writes the drawing, with no regard for this one.
External ==
  /\ ext < MaxExternal
  /\ ext' = ext + 1
  /\ file' = [file EXCEPT !.main = [v |-> @.v + 1, c |-> -(ext + 1)]]
  /\ UNCHANGED <<edit, dirty, status, target, known, stored, overwrote, inflight, fails, closes, read, draft>>

\* The tab closes, losing memory and requests on their way (Fail covers one that was applied
\* first), and is opened again. A draft the storage already holds is dropped; any other is saved
\* by the same rules as an edit, from the version it was based on.
Close ==
  /\ closes < MaxCloses
  /\ closes' = closes + 1
  /\ inflight' = {}
  /\ LET pending == draft.c # -1 /\ file[draft.t].c # draft.c IN
       /\ dirty' = pending
       /\ status' = IF pending THEN "dirty" ELSE "saved"
       /\ target' = IF draft.c = -1 THEN target ELSE draft.t
       /\ known' = IF pending THEN draft.base ELSE file[target'].v
       /\ draft' = IF pending THEN draft ELSE None
       /\ read' = IF pending \/ target' # "main" THEN read ELSE file.main.v
  /\ UNCHANGED <<edit, file, stored, overwrote, ext, fails>>

Next ==
  \/ Edit
  \/ StartSave
  \/ \E r \in inflight : Deliver(r) \/ Fail(r)
  \/ External
  \/ Close

\* Fairness (A-NET-1): autosave timers fire, and requests that are not lost get answered;
\* failures are bounded by MaxFailures, so the network comes back. A refused session stops the
\* retries until the user signs in again: that wait is outside this model.
Spec == Init /\ [][Next]_vars /\ WF_vars(StartSave) /\ WF_vars(\E r \in inflight : Deliver(r))

-----------------------------------------------------------------------------
\* F1 safety: the screen never says "saved" while the latest edit is not in storage.
NoFalseSaved == status = "saved" => edit \in stored

\* F2: a write of this device never replaces a version it had not seen.
NoSilentOverwrite == ~overwrote

\* F3: storage operations never overlap.
AtMostOneInFlight == Cardinality(inflight) <= 1

\* F1 liveness: every edit ends up in storage, itself or inside a later scene.
EditNeverLost == \A e \in 1..MaxEdits : (edit = e) ~> (\E f \in e..MaxEdits : f \in stored)
=============================================================================
