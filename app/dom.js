// Loaded after the markup and before all feature scripts.
let img = document.getElementById('art');
const infoBox = document.getElementById('infoBox');
const menu = document.getElementById('menuOverlay');
const passepartout = document.getElementById('passepartout');
const loadingInfo = document.getElementById('loadingInfo');
const frame = document.getElementById('frame');

// The TVs of 2021 (Tizen 6, Chromium 76) know neither ?. nor ??. These two helpers stand in for
// them; tests/v060.spec.js checks that no newer syntax comes back.
function valueOr(value, fallback) {
  return value === null || value === undefined ? fallback : value;
}

// dig(data, 'results.bindings.0.count.value'): the nested value, or undefined when a step is missing.
function dig(value, path) {
  return path.split('.').reduce((current, key) => (current === null || current === undefined ? undefined : current[key]), value);
}
