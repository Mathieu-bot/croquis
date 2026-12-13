// The AI assistant: a diagram or slides from a sentence; visual sheets or a summary from the drawing's own words.
// Two ways in: the user's own key (kept in memory unless they ask to keep it on this device), or any web chat
// through copy and paste, with no key at all.
import { $, runBusy } from "./dom.js";
import { describeError } from "./shell.js";
import { enhanceSelect } from "./select.js";
import { t } from "./i18n.js";
import { secretIn } from "../domain/secrets.js";

export const AI_STORE = "skizz-ai"; // { provider, model, key? }: the key is stored only when asked

const TASKS = ["diagram", "slides", "board", "summary"];
const FROM_DRAWING = ["board", "summary"]; // what is typed only says how
// Whole keys, so the dictionaries can be checked against the code.
const NAMES = { diagram: "ai.task.diagram", slides: "ai.task.slides", board: "ai.task.board", summary: "ai.task.summary" };
const GOES = { diagram: "ai.go.diagram", slides: "ai.go.slides", board: "ai.go.board", summary: "ai.go.summary" };

/**
 * @param {object} deps
 * @param {{ id: string, name: string, model: string }[]} deps.providers
 * @param {(request: { task: string, provider: string, key: string, model: string, prompt: string, review: boolean, onUnreviewed: () => void }) => Promise<unknown>} deps.ask
 * @param {(task: string, prompt: string) => string} deps.webPrompt   the request as one message to paste into a chat
 * @param {(task: string, text: string) => unknown} deps.readAnswer   what a chat answered, read; throws when there is nothing
 * @param {{ insertMermaid: (d: string) => Promise<void>, insertSlides: (o: object[]) => Promise<void>, insertNote: (text: string) => void, notify: (message: string) => void, readNotes: () => { text: string, count: number, selected: boolean } }} deps.editor
 */
