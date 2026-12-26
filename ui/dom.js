// Small helpers shared by the panels around the planner.

export function h(tag, props, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k.startsWith('on') || typeof v === 'boolean') node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...kids.flat().filter((c) => c !== null && c !== undefined));
  return node;
}

/** A result line under the panel, and a guard that runs one job at a time and shows its errors there. */
export function panelTools() {
  let busy = false;
  const result = h('div', { class: 'pl-team-result', 'aria-live': 'polite' });
  const say = (lines, bad = false) => {
    result.classList.toggle('bad', bad);
    result.replaceChildren(...[lines].flat().filter(Boolean).map((l) => h('p', null, l)));
  };
  /** fn gets a function that changes the button's text while it works. */
  async function work(button, label, fn) {
    if (busy) return;
    busy = true;
    const text = button.textContent;
    button.disabled = true;
    button.textContent = label;
    try {
      await fn((t) => {
        button.textContent = t;
      });
    } catch (err) {
      say(err.message, true);
    } finally {
      busy = false;
      button.disabled = false;
      button.textContent = text;
    }
  }
  return { result, say, work };
}
