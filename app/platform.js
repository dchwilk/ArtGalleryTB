// What depends on how the gallery runs: the TV app (WGT), TizenBrew or a browser,
// and the optional Vetro Shard that adds root features on the TV.
const SHARD_URL = 'http://127.0.0.1:8738/v1/';
const REMOTE_KEYS = ['ColorF0Red', 'ColorF1Green', 'ColorF2Yellow', 'ColorF3Blue', 'MediaPlayPause', 'MediaPlay', 'MediaPause',
  'MediaStop', 'MediaFastForward', 'MediaRewind', 'MediaTrackNext', 'MediaTrackPrevious', 'ChannelUp', 'ChannelDown'];
const isPackagedApp = location.protocol === 'file:' || location.protocol === 'app:';
let shard = null;           // last status of the Shard, null while there is none
let shardCommandId = -1;    // -1: the first request only asks where the list of commands stands
let shardPolling = false;
let lastReportedWork = null;
let lastReportedSettings = '';

// The TV app registers the remote keys itself; TizenBrew does it from package.json.
function initTizenApp() {
  try {
    if (window.tizen && tizen.tvinputdevice) {
      const supported = tizen.tvinputdevice.getSupportedKeys().map(key => key.name);
      const keys = REMOTE_KEYS.filter(key => supported.indexOf(key) >= 0);
      if (tizen.tvinputdevice.registerKeyBatch) tizen.tvinputdevice.registerKeyBatch(keys);
      else keys.forEach(key => tizen.tvinputdevice.registerKey(key));
    }
  } catch (error) { console.log('Remote keys:', error); }
  if (!isPackagedApp) return;
  // Without this the TV starts its screensaver over the gallery after a while.
  const script = document.createElement('script');
  script.src = '$WEBAPIS/webapis/webapis.js';
  script.onload = () => {
    try { webapis.appcommon.setScreenSaver(webapis.appcommon.AppCommonScreenSaverState.SCREEN_SAVER_OFF); } catch (error) { console.log('Screensaver:', error); }
  };
  document.head.appendChild(script);
}

function shardRequest(path, body, timeout = 4000) {
  const controller = window.AbortController ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeout) : null;
  const options = body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  if (controller) options.signal = controller.signal;
  return fetch(SHARD_URL + path, options).then(response => {
    clearTimeout(timer);
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return response.json();
  }, error => { clearTimeout(timer); throw error; });
}

function displayedWork() {
  if (!hasDisplayedArtwork || historyPos < 0) return null;
  return artworks[viewHistory[historyPos]] || null;
}

function workSummary(work) {
  return {
    title: work.title || '', artist: work.artist_display || '', date: work.date_display || '',
    museum: SOURCE_LABELS[work.source] || work.source || '', image: work.imageUrl || '',
    origin: work.place_of_origin || '', medium: work.medium_display || '', size: work.dimensions || '',
    credit: work.credit_line || ''
  };
}

// The settings that MQTT can read and change, in the names the Shard uses.
function gallerySettings() {
  return {
    brightness: Number(document.getElementById('brightnessSlider').value),
    brightnessEnabled: document.getElementById('brightnessEnabled').checked,
    interval: timer, matColor: colorIndex, frameStyle: styles[styleIndex],
    randomMatColor: document.getElementById('randomMatColor').checked,
    language: languagePreference, info: infoVisible, museums: getSelectedSources()
  };
}

function setCheckbox(id, checked) {
  const input = document.getElementById(id);
  if (!input || input.checked === !!checked) return;
  input.checked = !!checked;
  syncCheckboxControl(input);
}

// Settings sent over MQTT. Values outside what the menu allows are ignored.
function applyGallerySettings(values) {
  if (!values || typeof values !== 'object') return;
  const brightness = Math.round(Number(values.brightness) / 5) * 5;
  if (values.brightness != null && brightness >= 20 && brightness <= 100) {
    document.getElementById('brightnessSlider').value = brightness;
    if (values.brightnessEnabled == null) setCheckbox('brightnessEnabled', true);
  }
  if (typeof values.brightnessEnabled === 'boolean') setCheckbox('brightnessEnabled', values.brightnessEnabled);
  const interval = Math.round(Number(values.interval));
  if (values.interval != null && interval >= 5 && interval <= 86400 && interval !== timer) {
    timer = interval;
    startSlideshow();
  }
  const color = values.matColor;
  if (Number.isInteger(color) && color >= 0 && color < matColors.length) {
    colorIndex = color;
    setPassepartout(colorIndex);
  }
  const style = styles.indexOf(values.frameStyle);
  if (style >= 0 && style !== styleIndex) {
    styleIndex = style;
    updatePassepartoutStyle();
  }
  if (typeof values.randomMatColor === 'boolean') setCheckbox('randomMatColor', values.randomMatColor);
  if (typeof values.language === 'string' && values.language !== languagePreference
    && (values.language === 'auto' || supportedLanguage(values.language) === values.language)) setLanguagePreference(values.language);
  if (Array.isArray(values.museums)) {
    availableSources().forEach(source => setCheckbox(SOURCE_INPUTS[source], values.museums.indexOf(source) >= 0));
  }
  if (values.checkboxes && typeof values.checkboxes === 'object') {
    settingsCheckboxes().forEach(input => {
      if (typeof values.checkboxes[input.id] === 'boolean') setCheckbox(input.id, values.checkboxes[input.id]);
    });
  }
  applyBrightness();
  saveSettings();
  if (typeof values.info === 'boolean') setInfoVisible(values.info);
  // New museums or filters load at once, unless the menu is open: then closing it does.
  if (!isMenuOpen() && appliedSelectionKey !== collectionSelectionKey()) loadAllArtworks();
  sendHeartbeat();
}

