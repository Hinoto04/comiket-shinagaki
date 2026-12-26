// Bottom sheets, and closing full-screen layers with the phone's back button.
import { h } from '../ui/dom.js';

// While a layer is open there is one extra history entry; going back removes it and closes the layer.
const layers = [];
/** Returns a function to call when the layer was closed some other way (a button, Escape). */
export function openLayer(close) {
  const layer = { close };
  layers.push(layer);
  history.pushState({ layer: layers.length }, '');
  return () => {
    const i = layers.indexOf(layer);
    if (i < 0) return; // closed by going back
    layers.splice(i, 1);
    history.back();
  };
}
addEventListener('popstate', () => {
  if ((history.state?.layer || 0) < layers.length) layers.pop().close();
});

/** Shows a sheet and returns a function that closes it. onClose runs however it was closed. */
export function openSheet(kids, onClose) {
  const el = h('dialog', { class: 'app-sheet' }, kids);
  document.body.append(el);
  document.documentElement.classList.add('pl-lock');
  const close = () => el.open && el.close();
  el.addEventListener('click', (e) => {
    const r = el.getBoundingClientRect();
    if (e.target === el && (e.clientY < r.top || e.clientX < r.left || e.clientX > r.right)) close();
  });
  el.showModal();
  const closed = openLayer(close);
  el.addEventListener('close', () => {
    el.remove();
    document.documentElement.classList.remove('pl-lock');
    closed();
    onClose?.();
  });
  return close;
}