export function createAiDialog({ providers, ask, webPrompt, readAnswer, editor }) {
  let memoryKey = ""; // lives until the page closes
  let web = false;
  const saved = () => {
    try {
      return JSON.parse(localStorage.getItem(AI_STORE)) ?? {};
    } catch {
      return {};
    }
  };

  $("aiTask").replaceChildren(...TASKS.map((task) => Object.assign(document.createElement("option"), { value: task, textContent: t(NAMES[task]) })));
  enhanceSelect($("aiTask"));
  $("aiProvider").replaceChildren(...providers.map((p) => Object.assign(document.createElement("option"), { value: p.id, textContent: p.name })));
  enhanceSelect($("aiProvider"));
  const defaultModel = () => providers.find((p) => p.id === $("aiProvider").value)?.model ?? "";
  $("aiProvider").addEventListener("change", () => ($("aiModel").value = defaultModel()));

  const task = () => $("aiTask").value;
  let notes = { text: "", count: 0, selected: false };
  const reads = () => FROM_DRAWING.includes(task()) || (notes.count > 0 && $("aiNotes").checked);
  /** What the model is given: the sentence, or the drawing's own words with the sentence as a wish about them. */
  const subject = () => {
    const typed = $("aiPrompt").value.trim();
    if (!reads()) return typed;
    // The "Notes:" mark is what makes the model keep to them: there with or without a request.
    return notes.text ? `${typed ? `Request: ${typed}\n\n` : ""}Notes:\n${notes.text}` : "";
  };
  // Says in so many words what the model will read, before anything is sent.
  function showScope() {
    const forced = FROM_DRAWING.includes(task());
    // A selection with no text in it is said too: it is why nothing of the drawing will be read.
    $("aiNotesRow").hidden = !notes.count && !notes.selected && !forced;
    $("aiNotes").disabled = forced || !notes.count;
    if (forced || !notes.count) $("aiNotes").checked = Boolean(notes.count);
    if (!notes.count) $("aiNotesLabel").textContent = notes.selected ? t("ai.notesNoneSelected") : t("ai.notesNone");
    else $("aiNotesLabel").textContent = notes.selected ? t("ai.notesSelected", { count: notes.count }) : t("ai.notesAll", { count: notes.count });
    $("aiPrompt").placeholder = reads() ? t("ai.wishHint") : t("ai.promptHint");
  }

  function layout() {
    $("aiModeKey").setAttribute("aria-pressed", String(!web));
    $("aiModeWeb").setAttribute("aria-pressed", String(web));
    $("aiKeyBlock").hidden = web;
    $("aiWebBlock").hidden = !web;
    $("aiForget").hidden = web;
    showScope();
    $("aiGo").textContent = t(web ? "ai.useAnswer" : GOES[task()]);
    $("aiError").textContent = "";
  }
  $("aiTask").addEventListener("change", () => {
    $("aiNotes").checked = true;
    layout();
  });
  $("aiNotes").addEventListener("change", showScope);
  $("aiModeKey").addEventListener("click", () => ((web = false), layout()));
  $("aiModeWeb").addEventListener("click", () => ((web = true), layout()));

  function keep({ provider, model, key, review }) {
    memoryKey = key;
    localStorage.setItem(AI_STORE, JSON.stringify({ provider, model, review, ...($("aiRemember").checked && { key }) }));
  }

  $("aiForget").addEventListener("click", () => {
    memoryKey = "";
    localStorage.removeItem(AI_STORE);
    $("aiKey").value = "";
    $("aiRemember").checked = false;
  });

  // A text holding what looks like a secret leaves only on the second click for that same text.
  let accepted = null;
  function held(text) {
    const found = secretIn(text);
    if (!found || accepted === text) return false;
    accepted = text;
    $("aiError").textContent = t("ai.secret", { found });
    return true;
  }

  $("aiCopyPrompt").addEventListener("click", async (event) => {
    if (event?.detail > 1) return; // a double click is not a second thought
    $("aiError").textContent = "";
    try {
      if (lacksNotes()) throw Object.assign(new Error("no notes"), { key: "error.ai.noNotes" });
      if (!subject()) throw Object.assign(new Error("no prompt"), { key: "error.ai.noPrompt" });
      if (held(subject())) return;
      await navigator.clipboard.writeText(webPrompt(task(), subject()));
      $("aiCopyPrompt").textContent = t("ai.copied");
      setTimeout(() => ($("aiCopyPrompt").textContent = t("ai.copy")), 2000);
    } catch (err) {
      $("aiError").textContent = describeError(err);
    }
  });

  async function apply(kind, result) {
    if (kind === "diagram") await editor.insertMermaid(result);
    else if (kind === "slides" || kind === "board") await editor.insertSlides(result);
    else editor.insertNote(result);
  }

  // Sheets and a summary are made of the drawing's words: without any, nothing is sent.
  const lacksNotes = () => FROM_DRAWING.includes(task()) && !notes.text;
  // Where the result comes from, in so many words.
  const origin = () => {
    if (!reads()) return t("ai.doneKnowledge");
    return notes.selected ? t("ai.doneSelected", { count: notes.count }) : t("ai.doneAll", { count: notes.count });
  };

  $("aiGo").addEventListener("click", (event) => event?.detail > 1 || runBusy($("aiGo"), t("ai.working"), async () => {
    $("aiError").textContent = "";
    if (lacksNotes()) return void ($("aiError").textContent = t("error.ai.noNotes"));
    if (!web && held(subject())) return;
    let unreviewed = false;
    // As asked at the click: the form may be changed, or reopened, while the model answers.
    const kind = task();
    const from = origin();
    const checked = !web && $("aiReview").checked;
    try {
      if (web) {
        await apply(kind, readAnswer(kind, $("aiAnswer").value));
        $("aiAnswer").value = "";
      } else {
        const request = { task: kind, provider: $("aiProvider").value, key: $("aiKey").value || memoryKey, model: $("aiModel").value, prompt: subject(), review: $("aiReview").checked, onUnreviewed: () => (unreviewed = true) };
        await apply(kind, await ask(request));
        keep(request);
      }
      editor.notify(checked && !unreviewed ? `${from} ${t("ai.checked")}` : from);
      $("aiPrompt").value = "";
      // Drawn all the same: the dialog stays to say the check did not happen.
      if (unreviewed) $("aiError").textContent = t("ai.unreviewed");
      else $("aiDialog").close();
    } catch (err) {
      console.error(err);
      $("aiError").textContent = describeError(err);
    }
  }));

  return {
    open() {
      const { provider, model, key, review = true } = saved();
      $("aiReview").checked = review;
      memoryKey ||= key ?? "";
      $("aiProvider").value = providers.some((p) => p.id === provider) ? provider : providers[0].id;
      $("aiProvider").dispatchEvent(new Event("change")); // the list shows the choice
      $("aiModel").value = model || defaultModel();
      $("aiKey").value = ""; // never shown again: a key in use is "kept", not displayed
      $("aiKey").placeholder = memoryKey ? t("ai.keyKept") : t("ai.keyHint");
      $("aiRemember").checked = Boolean(key);
      web = !memoryKey; // without a key, the chat way is the one that works
      notes = editor.readNotes();
      accepted = null;
      $("aiNotes").checked = true;
      $("aiCopyPrompt").textContent = t("ai.copy");
      layout();
      $("aiDialog").showModal();
      $("aiPrompt").focus();
    },
  };
}
