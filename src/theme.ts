export function initThemeToggle(): void {
  const btn = document.getElementById('themeToggleBtn') as HTMLButtonElement | null;
  if (!btn) return;

  if (localStorage.getItem('gridstudio-theme') === 'light') {
    document.body.classList.add('light-mode');
    btn.textContent = '☾';
  }

  btn.addEventListener('click', () => {
    const isLight = document.body.classList.toggle('light-mode');
    btn.textContent = isLight ? '☾' : '☀';
    localStorage.setItem('gridstudio-theme', isLight ? 'light' : 'dark');
  });
}
