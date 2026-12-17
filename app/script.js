// Collection state, progressive ingestion and slideshow scheduling.
let artworks = [];
let allArtworks = [];
let currentIndex = 0;
let timer = 30;
let infoVisible = false;
let interval;
let nextSlideAt = 0;
let randomizedOrder = [];
let isLoadingArtworks = false;
let collectionLoading = false;
let collectionRequestId = 0;
let collectionAbort;
let activeFilters = null;
let sourceFailures = [];
let appliedSelectionKey = null;
// Per museum: { state: 'loading' | 'done' | 'failed', count, error }
let sourceStatus = {};
// All loaded images failed while more works may still arrive.
let waitingForArtworks = false;
let currentInfoWork = null;

const COLLECTION_LOADERS = {
  aic: () => loadAICData, met: () => loadMETData, rijks: () => loadRijksData,
  getty: () => loadGettyData, museumdigital: () => loadMuseumDigitalData, nga: () => loadNGAData,
  mia: () => loadMiaData, princeton: () => loadPrincetonData
  // Disabled in 0.5.1 (see index.html):
  // cleveland: () => loadClevelandData, smk: () => loadSMKData, karlsruhe: () => loadKarlsruheData
};

// One loader per museum in the Wikimedia Commons list.
COMMONS_COLLECTIONS.forEach(collection => {
  const loader = commonsLoader(collection);
  COLLECTION_LOADERS[collection.source] = () => loader;
});

// Works that were actually on screen, oldest first. The random order is
// reshuffled whenever a museum delivers more works, so "back" must not rely on it.
const HISTORY_LIMIT = 100;
let viewHistory = [];
let historyPos = -1;      // entry currently on screen
let historyTarget = null; // entry being loaded by back/forward, otherwise null

function rememberView(index) {
  historyTarget = null;
  if (viewHistory[historyPos] === index) return;
  viewHistory = viewHistory.slice(0, historyPos + 1);
  viewHistory.push(index);
  if (viewHistory.length > HISTORY_LIMIT) viewHistory = viewHistory.slice(-HISTORY_LIMIT);
  historyPos = viewHistory.length - 1;
}

function resetViewHistory() {
  viewHistory = [];
  historyPos = -1;
  historyTarget = null;
}

// Keeps the history after the works were filtered again (indexes change).
function remapViewHistory(previousWorks) {
  const keyOf = work => work && work.source + ':' + work.id;
  const positions = new Map(artworks.map((work, index) => [keyOf(work), index]));
  const shown = viewHistory[historyPos];
  viewHistory = viewHistory.map(index => positions.get(keyOf(previousWorks[index]))).filter(index => index !== undefined);
  historyPos = viewHistory.lastIndexOf(positions.get(keyOf(previousWorks[shown])));
  if (historyPos < 0) historyPos = viewHistory.length - 1;
  historyTarget = null;
}

function showHistoryEntry(position, step) {
  const index = viewHistory[position];
  const work = artworks[index];
  historyTarget = position;
  loadArtworkImage(work, index, step, () => {
    historyPos = position;
    historyTarget = null;
    renderArtworkInfo(work);
  }, () => stepHistory(position, step));
}

// Moves through the history; returns false when there is no entry that way.
function stepHistory(from, step) {
  let position = from + step;
  while (position >= 0 && position < viewHistory.length
    && (failedImages.has(viewHistory[position]) || !artworks[viewHistory[position]])) position += step;
  if (position < 0 || position >= viewHistory.length) {
    historyTarget = null;
    if (step > 0) { advanceRandomOrder(); return true; }
    // Nothing older: stay on the picture that is on screen.
    if (pendingJob) cancelImageLoad();
    if (hasDisplayedArtwork) { hideLoading(); startSlideshow(); }
    return false;
  }
  showHistoryEntry(position, step);
  return true;
}

function advanceRandomOrder() {
  if (currentIndex + 1 >= randomizedOrder.length) createRandomizedOrder();
  else currentIndex++;
  showArtwork(1);
}

function nextArtwork() {
  if (!randomizedOrder.length || isLoadingArtworks) return;
  // After going back, first return through the pictures already seen.
  const from = historyTarget !== null ? historyTarget : historyPos;
  if (from >= 0 && from < viewHistory.length - 1) stepHistory(from, 1);
  else advanceRandomOrder();
}

function previousArtwork() {
  if (!randomizedOrder.length || isLoadingArtworks || !hasDisplayedArtwork) return;
  if (historyTarget === null && pendingJob) {
    // A new picture is still loading: back means the one on screen.
    cancelImageLoad();
    const shown = randomizedOrder.lastIndexOf(viewHistory[historyPos], currentIndex);
    if (shown >= 0) currentIndex = shown;
    hideLoading();
    startSlideshow();
    return;
  }
  stepHistory(historyTarget !== null ? historyTarget : historyPos, -1);
}

function describeError(error) {
  const message = String(error && error.message || '');
  if (/timed out/i.test(message)) return t('error.timeout');
  const http = message.match(/HTTP (\d+)/);
  if (http) return t('error.http', { status: http[1] });
  if (error && (error.name === 'TypeError' || /fetch|network|load failed/i.test(message))) return t('error.network');
  return message || t('error.unknown');
}

