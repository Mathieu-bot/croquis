// Short tones for a call: someone joins (rising), someone leaves or the link drops (falling), the microphone toggles.
// Made with the browser's audio synthesis, so there is no sound file to download.

const TONES = {
  join: [[523, 0], [784, 0.11]],
  leave: [[784, 0], [440, 0.11]],
  mute: [[330, 0]],
  unmute: [[494, 0]],
};

/** @returns {(kind: keyof typeof TONES) => void} */
export function createChime(AudioContextClass = globalThis.AudioContext ?? globalThis.webkitAudioContext) {
  let context = null;
  return (kind) => {
    try {
      context ??= new AudioContextClass();
      if (context.state === "suspended") context.resume();
      for (const [frequency, delay] of TONES[kind] ?? []) {
        const start = context.currentTime + delay;
        const tone = context.createOscillator();
        const volume = context.createGain();
        tone.type = "sine";
        tone.frequency.value = frequency;
        volume.gain.setValueAtTime(0.0001, start);
        volume.gain.exponentialRampToValueAtTime(0.12, start + 0.02);
        volume.gain.exponentialRampToValueAtTime(0.0001, start + 0.16);
        tone.connect(volume).connect(context.destination);
        tone.start(start);
        tone.stop(start + 0.18);
      }
    } catch {
      // no audio output: the call itself goes on
    }
  };
}
