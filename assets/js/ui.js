// ─── Settings popup (cog) ─────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', () => {
  const cogIconContainer = document.getElementById('cog-icon');
  const cogIcon = cogIconContainer.querySelector('i');
  const settingsPopup = document.getElementById('settings-popup');

  const togglePopup = () => {
    const isVisible = settingsPopup.style.display === 'block';
    settingsPopup.style.display = isVisible ? 'none' : 'block';
    cogIcon.classList.toggle('rotate', !isVisible);
  };

  cogIconContainer.addEventListener('click', togglePopup);
  cogIcon.addEventListener('click', (e) => {
    e.stopPropagation();
    togglePopup();
  });

  window.addEventListener('click', (e) => {
    if (
      e.target !== settingsPopup &&
      e.target !== cogIconContainer &&
      !settingsPopup.contains(e.target)
    ) {
      settingsPopup.style.display = 'none';
      cogIcon.classList.remove('rotate');
    }
  });

});
