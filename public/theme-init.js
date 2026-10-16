// Тему применяем до первой отрисовки, чтобы не было вспышки.
try {
  var t = localStorage.getItem('pixelator.theme');
  if (t !== 'light' && t !== 'dark') t = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  document.documentElement.dataset.theme = t;
} catch (e) {
  document.documentElement.dataset.theme = 'dark';
}
