/* Light and dark mode. Loaded in <head> so the page never flashes the wrong theme.
   Follows the device setting until the visitor picks one with a [data-theme-toggle] button. */
(function () {
  const STORAGE_KEY = 'bakbak.theme';
  const root = document.documentElement;
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)');

  function savedTheme() {
    try {
      return localStorage.getItem(STORAGE_KEY);
    } catch (error) {
      return null; // Storage is blocked: the choice simply lasts for this page.
    }
  }

  function apply(theme) {
    root.dataset.theme = theme;
    root.dataset.bsTheme = theme; // Bootstrap pages follow the same choice.
  }

  apply(savedTheme() || (systemDark.matches ? 'dark' : 'light'));

  systemDark.addEventListener('change', (event) => {
    if (!savedTheme()) {
      apply(event.matches ? 'dark' : 'light');
    }
  });

  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY && event.newValue) {
      apply(event.newValue);
    }
  });

  document.addEventListener('click', (event) => {
    if (!event.target.closest('[data-theme-toggle]')) {
      return;
    }
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    apply(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch (error) {
      /* Storage is blocked: nothing to remember. */
    }
  });
})();
