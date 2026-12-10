---------------------------- MODULE SaveSync ----------------------------
(* The save protocol of src/app/sync-engine.js, for one open drawing.       *)
(* The device edits, saves through one queue, retries after failures, and  *)
(* writes a conflict copy when the stored version moved. Another device    *)
(* writes the same file at any time. The storage is exact: a write names   *)
(* the version it expects, and is refused if that version is not current.  *)
(* Three constants switch known bugs on, to show the properties catch them *)
(* (docs/03-data-safety.md, F1-F3; checked by scripts/model.mjs).          *)
EXTENDS Integers, FiniteSets

CONSTANTS
  MaxEdits,       \* edits the user makes
  MaxExternal,    \* writes by the other device
  MaxFailures,    \* lost requests or lost replies (the network comes back after them)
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
  fails       \* failures so far

vars == <<edit, dirty, status, target, known, file, stored, overwrote, inflight, ext, fails>>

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
  /\ UNCHANGED <<target, known, file, stored, overwrote, inflight, ext, fails>>

\* The autosave timer (or a flush) sends the current scene.
StartSave ==
  /\ dirty
  /\ Queue => inflight = {}
  /\ Cardinality(inflight) < 2
  /\ inflight' = inflight \cup {[t |-> target, c |-> edit, exp |-> IF CheckVersion THEN known ELSE -1, kind |-> "save"]}
  /\ dirty' = IF ClearAfterAck THEN dirty ELSE FALSE
  /\ status' = "saving"
  /\ UNCHANGED <<edit, target, known, file, stored, overwrote, ext, fails>>

\* A conflict copy gets a fresh name, so it is always a new file.
WriteCopy(r) == file' = [file EXCEPT !.copy = [v |-> 1, c |-> r.c]]

\* The storage applies a save. This device never reads the other device's versions (negative
\* contents), so replacing one means overwriting a version it had not seen.
WriteSave(r) ==
  /\ file' = [file EXCEPT ![r.t] = [v |-> @.v + 1, c |-> r.c]]
  /\ overwrote' = (overwrote \/ file[r.t].c < 0)

\* exp = -1 means "no version sent": the storage takes the write whatever its current version.
Accepted(r) == r.kind = "copy" \/ r.exp = -1 \/ file[r.t].v = r.exp

\* A request reaches the storage and its reply comes back.
Deliver(r) ==
  /\ r \in inflight
  /\ IF ~Accepted(r)
       THEN \* stale version: the same operation writes the scene to a conflict copy
            /\ inflight' = (inflight \ {r}) \cup {[t |-> "copy", c |-> r.c, exp |-> 0, kind |-> "copy"]}
            /\ UNCHANGED <<edit, dirty, status, target, known, file, stored, overwrote, ext, fails>>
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
            /\ UNCHANGED <<edit, ext, fails>>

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
  /\ UNCHANGED <<edit, target, known, ext>>

\* The other device writes the drawing, with no regard for this one.
External ==
  /\ ext < MaxExternal
  /\ ext' = ext + 1
  /\ file' = [file EXCEPT !.main = [v |-> @.v + 1, c |-> -(ext + 1)]]
  /\ UNCHANGED <<edit, dirty, status, target, known, stored, overwrote, inflight, fails>>

Next ==
  \/ Edit
  \/ StartSave
  \/ \E r \in inflight : Deliver(r) \/ Fail(r)
  \/ External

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
