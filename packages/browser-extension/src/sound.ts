/**
 * KOS for Chrome's chimes, played in a page no one sees (sound.html, Chrome's
 * offscreen document): the worker has no sound of its own. Struck here rather
 * than kept as files: a bell for an ask, a tick for a session that starts
 * without one, a lower note as one ends. The first is named in the page's
 * address, the rest are told to it while Chrome keeps it open.
 */

/** Each chime's notes: pitch in Hz, when it is struck and how long it rings, in seconds. */
const CHIMES: Record<string, readonly { hz: number; at: number; rings: number }[]> = {
  ask: [
    { hz: 1318.5, at: 0, rings: 0.7 },
    { hz: 1975.5, at: 0.09, rings: 0.8 },
  ],
  start: [{ hz: 1760, at: 0, rings: 0.18 }],
  end: [{ hz: 587.3, at: 0, rings: 0.22 }],
};
/** How loud a note is struck, of 1. */
const LOUD = 0.12;

const context = new AudioContext();

function play(chime: string): void {
  const now = context.currentTime + 0.02;
  for (const { hz, at, rings } of CHIMES[chime] ?? []) {
    const note = new OscillatorNode(context, { frequency: hz });
    const gain = new GainNode(context, { gain: 0 });
    gain.gain.setValueAtTime(0, now + at);
    gain.gain.linearRampToValueAtTime(LOUD, now + at + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + at + rings);
    note.connect(gain).connect(context.destination);
    note.start(now + at);
    note.stop(now + at + rings);
  }
}

chrome.runtime.onMessage.addListener((message: Record<string, unknown>, sender) => {
  if (sender.id === chrome.runtime.id && !sender.tab && message["type"] === "chime") play(String(message["chime"]));
  return false;
});
play(location.search.slice(1));
