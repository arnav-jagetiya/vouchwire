/* global document, window */
(() => {
  const root = document.documentElement;
  const stored = window.localStorage.getItem('nexora-theme');
  const preference =
    stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'system';
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const resolved = preference === 'system' ? (systemDark ? 'dark' : 'light') : preference;
  root.dataset.theme = resolved;
  root.style.colorScheme = resolved;
})();
