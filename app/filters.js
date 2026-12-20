// One vocabulary for every source. Keep missing metadata unknown rather than guessing.
const SOURCE_LABELS = {
  aic: 'Art Institute of Chicago', met: 'Metropolitan Museum',
  cleveland: 'Cleveland Museum of Art', rijks: 'Rijksmuseum',
  smk: 'SMK – Statens Museum for Kunst', getty: 'J. Paul Getty Museum',
  karlsruhe: 'Staatliche Kunsthalle Karlsruhe', museumdigital: 'museum-digital', nga: 'National Gallery of Art, Washington',
  mia: 'Minneapolis Institute of Art', princeton: 'Princeton University Art Museum'
  // Museums via Wikimedia Commons are added by museums/commons.js.
};
const TYPE_INPUTS = {
  sourcePaintings: 'painting', sourcePhotographs: 'photograph', sourceSculpture: 'sculpture',
  sourceDrawings: 'drawing', sourcePrints: 'print', sourceDecorative: 'decorative'
};
const DEPARTMENT_INPUTS = {
  deptEuropean: 'european', deptAmerican: 'american', deptAsian: 'asian',
  deptAfrican: 'african', deptOceanian: 'oceanian'
};
const PERIOD_INPUTS = {
  periodAncient: [-Infinity, 499], periodMedieval: [500, 1399],
  periodRenaissance: [1400, 1599], periodBaroque: [1600, 1749],
  periodModern: [1750, 1949], periodContemporary: [1950, Infinity]
};

function categoryKeys(text, patterns) {
  return Object.keys(patterns).filter(key => patterns[key].test(text.toLowerCase()));
}

function normalizeArtwork(raw) {
  const work = Object.assign({}, raw);
  work.source = raw.source || 'unknown';
  work.id = raw.id != null ? raw.id : raw.objectID || raw.object_number || raw.imageUrl;
  work.title = raw.title || '';
  work.imageUrl = artworkImageUrl(raw);
  work.imageWidth = Number(raw.imageWidth || raw.image_width || (raw.thumbnail || {}).width) || null;
  work.imageHeight = Number(raw.imageHeight || raw.image_height || (raw.thumbnail || {}).height) || null;
  const year = valueOr(raw.date_start, valueOr(raw.objectBeginDate, (raw.dating || {}).yearEarly));
  work.date_start = year !== null && year !== undefined && year !== '' && Number.isFinite(Number(year)) ? Number(year) : null;
  const end = valueOr(raw.date_end, valueOr(raw.objectEndDate, (raw.dating || {}).yearLate));
  work.date_end = end !== null && end !== undefined && end !== '' && Number.isFinite(Number(end)) ? Number(end) : work.date_start;
  work.is_public_domain = raw.is_public_domain === true || raw.isPublicDomain === true || raw.public_domain === true;
  const type = [raw.classification_title, raw.objectName, ...(raw.objectTypes || [])].filter(Boolean).join(' ');
  // Museum names and collection titles are not evidence of a work's origin.
  const region = [raw.place_of_origin, raw.country, raw.nationality,
    ...[raw.department_title, raw.department].filter(value => /^(arts? of |painting and sculpture of |american |european |asian |african |japanese |chinese |oceanic )/i.test(value || ''))].filter(Boolean).join(' ');
  work.categories = {
    types: categoryKeys(type, {
      painting: /paint|maleri|gemälde|schilderij|peinture|dipinto/,
      photograph: /photograph|fotograf|photography/,
      sculpture: /sculpt|skulpt|plastik|beeldhouw/,
      drawing: /draw|zeichnung|tekening|tegning|dessin|disegno/,
      print: /print|stich|radierung|schnitt|grafik|graphic|prent|woodcut|træsnit|etching|engraving|estampe|gravure/,
      decorative: /decorative|furniture|ceramic|vessel|textile|kunsthandwerk|porcelain|møbel|lamp|coin|drachm|jewel|bowl/
    }),
    regions: categoryKeys(region, {
      european: /europ|deutsch|frankreich|italien|niederl|netherlands|dutch|danish|denmark|dansk|italian|italiensk|french|france|fransk|german|british|english|spanish|belgian|norwegian|swedish|austria|österreich|sweden|schweden|norway|finnish|finland|swiss|schweiz|belgium|spain|england|scotland|portugal|polish|poland|greece|greek/,
      american: /america|united states/,
      asian: /asia|chinese|japanese|korean|himalaya|china|japan|india|indian|persia|iran|thai|vietnam/,
      african: /africa|egypt|ägypt|nigeria|ethiopia|congo|kongo|ghana|morocc|marokk/,
      oceanian: /oceania|oceanic|australia|new zealand|maori|māori|polynesia|melanesia/
    })
  };
  return work;
}

const SOURCE_INPUTS = { aic: 'sourceAIC', met: 'sourceMET', cleveland: 'sourceCleveland', rijks: 'sourceRijks', smk: 'sourceSMK', getty: 'sourceGetty', karlsruhe: 'sourceKarlsruhe', museumdigital: 'sourceMuseumDigital', nga: 'sourceNGA',
  mia: 'sourceMia', princeton: 'sourcePrinceton' };
