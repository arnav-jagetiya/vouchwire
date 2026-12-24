/* global document, window */
(() => {
  const root = document.documentElement;
  let storedTheme = null;
  try {
    storedTheme = window.localStorage.getItem('vouchwire-theme');
    window.localStorage.removeItem('vouchwire-palette');
  } catch {
    storedTheme = null;
  }
  const preference =
    storedTheme === 'light' || storedTheme === 'dark' || storedTheme === 'system'
      ? storedTheme
      : 'system';
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const resolved = preference === 'system' ? (systemDark ? 'dark' : 'light') : preference;
  const canvas = resolved === 'dark' ? '#0D0E11' : '#F5F3EE';
  root.dataset.theme = resolved;
  delete root.dataset.palette;
  root.style.colorScheme = resolved;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', canvas);
})();
