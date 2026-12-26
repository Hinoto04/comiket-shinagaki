// Requests to the Android app around this page (MainActivity.java), and its events.
const port = globalThis.shinagakiShell;
const waiting = new Map();
const listeners = new Set();
let last = 0;

port.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.event) {
    for (const fn of [...listeners]) fn(m);
    return;
  }
  const w = waiting.get(m.id);
  waiting.delete(m.id);
  if ('error' in m) w?.fail(new Error(m.error));
  else w?.done(m.value);
};

export const ask = (cmd, args) =>
  new Promise((done, fail) => {
    waiting.set(++last, { done, fail });
    port.postMessage(JSON.stringify({ ...args, id: last, cmd }));
  });

/** fn(event): { event: 'tab' | 'action' | 'closed' | 'said', id, url, status, message? }. Returns a function that stops it. */
export function onEvent(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
