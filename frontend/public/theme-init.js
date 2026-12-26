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
    storedTheme === 'abyssal-aurora' ||
    storedTheme === 'glacier' ||
    storedTheme === 'solar-ember' ||
    storedTheme === 'system'
      ? storedTheme
      : storedTheme === 'dark'
        ? 'abyssal-aurora'
        : storedTheme === 'light'
          ? 'glacier'
          : 'solar-ember';
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const resolved =
    preference === 'system' ? (systemDark ? 'abyssal-aurora' : 'glacier') : preference;
  const canvas =
    resolved === 'glacier' ? '#F4F7FA' : resolved === 'solar-ember' ? '#110D0B' : '#070B12';
  root.dataset.theme = resolved;
  delete root.dataset.palette;
  root.style.colorScheme = resolved === 'glacier' ? 'light' : 'dark';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', canvas);
})();
