// Presenting a drawing: its frames, one after the other, shown full screen.

/**
 * @param {{ slides: () => { id: string }[], showSlide: (id: string, options?: { animate: boolean }) => void, setPresenting: (on: boolean) => void }} editor
 */
export function createPresentation({ editor }) {
  let slides = [];
  let at = -1; // -1: not presenting

  const show = (index, animate) => {
    at = Math.max(0, Math.min(slides.length - 1, index));
    editor.showSlide(slides[at].id, { animate });
  };

  return {
    get active() {
      return at >= 0;
    },

    /** The slide being shown, or undefined. */
    current: () => slides[at],

    /** Where the presentation is: slide `number` of `count`. */
    position: () => ({ number: at + 1, count: slides.length }),

    /** Starts at slide `from` (0 is the first); false when the drawing has no frame. */
    start(from = 0) {
      slides = editor.slides();
      if (!slides.length) return false;
      editor.setPresenting(true);
      show(from, false);
      return true;
    },

    next: () => at >= 0 && show(at + 1, true),
    previous: () => at >= 0 && show(at - 1, true),
    first: () => at >= 0 && show(0, true),
    last: () => at >= 0 && show(slides.length - 1, true),

    stop() {
      if (at < 0) return;
      at = -1;
      editor.setPresenting(false);
    },
  };
}