function updateCollectionStatus() {
  document.getElementById('artworkCount').textContent = artworks.length;
  document.getElementById('collectionStatus').textContent = collectionLoading
    ? t('status.background')
    : sourceFailures.length ? t('status.unreachable', { list: sourceFailures.map(source => SOURCE_LABELS[source] || source).join(', ') }) : '';
  refreshInfoBox();
}

async function loadAllArtworks() {
  appliedSelectionKey = collectionSelectionKey();
  const requestId = ++collectionRequestId;
  if (collectionAbort) collectionAbort.abort();
  collectionAbort = new AbortController();
  const options = { signal: collectionAbort.signal, filters: getSelectedFilters() };
  activeFilters = options.filters;
  collectionLoading = true;
  isLoadingArtworks = true;
  waitingForArtworks = false;
  sourceFailures = [];
  sourceStatus = {};
  clearTimeout(interval);
  nextSlideAt = 0;
  resetImageLoading();
  hasDisplayedArtwork = false;
  currentInfoWork = null;
  allArtworks = [];
  artworks = [];
  randomizedOrder = [];
  currentIndex = 0;
  resetViewHistory();
  frame.style.display = 'none';
  const sources = getSelectedSources().filter(source => COLLECTION_LOADERS[source]);
  sources.forEach(source => { sourceStatus[source] = { state: 'loading', count: 0, error: '' }; });
  showLoading({ key: 'loading.collection' });
  updateCollectionStatus();
  const seen = new Set();

  function ingest(batch, source) {
    if (requestId !== collectionRequestId) return;
    let added = false;
    for (const raw of batch || []) {
      if (!raw) continue;
      const work = normalizeArtwork(Object.assign({}, raw, { source: raw.source || source }));
      const key = work.source + ':' + work.id;
      if (seen.has(key)) continue;
      seen.add(key);
      allArtworks.push(work);
      if (matchesFilters(work, activeFilters)) {
        artworks.push(work);
        added = true;
        if (sourceStatus[source]) sourceStatus[source].count++;
      }
    }
    if (added) {
      const current = randomizedOrder[currentIndex];
      const upcoming = buildRandomizedOrder(current).filter(index => index !== current);
      // Keep the image being displayed/loaded at the current position.
      randomizedOrder = current !== undefined ? [current, ...upcoming] : upcoming;
      currentIndex = 0;
      isLoadingArtworks = false;
      if ((!hasDisplayedArtwork || waitingForArtworks) && !pendingImage) {
        waitingForArtworks = false;
        showArtwork();
      }
      if (hasDisplayedArtwork) schedulePreload();
    }
    updateCollectionStatus();
  }

  await Promise.all(sources.map(async source => {
    try {
      const result = await COLLECTION_LOADERS[source]()(batch => ingest(batch, source), options);
      ingest(result, source); // Also supports adapters that only return a final list.
      if (requestId === collectionRequestId && sourceStatus[source]) sourceStatus[source].state = 'done';
    } catch (error) {
      if (requestId !== collectionRequestId || error.name === 'AbortError') return;
      console.log('Museum source failed:', source, error);
      sourceFailures.push(source);
      if (sourceStatus[source]) Object.assign(sourceStatus[source], { state: 'failed', error });
    }
    if (requestId === collectionRequestId) updateCollectionStatus();
  }));
  if (requestId !== collectionRequestId) return;
  collectionLoading = false;
  isLoadingArtworks = false;
  updateCollectionStatus();
  if (!artworks.length) showLoading(() => emptySelectionMessage(), false);
  else if ((!hasDisplayedArtwork || waitingForArtworks) && !pendingImage) {
    waitingForArtworks = false;
    showArtwork();
  }
}

