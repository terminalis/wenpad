// Sets the saved appearance before first paint, from the theme the desktop app gives the page before it loads.
// A file rather than an inline script, so the Content Security Policy can refuse every inline script.
{
  const theme = window.wenpadTheme;
  document.documentElement.dataset.theme =
    theme === 'light' || theme === 'dark' ? theme : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
