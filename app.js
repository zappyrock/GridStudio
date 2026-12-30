const themeToggleBtn = document.getElementById('themeToggleBtn');
const chips = document.querySelectorAll('.filter-chip');

if (localStorage.getItem('gridstudio-theme') === 'light') {
  document.body.classList.add('light-mode');
  themeToggleBtn.textContent = '☾';
}

themeToggleBtn.addEventListener('click', () => {
  const isLight = document.body.classList.toggle('light-mode');
  themeToggleBtn.textContent = isLight ? '☾' : '☀';
  localStorage.setItem('gridstudio-theme', isLight ? 'light' : 'dark');
});

chips.forEach((chip) => {
  chip.addEventListener('click', () => {
    chips.forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
  });
});
