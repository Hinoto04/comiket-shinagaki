// Put around the extension's page readers (content/*.js) when they run in a page inside the Android app.
// `chrome` exists only in here, so the page itself does not get to see it.
(() => {
  if (window.__shinagaki) return;
  const listeners = [];
  const post = (m) => shinagakiPage.postMessage(JSON.stringify(m));
  const chrome = {
    runtime: {
      onMessage: { addListener: (fn) => listeners.push(fn) },
      sendMessage: async (message) => post({ said: message })
    }
  };
  Object.defineProperty(window, '__shinagaki', {
    value: {
      deliver(id, message) {
        let answered = false;
        const reply = (value) => {
          if (!answered) post({ id, value: value ?? null });
          answered = true;
        };
        if (!listeners.map((fn) => fn(message, {}, reply)).includes(true)) reply(null);
      }
    }
  });
/* READER */
})();
