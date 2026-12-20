// Loading overlay and image requests.
// A message is a translation key, a function returning text, or plain text.
let loadingMessage = null;
let loadingBusy = false;

function resolveMessage(message) {
  if (typeof message === 'function') return message();
  if (message && typeof message === 'object') return t(message.key, message.params);
  return message == null ? '' : String(message);
}

function showLoading(message, busy = true) {
  loadingMessage = message;
  loadingBusy = busy;
  loadingInfo.style.display = 'flex';
  loadingInfo.classList.toggle('is-loading', busy);
  document.getElementById('loadingText').textContent = resolveMessage(message);
  frame.setAttribute('aria-busy', String(busy));
  if (typeof refreshInfoBox === 'function') refreshInfoBox();
}

function hideLoading() {
  loadingMessage = null;
  loadingBusy = false;
  loadingInfo.style.display = 'none';
  loadingInfo.classList.remove('is-loading');
  frame.setAttribute('aria-busy', 'false');
  if (typeof refreshInfoBox === 'function') refreshInfoBox();
}

function isLoadingVisible() {
  return loadingInfo.style.display !== 'none';
}

function currentLoadingText() {
  return isLoadingVisible() ? resolveMessage(loadingMessage) : '';
}

onLanguageChange(() => {
  if (isLoadingVisible()) document.getElementById('loadingText').textContent = resolveMessage(loadingMessage);
});

const IMAGE_LOAD_TIMEOUT = 20000;
// The very first image should appear quickly: give up on a slow host sooner
// and try the next work instead of keeping the spinner for 20 seconds.
const FIRST_IMAGE_TIMEOUT = 9000;
let imageRequestId = 0;
let pendingImage = null;
let pendingJob = null;
let pendingSince = 0;
let failedImages = new Set();
let hasDisplayedArtwork = false;
let preloaded = null;
let preloadTimer;

function artworkImageUrl(work) {
  const url = work.imageUrl || (work.source === 'aic' && work.image_id
    ? `https://www.artic.edu/iiif/2/${work.image_id}/full/1920,/0/default.jpg`
    : work.source === 'met' ? work.primaryImage
      : work.source === 'rijks' ? ((work.webImage || {}).url || '').replace('=s0', '=s1000') : '');
  if (typeof url !== 'string') return '';
  // Portraits also need 1600 actual pixels on their long edge when quality is enabled.
  return activeFilters && activeFilters.properties.includes('highRes') ? url.replace('/full/!1920,1080/', '/full/!1920,1920/') : url;
}

function requestArtworkImage(work, timeoutMs = IMAGE_LOAD_TIMEOUT) {
  const image = new Image();
  const job = { image, settled: false };
  let timeout;
  job.promise = new Promise(resolve => {
    function finish(ok) {
      if (job.settled) return;
      job.settled = true;
      clearTimeout(timeout);
      image.onload = null;
      image.onerror = null;
      if (!ok) image.src = '';
      resolve(ok);
    }
    job.cancel = () => finish(false);
    image.onload = () => finish(image.naturalWidth > 0);
    image.onerror = () => finish(false);
    timeout = setTimeout(() => finish(false), timeoutMs);
    const url = work ? artworkImageUrl(work) : '';
    if (url) image.src = url;
    else { clearTimeout(timeout); timeout = setTimeout(() => finish(false), 0); }
  });
  return job;
}

function cancelImageLoad() {
  imageRequestId++;
  if (pendingJob) pendingJob.cancel();
  pendingJob = null;
  pendingImage = null;
}

function resetImageLoading(clearFailures = true) {
  cancelImageLoad();
  clearTimeout(preloadTimer);
  if (preloaded) preloaded.job.cancel();
  preloaded = null;
  if (clearFailures) failedImages = new Set();
}

function imageMatchesRequirements(image, work) {
  if (activeFilters && activeFilters.landscape && image.naturalWidth <= image.naturalHeight) return false;
  if (activeFilters && activeFilters.screenRatio && !matchesScreenRatio(image.naturalWidth, image.naturalHeight)) return false;
  if (activeFilters && activeFilters.properties.includes('highRes')) {
    return Math.max(image.naturalWidth, image.naturalHeight) >= 1600;
  }
  return true;
}