// Robust first-launch selection: bundled NGA catalogue plus the fast Rijksmuseum service.
const DEFAULT_SOURCES = ['nga', 'rijks'];

// Disabled sources have no checkbox in the menu and are never requested.
function availableSources() {
  return Object.keys(SOURCE_INPUTS).filter(source => document.getElementById(SOURCE_INPUTS[source]));
}

function getSelectedSources() {
  return availableSources().filter(source => document.getElementById(SOURCE_INPUTS[source]).checked);
}

// Nothing ticked means no restriction: every museum is loaded.
function getLoadSources() {
  const selected = getSelectedSources();
  return selected.length ? selected : availableSources();
}

function selectedKeys(inputs) {
  return Object.keys(inputs).filter(id => document.getElementById(id).checked).map(id => inputs[id]);
}

function getSelectedFilters() {
  return {
    types: selectedKeys(TYPE_INPUTS), departments: selectedKeys(DEPARTMENT_INPUTS),
    periods: selectedKeys(PERIOD_INPUTS).map(range => ({ start: range[0], end: range[1] })),
    properties: selectedKeys({ onlyPublicDomain: 'publicDomain', onlyHighRes: 'highRes', onlyWithImages: 'withImages' }),
    landscape: document.getElementById('onlyLandscape').checked,
    screenRatio: document.getElementById('nearScreenRatio').checked,
    includeUnknown: document.getElementById('includeUnknownMetadata').checked
  };
}

function collectionSelectionKey() {
  return JSON.stringify({ sources: getSelectedSources(), filters: getSelectedFilters() });
}

function matchesDepartment(raw, department) {
  const work = raw.categories ? raw : normalizeArtwork(raw);
  if (department === 'modern' || department === 'contemporary') {
    // Date-based categories work across museums with different department names.
    if (work.date_start !== null) return department === 'modern'
      ? work.date_start >= 1750 && work.date_start < 1950 : work.date_start >= 1950;
    return new RegExp(department, 'i').test(raw.department_title || raw.department || '');
  }
  return work.categories.regions.indexOf(department) >= 0;
}

function matchesFilters(raw, filters) {
  const work = raw.categories ? raw : normalizeArtwork(raw);
  if (filters.types.length && !(filters.includeUnknown && !work.categories.types.length) && !filters.types.some(type => work.categories.types.indexOf(type) >= 0)) return false;
  if (filters.departments.length && !(filters.includeUnknown && !work.categories.regions.length) && !filters.departments.some(department => matchesDepartment(work, department))) return false;
  if (filters.periods.length && !(filters.includeUnknown && work.date_start === null) && (work.date_start === null || !filters.periods.some(period => work.date_start <= period.end && valueOr(work.date_end, work.date_start) >= period.start))) return false;
  if (filters.properties.indexOf('publicDomain') >= 0 && !work.is_public_domain) return false;
  if (filters.properties.indexOf('withImages') >= 0 && !work.imageUrl) return false;
  const pixels = Math.max(work.imageWidth || 0, work.imageHeight || 0);
  if (filters.properties.indexOf('highRes') >= 0 && pixels && pixels < 1600) return false;
  // Unknown orientation is checked against the actual downloaded image before display.
  if (filters.landscape && work.imageWidth && work.imageHeight && work.imageWidth <= work.imageHeight) return false;
  if (filters.screenRatio && work.imageWidth && work.imageHeight && !matchesScreenRatio(work.imageWidth, work.imageHeight)) return false;
  return true;
}

function matchesScreenRatio(width, height) {
  const ratio = width / height;
  return ratio >= 1.5 && ratio <= 2.05;
}

function emptySelectionMessage() {
  if (!allArtworks.length) return sourceFailures.length ? t('empty.noneLoaded') : t('empty.noneFound');
  if (!activeFilters) return t('empty.noneFound');
  const hints = ['types', 'departments', 'periods'].filter(key => activeFilters[key].length).map(key => {
    const relaxed = Object.assign({}, activeFilters, { [key]: [] });
    const count = allArtworks.filter(work => matchesFilters(work, relaxed)).length;
    return count ? t('empty.expand', { label: t('group.' + key), count }) : '';
  }).filter(Boolean);
  if (activeFilters.landscape || activeFilters.screenRatio || activeFilters.properties.includes('highRes')) hints.push(t('empty.format'));
  return t('empty.prefix') + ' ' + (hints.join(' ') || t('empty.fallback'));
}

function filterArtworks(filters = getSelectedFilters()) {
  activeFilters = filters;
  const previousWorks = artworks;
  artworks = allArtworks.map(normalizeArtwork).filter(work => matchesFilters(work, filters));
  if (typeof remapViewHistory === 'function') remapViewHistory(previousWorks);
  resetImageLoading();
  createRandomizedOrder();
  document.getElementById('artworkCount').textContent = artworks.length;
}
