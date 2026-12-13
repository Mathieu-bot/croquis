// A viewport-only laser and the spectator's choice to follow or browse freely.
import { $ } from "./dom.js";
import { t } from "./i18n.js";

export function createLivePresentationControls({ editor, current, sendLaser, onFollow }) {
  let active = false;
  let following = true;
  let timer;
  const setLaser = (point) => {
    const box = point && editor.slideBox(point.id);
    $("liveLaser").hidden = !box;
    if (box) Object.assign($("liveLaser").style, { left: `${box.x + point.x * box.width}px`, top: `${box.y + point.y * box.height}px` });
  };
  const stop = () => {
    active = false;
    clearTimeout(timer);
    setLaser(null);
    $("presentLaser").setAttribute("aria-pressed", "false");
  };
  const toggle = () => {
    if (!current()) return;
    active = !active;
    $("presentLaser").setAttribute("aria-pressed", String(active));
    if (!active) stop();
  };
  $("presentLaser").addEventListener("click", toggle);
  document.addEventListener("keydown", (e) => {
    if (e.key?.toLowerCase() !== "l" || e.repeat || e.ctrlKey || e.metaKey || e.altKey || ["INPUT", "TEXTAREA", "SELECT"].includes(e.target?.tagName) || e.target?.isContentEditable) return;
    if (!current()) return;
    e.preventDefault();
    e.stopPropagation();
    toggle();
  }, true);
  window.addEventListener("blur", stop);
  window.addEventListener("resize", () => setLaser(null));
  $("presenter").addEventListener("pointermove", (e) => {
    const slide = active && current();
    const box = slide && editor.slideBox(slide.id);
    if (!box || box.width <= 0 || box.height <= 0) return;
    const x = (e.clientX - box.x) / box.width;
    const y = (e.clientY - box.y) / box.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return setLaser(null);
    setLaser({ id: slide.id, x, y });
    clearTimeout(timer);
    timer = setTimeout(() => setLaser(null), 1000);
    sendLaser(x, y);
  });
  $("liveFollow").addEventListener("click", () => onFollow(!following));
  $("liveFollow").textContent = t("slides.follow");
  return {
    get active() { return active; },
    stop,
    setLaser,
    setState(state) {
      following = state.following;
      $("liveFollow").hidden = !state.available;
      $("liveFollow").setAttribute("aria-pressed", String(following));
    },
  };
}
