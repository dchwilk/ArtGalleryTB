// Bootstrap runs last, after DOM references and every feature are available.
const APP_VERSION = '0.5.2';
initCheckboxControls();
initSettings();
applyLanguage();
detectTizenLanguage();
document.getElementById('appVersion').textContent = 'ArtGalleryTB ' + APP_VERSION;
setPassepartout(colorIndex);
updatePassepartoutStyle();
initNavigation();
initTouchNavigation();
loadAllArtworks();
setInterval(loadingWatchdog, 1000);
// Returning from TV standby or a background tab: check the state right away.
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') loadingWatchdog(); });