function schedulePreload() {
  clearTimeout(preloadTimer);
  if (!hasDisplayedArtwork || pendingImage) return;
  let next = currentIndex + 1;
  while (next < randomizedOrder.length && failedImages.has(randomizedOrder[next])) next++;
  const index = randomizedOrder[next];
  if (index === undefined || index === randomizedOrder[currentIndex]) return;
  if (preloaded && preloaded.index === index) return;
  if (preloaded) preloaded.job.cancel();
  preloaded = null;
  // Exactly one lookahead image; never show a spinner for background work.
  preloadTimer = setTimeout(() => {
    if (!hasDisplayedArtwork || pendingImage || !artworks[index]) return;
    const entry = { index, job: requestArtworkImage(artworks[index]) };
    preloaded = entry;
    entry.job.promise.then(ok => {
      if (preloaded !== entry) return;
      if (!ok || !imageMatchesRequirements(entry.job.image, artworks[index])) {
        failedImages.add(index);
        preloaded = null;
        schedulePreload();
      }
    });
  }, 300);
}

function loadArtworkImage(work, index, direction, onReady, onFail = () => showArtwork(direction)) {
  const reuse = preloaded && preloaded.index === index;
  const job = reuse ? preloaded.job : requestArtworkImage(work, hasDisplayedArtwork ? IMAGE_LOAD_TIMEOUT : FIRST_IMAGE_TIMEOUT);
  if (reuse) preloaded = null;
  else if (preloaded) { preloaded.job.cancel(); preloaded = null; }
  clearTimeout(preloadTimer);
  cancelImageLoad();
  clearTimeout(interval);
  const requestId = imageRequestId;
  pendingJob = job;
  pendingImage = job.image;
  pendingSince = Date.now();
  if (!job.settled) showLoading({ key: 'loading.image' });
  job.promise.then(ok => {
    if (requestId !== imageRequestId || pendingJob !== job) return;
    pendingImage = null;
    pendingJob = null;
    if (!ok || !imageMatchesRequirements(job.image, work)) {
      failedImages.add(index);
      onFail();
      return;
    }
    try {
      const candidate = job.image;
      work.imageWidth = work.imageWidth || candidate.naturalWidth;
      work.imageHeight = work.imageHeight || candidate.naturalHeight;
      candidate.id = 'art';
      candidate.className = img.className || 'artwork';
      candidate.alt = t('img.alt');
      candidate.setAttribute('data-i18n-alt', 'img.alt');
      candidate.draggable = false;
      // A new mat color for every picture, applied together with the image swap.
      if (randomMatColorEnabled() && hasDisplayedArtwork) pickRandomMatColor();
      const current = document.getElementById('art') || img;
      if (current.parentNode) current.parentNode.replaceChild(candidate, current);
      else passepartout.querySelector('.inner-frame').appendChild(candidate);
      img = candidate;
      hasDisplayedArtwork = true;
      waitingForArtworks = false;
      frame.style.display = 'flex';
      onReady();
    } catch (error) {
      console.log('Artwork display failed:', error);
    } finally {
      // Whatever happened above: a displayed image never keeps the spinner.
      if (hasDisplayedArtwork) hideLoading();
    }
    startSlideshow();
    schedulePreload();
  });
}

// Safety net for rare race conditions and stalled TV timers. Runs every second
// and only corrects states that must never persist.
function loadingWatchdog() {
  const now = Date.now();
  // 1. An image is shown and nothing is loading: the spinner must be gone.
  if (hasDisplayedArtwork && !pendingJob && isLoadingVisible() && loadingBusy) hideLoading();
  // 2. An image request that never settles (lost events on some engines).
  if (pendingJob && now - pendingSince > IMAGE_LOAD_TIMEOUT + 5000) pendingJob.cancel();
  // 3. Works are available, nothing is shown or loading: start again.
  if (!pendingJob && !isLoadingArtworks && artworks.length && randomizedOrder.length
    && failedImages.size < artworks.length && (!hasDisplayedArtwork || waitingForArtworks)) {
    waitingForArtworks = false;
    showArtwork();
  }
  // 4. The slideshow timer was lost (TV standby, throttled tabs): continue.
  if (hasDisplayedArtwork && !pendingJob && nextSlideAt && now > nextSlideAt + 5000
    && !isMenuOpen() && document.visibilityState !== 'hidden') nextArtwork();
}