// Tells the Shard that the gallery is on screen, and which picture it shows.
function sendHeartbeat() {
  if (!shard) return;
  const work = displayedWork();
  const body = { visible: document.visibilityState !== 'hidden' };
  if (work && work !== lastReportedWork) body.artwork = workSummary(work);
  const settings = JSON.stringify(gallerySettings());
  if (settings !== lastReportedSettings) body.settings = JSON.parse(settings);
  shardRequest('heartbeat', body).then(status => {
    if (body.artwork) lastReportedWork = work;
    if (body.settings) lastReportedSettings = settings;
    showShard(status);
    // Settings sent over MQTT while the gallery was not on screen.
    if (status.apply) applyGallerySettings(status.apply);
  }, () => {});
}

function runShardCommand(entry) {
  const command = entry.cmd;
  if (command === 'set') applyGallerySettings(entry.values);
  else if (command === 'next') nextArtwork();
  else if (command === 'previous') previousArtwork();
  else if (command === 'info') toggleInfo();
  else if (command === 'shuffle') reshuffleArtworks();
  else if (command === 'reload') loadAllArtworks();
}

// Commands from MQTT arrive through a long request that the Shard answers when one comes in.
function pollShardCommands() {
  if (!shard || shardPolling) return;
  shardPolling = true;
  const query = shardCommandId < 0 ? 'commands' : 'commands?after=' + shardCommandId;
  shardRequest(query, undefined, 30000).then(data => {
    shardPolling = false;
    data.commands.forEach(entry => {
      try { runShardCommand(entry); } catch (error) { console.log('Shard command failed:', error); }
    });
    shardCommandId = data.last;
    pollShardCommands();
  }, () => {
    shardPolling = false;
    setTimeout(pollShardCommands, 5000);
  });
}

function shardStatusText(status) {
  const mqtt = status.mqtt || {};
  const key = { connected: 'frame.mqttConnected', connecting: 'frame.mqttConnecting', incomplete: 'frame.mqttOff', off: 'frame.mqttOff' }[mqtt.state] || 'frame.mqttOff';
  return t(key) + (mqtt.error ? ' (' + mqtt.error + ')' : '');
}

function setShardCheckbox(id, checked) {
  const input = document.getElementById(id);
  input.checked = !!checked;
  syncCheckboxControl(input);
}

function showShard(status) {
  shard = status;
  const settings = status.settings;
  document.getElementById('frameSettings').hidden = false;
  setShardCheckbox('frameReplaceArtMode', settings.replaceArtMode);
  setShardCheckbox('framePowerOff', settings.powerOff);
  setShardCheckbox('frameMotion', settings.motion.enabled);
  setShardCheckbox('frameNight', settings.night.enabled);
  document.getElementById('frameMotionMinutes').textContent = settings.motion.minutes;
  document.getElementById('frameNightTimes').textContent = settings.night.from + '–' + settings.night.until;
  document.getElementById('frameStatus').textContent = shardStatusText(status);
}

function changeShardSettings(update) {
  shardRequest('settings', update).then(showShard, error => {
    // The checkboxes go back to what the Shard last reported.
    if (shard) showShard(shard);
    document.getElementById('frameStatus').textContent = t('frame.failed') + ' ' + error.message;
  });
}

function initShardControls() {
  document.getElementById('frameReplaceArtMode').addEventListener('change', event => changeShardSettings({ replaceArtMode: event.target.checked }));
  document.getElementById('framePowerOff').addEventListener('change', event => changeShardSettings({ powerOff: event.target.checked }));
  document.getElementById('frameMotion').addEventListener('change', event => changeShardSettings({ motion: { enabled: event.target.checked } }));
  document.getElementById('frameNight').addEventListener('change', event => changeShardSettings({ night: { enabled: event.target.checked } }));
  const minutes = step => () => {
    if (!shard) return;
    const current = shard.settings.motion.minutes;
    const next = step > 0 ? (current < 5 ? 5 : current + 5) : Math.max(1, current - 5);
    changeShardSettings({ motion: { minutes: Math.min(240, next) } });
  };
  document.getElementById('frameMotionLonger').addEventListener('click', minutes(5));
  document.getElementById('frameMotionShorter').addEventListener('click', minutes(-5));
  document.getElementById('frameScreenOff').addEventListener('click', () => {
    closeMenu();
    shardRequest('screen', { on: false }).catch(() => {});
  });
}

// Looks for the Shard now and then: it can be switched on while the gallery runs.
function findShard() {
  shardRequest('status', undefined, 2500).then(status => {
    if (!status || status.app !== 'artgallerytb') throw new Error('not the Shard');
    const found = !shard;
    showShard(status);
    if (found) { sendHeartbeat(); pollShardCommands(); }
  }, () => {
    if (!shard) return;
    shard = null;
    document.getElementById('frameSettings').hidden = true;
  });
}

function initPlatform() {
  initTizenApp();
  initShardControls();
  findShard();
  setInterval(findShard, 60000);
  setInterval(sendHeartbeat, 20000);
  // A new picture or a changed setting is reported soon after it appears.
  setInterval(() => {
    if (shard && (displayedWork() !== lastReportedWork || JSON.stringify(gallerySettings()) !== lastReportedSettings)) sendHeartbeat();
  }, 3000);
  document.addEventListener('visibilitychange', sendHeartbeat);
}
