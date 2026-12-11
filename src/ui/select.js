// A drop-down in the app's own look in place of the browser's: the real <select> stays, hidden, as the
// value everyone else reads and listens to; this draws the button and the list over it.
const GAP = 4;
const MAX_HEIGHT = 280;

/** Fills `box` with a drop-down of `{ value, label }` choices; used where React owns the page around it. */
export function mountSelect(box, { label, choices, value, onChange }) {
  const select = document.createElement("select");
  select.setAttribute("aria-label", label);
  select.append(...choices.map((c) => new Option(c.label, c.value)));
  select.value = value;
  select.addEventListener("change", () => onChange(select.value));
  box.replaceChildren(select);
  enhanceSelect(select);
}

/**
 * @param {HTMLSelectElement} select
 * @param {object} [options]
 * @param {HTMLElement} [options.trigger]   a button already in the page that opens the list; it shows the choice itself
 * @param {(value: string) => string} [options.describe]   a line under each choice's name in the list
 */
export function enhanceSelect(select, { trigger, describe } = {}) {
  const button = trigger ?? Object.assign(document.createElement("button"), { type: "button", className: "dropdown" });
  const label = document.createElement("span");
  const list = document.createElement("div");
  list.className = "dropdown-list";
  list.popover = "auto";
  list.setAttribute("role", "listbox");
  button.popoverTargetElement = list;
  button.setAttribute("aria-haspopup", "listbox");
  if (!trigger) button.append(label);
  select.hidden = true;
  select.before(button);
  // Inside the dialog or menu that holds the select: a modal dialog makes the rest of the page unreachable.
  (select.closest("[popover], dialog") ?? select.parentElement).append(list);

  const sync = () => {
    if (!trigger) label.textContent = select.selectedOptions[0]?.textContent.trim() ?? "";
    button.setAttribute("aria-label", select.getAttribute("aria-label") ?? "");
    if (!button.getAttribute("aria-label")) button.removeAttribute("aria-label");
  };
  // The page fills the options and sets the value from code, so the button follows both.
  new MutationObserver(sync).observe(select, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-label"] });
  const value = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
  Object.defineProperty(select, "value", { configurable: true, get: () => value.get.call(select), set(v) { value.set.call(select, v); sync(); } });
  sync();

  const items = () => [...list.querySelectorAll("button")];
  function choose(next) {
    select.value = next;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    list.hidePopover();
    button.focus();
  }

  list.addEventListener("beforetoggle", (e) => {
    if (e.newState !== "open") return;
    list.replaceChildren(...[...select.options].map((option) => {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "dropdown-item";
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", option.value === select.value);
      const name = document.createElement("span");
      name.textContent = option.textContent;
      item.append(name);
      if (describe) {
        const help = document.createElement("small");
        help.textContent = describe(option.value);
        item.append(help);
      }
      item.addEventListener("click", () => choose(option.value));
      return item;
    }));
    const box = button.getBoundingClientRect();
    const below = innerHeight - box.bottom - GAP * 2;
    const up = below < 160 && box.top > below; // not enough room under it
    list.style.cssText = `left: ${box.left}px; min-width: ${box.width}px; max-height: ${Math.min(MAX_HEIGHT, up ? box.top - GAP * 2 : below)}px; `
      + (up ? `bottom: ${innerHeight - box.top + GAP}px; top: auto;` : `top: ${box.bottom + GAP}px; bottom: auto;`);
  });
  list.addEventListener("toggle", (e) => e.newState === "open" && (items().find((i) => i.getAttribute("aria-selected") === "true") ?? items()[0])?.focus());

  const move = (from, step) => items()[Math.max(0, Math.min(items().length - 1, from + step))]?.focus();
  list.addEventListener("keydown", (e) => {
    const at = items().indexOf(document.activeElement);
    const to = { ArrowDown: () => move(at, 1), ArrowUp: () => move(at, -1), Home: () => move(0, 0), End: () => move(items().length, 0) }[e.key];
    if (!to) return;
    e.preventDefault();
    to();
  });
  button.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    list.showPopover();
  });
}