function showArtwork(direction = 1) {
  if (isLoadingArtworks || !artworks.length || !randomizedOrder.length) return;
  historyTarget = null;
  let attempts = 0;
  while (attempts < randomizedOrder.length && failedImages.has(randomizedOrder[currentIndex])) {
    currentIndex = (currentIndex + direction + randomizedOrder.length) % randomizedOrder.length;
    attempts++;
  }
  if (attempts === randomizedOrder.length) {
    clearTimeout(interval);
    nextSlideAt = 0;
    cancelImageLoad();
    waitingForArtworks = collectionLoading;
    if (hasDisplayedArtwork && collectionLoading) {
      // Keep the current artwork on screen without a spinner; new works
      // continue the slideshow (ingest and the watchdog check waitingForArtworks).
      hideLoading();
      return;
    }
    showLoading(collectionLoading ? { key: 'loading.searchMore' } : { key: 'loading.noneLoadable' }, collectionLoading);
    return;
  }
  const index = randomizedOrder[currentIndex % randomizedOrder.length];
  const work = artworks[index];
  if (!work) { failedImages.add(index); showArtwork(direction); return; }
  loadArtworkImage(work, index, direction, () => {
    rememberView(index);
    renderArtworkInfo(work);
  });
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g,
    character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

// Loading progress below the artwork information until the collection is complete.
function progressHTML() {
  return collectionLoading
    ? '<div class="loading-progress"><small>' + escapeHTML(t('info.moreLoading', { count: artworks.length })) + '</small></div>'
    : '';
}

function renderArtworkInfo(raw) {
  currentInfoWork = raw;
  // Museum metadata is text, including titles containing angle brackets.
  const artwork = {};
  Object.keys(raw).forEach(key => {
    artwork[key] = typeof raw[key] === 'string' ? escapeHTML(raw[key]) : raw[key];
  });
  const sourceName = escapeHTML(SOURCE_LABELS[raw.source] || raw.source || '');
  const sourceTag = '<span class="tag ' + escapeHTML(raw.source || '') + '">' + sourceName + '</span>';

  infoBox.innerHTML = `
    <div class="artwork-info">
      <div class="title-section">
        <strong>${artwork.title}</strong>
        ${artwork.date_display ? `<span class="date">(${artwork.date_display})</span>` : ''}
      </div>

      <div class="artist-section">
        ${artwork.artist_display || escapeHTML(t('info.unknownArtist'))}
      </div>

      <div class="details-section">
        ${artwork.place_of_origin ? `<div><em>${escapeHTML(t('info.origin'))}</em> ${artwork.place_of_origin}</div>` : ''}
        ${artwork.medium_display ? `<div><em>${escapeHTML(t('info.medium'))}</em> ${artwork.medium_display}</div>` : ''}
        ${artwork.dimensions ? `<div><em>${escapeHTML(t('info.size'))}</em> ${artwork.dimensions}</div>` : ''}
        ${artwork.credit_line ? `<div class="credit-line">${artwork.credit_line}</div>` : ''}
      </div>

      <div class="meta-section">
        ${sourceTag}
        ${artwork.department_title ? `<span class="tag">${artwork.department_title}</span>` : ''}
        ${artwork.is_on_view ? `<span class="tag on-view">${escapeHTML(t('info.onView'))}</span>` : ''}
        ${artwork.is_public_domain ? `<span class="tag public-domain">${escapeHTML(t('info.publicDomain'))}</span>` : ''}
        ${artwork.gallery_title ? `<span class="tag gallery">${escapeHTML(t('info.gallery', { name: raw.gallery_title }))}</span>` : ''}
      </div>

      <div class="source-section">
        <small>${escapeHTML(t('info.source'))} ${artwork.museumName || sourceName}</small>
        ${artwork.id ? `<small>${escapeHTML(t('info.id'))} ${artwork.id}</small>` : ''}
      </div>
      ${progressHTML()}
    </div>
  `;
}

// Shown in the information panel while no artwork is displayed yet:
// what is happening, which sources work or failed, and the progress so far.
function renderStatusInfo() {
  const rows = Object.keys(sourceStatus).map(source => {
    const status = sourceStatus[source];
    const state = status.state === 'failed' ? t('source.failed', { error: describeError(status.error) })
      : status.state === 'done' ? t('source.done') : t('source.loading');
    const count = status.count ? ' · ' + t('source.count', { count: status.count }) : '';
    return '<li class="source-status ' + status.state + '"><strong>' + escapeHTML(SOURCE_LABELS[source] || source)
      + '</strong>: ' + escapeHTML(state + count) + '</li>';
  }).join('');
  const current = currentLoadingText();
  infoBox.innerHTML = `
    <div class="artwork-info status-info">
      <div class="title-section"><strong>${escapeHTML(t('statusInfo.title'))}</strong></div>
      <div class="artist-section">${escapeHTML(current || t('statusInfo.noImage'))}</div>
      ${rows ? `<div class="details-section"><em>${escapeHTML(t('statusInfo.sources'))}</em><ul class="source-list">${rows}</ul></div>` : ''}
      ${collectionLoading ? `<div class="details-section">${escapeHTML(t('statusInfo.loaded', { count: artworks.length }))}</div>` : ''}
      ${failedImages.size ? `<div class="details-section">${escapeHTML(t('statusInfo.failedImages', { count: failedImages.size }))}</div>` : ''}
    </div>
  `;
}

// Re-render the panel content only while it is visible: cheap on TVs.
let infoRefreshTimer = null;
function refreshInfoBox() {
  if (!infoVisible || infoRefreshTimer) return;
  infoRefreshTimer = setTimeout(() => {
    infoRefreshTimer = null;
    if (!infoVisible) return;
    if (hasDisplayedArtwork && currentInfoWork) renderArtworkInfo(currentInfoWork);
    else renderStatusInfo();
  }, 50);
}

onLanguageChange(() => {
  updateCollectionStatus();
  if (hasDisplayedArtwork && currentInfoWork) renderArtworkInfo(currentInfoWork);
  else if (infoVisible) renderStatusInfo();
});

function startSlideshow() {
  clearTimeout(interval);
  nextSlideAt = 0;
  document.getElementById('timeLabel').textContent = timer;
  if (isLoadingArtworks || pendingImage || !hasDisplayedArtwork || !artworks.length || failedImages.size >= artworks.length) return;
  nextSlideAt = Date.now() + timer * 1000;
  interval = setTimeout(nextArtwork, timer * 1000);
}
