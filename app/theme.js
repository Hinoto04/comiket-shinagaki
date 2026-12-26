// Runs before the page is drawn, so a light screen never flashes dark first.
(() => {
  const system = matchMedia('(prefers-color-scheme: light)');
  const apply = () => {
    const choice = localStorage.getItem('shinagaki-theme') || 'auto';
    const light = choice === 'light' || (choice === 'auto' && system.matches);
    document.documentElement.dataset.theme = light ? 'light' : 'dark';
    document.querySelector('meta[name="theme-color"]').content = light ? '#f1f5f9' : '#0b1120';
  };
  system.addEventListener('change', apply);
  globalThis.applyTheme = apply;
  apply();
})();
