// One owner for remote/keyboard events. Menu focus belongs to menu.js.
const KEY_CODES = {
  13: 'ok', 27: 'menu', 32: 'color', 37: 'left', 38: 'up', 39: 'right', 40: 'down',
  65: 'shorter', 66: 'shorter', 68: 'longer', 71: 'color', 77: 'menu',
  78: 'shuffle', 82: 'menu', 89: 'longer',
  403: 'menu', 404: 'color', 405: 'longer', 406: 'shorter',
  415: 'color', 427: 'longer', 428: 'shorter', 10009: 'menu', 10252: 'color'
};
const KEY_NAMES = {
  Enter: 'ok', Escape: 'menu', BrowserBack: 'menu', Back: 'menu', GoBack: 'menu',
  ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down',
  ColorF0Red: 'menu', ColorF1Green: 'color', ColorF2Yellow: 'longer', ColorF3Blue: 'shorter',
  MediaPlay: 'color', MediaPlayPause: 'color', ChannelUp: 'longer', ChannelDown: 'shorter',
  MediaFastForward: 'shorter', MediaRewind: 'longer',
  ' ': 'color', a: 'shorter', b: 'shorter', d: 'longer', g: 'color', m: 'menu',
  n: 'shuffle', r: 'menu', y: 'longer'
};
let navigationInitialized = false;
let infoHoldStart = null;

function remoteAction(event) {
  const key = event.key || '';
  return KEY_CODES[event.keyCode || event.which] || KEY_NAMES[key] || KEY_NAMES[key.toLowerCase()];
}

function setInfoVisible(visible) {
  infoVisible = visible;
  if (visible) {
    // Before the first artwork, the panel explains what is happening.
    if (hasDisplayedArtwork && currentInfoWork) renderArtworkInfo(currentInfoWork);
    else renderStatusInfo();
  }
  infoBox.style.display = visible ? 'block' : 'none';
}

function toggleInfo() {
  setInfoVisible(!infoVisible);
}

function handleAllNavigation(event) {
  const action = remoteAction(event);
  if (!action) return; // Leave unrelated keys, including volume, to the platform.
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.repeat && ['left', 'right', 'up', 'down', 'longer', 'shorter'].indexOf(action) === -1) return;
  if (isMenuOpen()) {
    infoHoldStart = null;
    handleMenuNavigation(action);
    return;
  }
  switch (action) {
    case 'right': nextArtwork(); break;
    case 'left': previousArtwork(); break;
    case 'up':
      if (infoHoldStart === null) infoHoldStart = Date.now();
      break;
    case 'down':
      setInfoVisible(false);
      infoHoldStart = null;
      break;
    case 'color':
      changeMatColor();
      break;
    case 'longer': changeSlideTime(15); break;
    case 'shorter': changeSlideTime(-15); break;
    case 'menu': infoHoldStart = null; toggleMenu(); break;
    case 'ok':
      changeFrameStyle();
      break;
    case 'shuffle': reshuffleArtworks(); break;
  }
}

function handleNavigationRelease(event) {
  if (remoteAction(event) === 'ok') {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  if (remoteAction(event) !== 'up' || infoHoldStart === null) return;
  event.preventDefault();
  event.stopPropagation();
  const held = Date.now() - infoHoldStart;
  infoHoldStart = null;
  if (isMenuOpen()) return;
  if (held <= 3000) {
    toggleInfo();
  } else {
    toggleGalleryFullscreen();
  }
}

function initNavigation() {
  if (navigationInitialized) return;
  navigationInitialized = true;
  initMenuNavigation();
  document.addEventListener('keydown', handleAllNavigation, true);
  document.addEventListener('keypress', event => {
    if (remoteAction(event) !== 'ok') return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  document.addEventListener('keyup', handleNavigationRelease, true);
  window.addEventListener('blur', () => { infoHoldStart = null; });
  document.addEventListener('visibilitychange', () => { infoHoldStart = null; });
}
