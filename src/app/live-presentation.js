// Following changes only the viewport. The laser is transient, never part of the drawing.
export function createLivePresentation({ editor, onLaser, onState, later = setTimeout, cancel = clearTimeout }) {
  let slide = null;
  let number = null;
  let following = true;
  let timer;
  const tell = () => onState({ available: slide !== null, following });
  const erase = () => {
    cancel(timer);
    onLaser(null);
  };
  const show = () => {
    if (following && slide !== null && editor.slides()[number]?.id === slide) editor.showSlide(slide, { animate: false });
  };
  const refresh = () => {
    if (number === null) return;
    const frame = editor.slides()[number];
    if (!frame || frame.id === slide) return;
    slide = frame.id;
    erase();
    show();
    tell();
  };
  return {
    follow(on) {
      following = on;
      erase();
      show();
      tell();
    },
    receive(message) {
      if (message.type === "reset") {
        slide = null;
        number = null;
        following = true;
        erase();
        tell();
      } else if (message.type === "slide") {
        number = message.n;
        erase();
        refresh();
      } else if (message.type === "refresh") {
        refresh();
      } else if (message.type === "laser" && following && slide !== null && editor.slides()[number]?.id === slide) {
        erase();
        onLaser({ id: slide, x: message.x, y: message.y });
        timer = later(erase, 1000);
      }
    },
  };
}
