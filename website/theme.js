// Sets the system's appearance before first paint.
// A file rather than an inline script, so the Content Security Policy can refuse every inline script.
document.documentElement.dataset.theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
