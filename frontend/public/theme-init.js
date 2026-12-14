/* global document, window */
(() => {
  const root = document.documentElement;
  const storedTheme = window.localStorage.getItem('vouchwire-theme');
  const storedPalette = window.localStorage.getItem('vouchwire-palette');
  const preference =
    storedTheme === 'light' || storedTheme === 'dark' || storedTheme === 'system'
      ? storedTheme
      : 'system';
  const palette = storedPalette === 'glacier' ? 'glacier' : 'abyssal';
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const resolved = preference === 'system' ? (systemDark ? 'dark' : 'light') : preference;
  const canvas = {
    abyssal: { dark: '#080a16', light: '#f6f7fc' },
    glacier: { dark: '#061019', light: '#f3f9fc' },
  }[palette][resolved];
  root.dataset.theme = resolved;
  root.dataset.palette = palette;
  root.style.colorScheme = resolved;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', canvas);
})();
