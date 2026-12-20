// Versioned, best-effort persistence. Unavailable storage never blocks the TV UI.
const SETTINGS_KEY = 'artgallerytb.settings.v1';
// 3: sources that stopped working are removed; the old first-run default moves to the new one.
const FILTER_SCHEMA = 3;
const LEGACY_DEFAULT_SOURCES = ['sourceAIC', 'sourceSMK'];

function settingsCheckboxes() {
  return menu.querySelectorAll('input[type="checkbox"][id]:not([data-shard])');
}

function saveSettings() {
  const checkboxes = {};
  settingsCheckboxes().forEach(input => { checkboxes[input.id] = input.checked; });
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      version: 1, filterSchema: FILTER_SCHEMA, timer, matColor: matColors[colorIndex], frameStyle: styles[styleIndex], checkboxes,
      brightness: Number(document.getElementById('brightnessSlider').value),
      language: languagePreference
    }));
  } catch (error) { console.log('Settings could not be saved:', error); }
}

function applyDefaultSources() {
  availableSources().forEach(source => {
    document.getElementById(SOURCE_INPUTS[source]).checked = DEFAULT_SOURCES.indexOf(source) >= 0;
  });
}

function restoreSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY));
    if (!saved || saved.version !== 1) return;
    if (Number.isInteger(saved.timer) && saved.timer >= 5 && saved.timer <= 86400) timer = saved.timer;
    const color = matColors.indexOf(saved.matColor);
    const style = styles.indexOf(saved.frameStyle);
    if (color >= 0) colorIndex = color;
    if (style >= 0) styleIndex = style;
    if (Number.isInteger(saved.brightness) && saved.brightness >= 20 && saved.brightness <= 100) {
      document.getElementById('brightnessSlider').value = saved.brightness;
    }
    if (saved.language === 'auto' || supportedLanguage(saved.language) === saved.language) languagePreference = saved.language;
    if (saved.checkboxes && typeof saved.checkboxes === 'object') {
      settingsCheckboxes().forEach(input => {
        if (typeof saved.checkboxes[input.id] === 'boolean') input.checked = saved.checkboxes[input.id];
      });
      if (!(saved.filterSchema >= 2)) {
        // Former combined drawings/prints and duplicate time filters keep their selections.
        if (saved.checkboxes.sourceDrawings === true) document.getElementById('sourcePrints').checked = true;
        if (saved.checkboxes.deptModern === true) document.getElementById('periodModern').checked = true;
        if (saved.checkboxes.deptContemporary === true) document.getElementById('periodContemporary').checked = true;
      }
      const savedSources = Object.keys(SOURCE_INPUTS).map(source => SOURCE_INPUTS[source]).filter(id => saved.checkboxes[id] === true);
      const untouchedLegacyDefault = !(saved.filterSchema >= 3) && savedSources.length === LEGACY_DEFAULT_SOURCES.length
        && LEGACY_DEFAULT_SOURCES.every(id => savedSources.indexOf(id) >= 0);
      // Never start with nothing to load: only disabled museums left, or the
      // unchanged old default (Chicago + SMK), switch to the robust default.
      if (untouchedLegacyDefault || (savedSources.length && !getSelectedSources().length)) applyDefaultSources();
    }
  } catch (error) { console.log('Saved settings are ignored:', error); }
}

function initSettings() {
  restoreSettings();
  settingsCheckboxes().forEach(syncCheckboxControl);
  document.getElementById('timeLabel').textContent = timer;
  applyBrightness();
  menu.addEventListener('change', () => { applyBrightness(); saveSettings(); });
  document.getElementById('brightnessSlider').addEventListener('input', () => { applyBrightness(); saveSettings(); });
}

function applyBrightness() {
  const enabled = document.getElementById('brightnessEnabled').checked;
  const slider = document.getElementById('brightnessSlider');
  slider.disabled = !enabled;
  const value = enabled ? Number(slider.value) : 100;
  document.getElementById('brightnessLabel').textContent = value + ' %';
  frame.style.filter = value === 100 ? 'none' : 'brightness(' + value / 100 + ')';
}
