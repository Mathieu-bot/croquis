// Quick open (Ctrl/Cmd+P on the home screen): type a few letters, pick a drawing or an action with the arrows and Enter.
import { $ } from "./dom.js";
import { matchesSearch } from "../domain/listing.js";
import { t } from "./i18n.js";
import { navigateToDrawing } from "./address.js";

const MAX = 8;

/**
 * @param {object} deps
 * @param {() => { path: string, name: string, folder: string }[]} deps.drawings
 * @param {{ label: () => string, run: () => void }[]} deps.actions
 */
export function createQuickOpen({ drawings, actions, search }) {
  let results = [];
  let current = 0;
  let searching = 0;
  const drawingChoices = (found) => found.slice(0, MAX).map((d) => ({ label: d.name, hint: d.folder, run: () => navigateToDrawing(d.path) }));

  function choices(query) {
    const q = query.trim();
    const found = drawingChoices(drawings().filter((d) => matchesSearch(d, q)));
    const doing = q ? [] : actions().map((a) => ({ label: a.label(), hint: "", run: a.run }));
    return [...found, ...doing];
  }

  function render() {
    const asked = ++searching;
    const query = $("quickInput").value;
    results = choices(query);
    paint();
    if (search && query.trim()) search(drawings(), query).then((found) => {
      if (asked !== searching) return;
      results = drawingChoices(found);
      paint();
    }, () => {}); // Name results remain available if content search fails.
  }

  function paint() {
    current = Math.min(current, Math.max(results.length - 1, 0));
    const items = results.map((choice, i) => {
      const item = document.createElement("li");
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", String(i === current));
      item.append(Object.assign(document.createElement("span"), { textContent: choice.label }), Object.assign(document.createElement("small"), { textContent: choice.hint }));
      item.addEventListener("pointerdown", (e) => {
        e.preventDefault(); // the input keeps its focus until the choice runs
        pick(i);
      });
      return item;
    });
    if (!items.length) items.push(Object.assign(document.createElement("li"), { className: "none", textContent: t("quick.none") }));
    $("quickList").replaceChildren(...items);
  }

  function pick(i) {
    const choice = results[i];
    if (!choice) return;
    $("quickOpen").close();
    choice.run();
  }

  $("quickInput").addEventListener("input", () => {
    current = 0;
    render();
  });
  $("quickInput").addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      current = (current + (e.key === "ArrowDown" ? 1 : results.length - 1)) % Math.max(results.length, 1);
      paint();
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(current);
    }
  });

  return {
    open() {
      $("quickInput").value = "";
      current = 0;
      render();
      $("quickOpen").showModal();
      $("quickInput").focus();
    },
  };
}
