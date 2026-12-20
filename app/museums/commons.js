// Museums without an open API of their own: public-domain painting scans that
// the museums or volunteers uploaded to Wikimedia Commons. Each museum is one
// Commons category; deepcat also searches its subcategories (artists, centuries).
const COMMONS_COLLECTIONS = [
  { source: 'louvre', input: 'sourceLouvre', label: 'Musée du Louvre, Paris', category: 'Paintings in the Louvre' },
  { source: 'prado', input: 'sourcePrado', label: 'Museo del Prado, Madrid', category: 'Paintings in the Museo del Prado' },
  { source: 'uffizi', input: 'sourceUffizi', label: 'Galleria degli Uffizi, Firenze', category: 'Paintings in the Uffizi Gallery' },
  { source: 'orsay', input: 'sourceOrsay', label: 'Musée d’Orsay, Paris', category: 'Paintings in the Musée d\'Orsay' },
  { source: 'nglondon', input: 'sourceNGLondon', label: 'National Gallery, London', category: 'Paintings in the National Gallery, London' },
  { source: 'khm', input: 'sourceKHM', label: 'Kunsthistorisches Museum, Wien', category: 'Paintings in the Kunsthistorisches Museum' },
  { source: 'belvedere', input: 'sourceBelvedere', label: 'Belvedere, Wien', category: 'Paintings in the Österreichische Galerie Belvedere' },
  { source: 'pinakothek', input: 'sourcePinakothek', label: 'Alte Pinakothek, München', category: 'Paintings in the Alte Pinakothek' },
  { source: 'gemaeldegalerie', input: 'sourceGemaeldegalerie', label: 'Gemäldegalerie, Berlin', category: 'Paintings in the Gemäldegalerie, Berlin' },
  { source: 'dresden', input: 'sourceDresden', label: 'Gemäldegalerie Alte Meister, Dresden', category: 'Paintings in the Gemäldegalerie Alte Meister (Dresden)' },
  { source: 'staedel', input: 'sourceStaedel', label: 'Städel Museum, Frankfurt', category: 'Paintings in the Städel' },
  { source: 'mauritshuis', input: 'sourceMauritshuis', label: 'Mauritshuis, Den Haag', category: 'Paintings in the Mauritshuis' },
  { source: 'vangogh', input: 'sourceVanGogh', label: 'Van Gogh Museum, Amsterdam', category: 'Paintings in the Van Gogh Museum' },
  { source: 'yale', input: 'sourceYale', label: 'Yale Center for British Art', category: 'Paintings in the Yale Center for British Art' },
  { source: 'nmstockholm', input: 'sourceNMStockholm', label: 'Nationalmuseum, Stockholm', category: 'Paintings in the Nationalmuseum Stockholm' }
];
const COMMONS_API = 'https://commons.wikimedia.org/w/api.php?';
// Commons limits expensive deepcat searches per client: one request at a time.
const COMMONS_REQUEST_GAP = 1200;
let commonsQueue = Promise.resolve();

COMMONS_COLLECTIONS.forEach(collection => {
  SOURCE_LABELS[collection.source] = collection.label;
  SOURCE_INPUTS[collection.source] = collection.input;
});

// Menu entries are created from the list above, below the museums with their own API.
(function addCommonsMenuItems() {
  const section = document.getElementById('sources');
  if (!section) return;
  const heading = document.createElement('h4');
  heading.className = 'source-group';
  heading.dataset.i18n = 'sources.commonsHeading';
  heading.textContent = 'Über Wikimedia Commons';
  const note = document.createElement('small');
  note.className = 'source-group-note';
  note.dataset.i18n = 'sources.commonsNote';
  section.appendChild(heading);
  section.appendChild(note);
  COMMONS_COLLECTIONS.forEach(collection => {
    const item = document.createElement('div');
    item.className = 'menu-item';
    const label = document.createElement('label');
    const indicator = document.createElement('span');
    indicator.className = 'source-indicator commons';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.id = collection.input;
    label.append(indicator, input, ' ' + collection.label);
    item.appendChild(label);
    section.appendChild(item);
  });
})();

function commonsRequest(url, options) {
  const run = async () => {
    checkCollectionRequest(options);
    try {
      return await museumJSON(url, options);
    } catch (error) {
      if (!/HTTP 429/.test(error.message || '')) throw error;
      // Rate limited: wait once, then try again.
      await new Promise(resolve => setTimeout(resolve, 5000));
      checkCollectionRequest(options);
      return museumJSON(url, options);
    }
  };
  const result = commonsQueue.then(run);
  commonsQueue = result.catch(() => {}).then(() => new Promise(resolve => setTimeout(resolve, COMMONS_REQUEST_GAP)));
  return result;
}

function commonsYear(text) {
  const match = String(text || '').match(/\b(1[0-9]{3}|[5-9][0-9]{2})\b/);
  return match ? Number(match[1]) : null;
}

function commonsTitleFromFile(fileTitle, artist) {
  let title = String(fileTitle || '').replace(/^File:/, '').replace(/\.[A-Za-z0-9]{2,4}$/, '').replace(/_/g, ' ');
  // Typical upload names: "Artist - Title - Year - Museum inventory".
  const parts = title.split(' - ').map(part => part.trim()).filter(Boolean);
  if (parts.length > 1 && artist && parts[0].toLowerCase() === artist.toLowerCase()) parts.shift();
  if (parts.length > 1 && /google art project|wga\d|inv\.?|rf \d/i.test(parts[parts.length - 1])) parts.pop();
  // Without a real title the file name is often "Artist 012": drop the counter.
  return (parts[0] || title).replace(/\s+\d{1,4}$/, '');
}

// Only files that are themselves public domain or CC0, shown in full: no
// details, frames, X-rays or the back of a panel.
const COMMONS_EXCLUDED = /\b(detail|détail|dettaglio|ausschnitt|frame|rahmen|x-?ray|infrared|infrarot|reverse|verso|back side|r[üu]ckseite)\b/i;

function commonsArtwork(page, collection) {
  const info = page.imageinfo && page.imageinfo[0];
  if (!info) return null;
  const meta = info.extmetadata || {};
  const value = key => meta[key] && meta[key].value ? museumPlainText(meta[key].value) : '';
  const license = value('LicenseShortName');
  if (!/^(public domain|pd\b|pdm|cc0|no restrictions)/i.test(license)) return null;
  if (COMMONS_EXCLUDED.test(page.title || '')) return null;
  if (Math.max(info.width || 0, info.height || 0) < 900) return null;
  const imageUrl = info.thumburl || info.url;
  if (!/^https:\/\/(upload|thumb)\.wikimedia\.org\//.test(imageUrl || '')) return null;
  let artist = value('Artist').replace(/\s+/g, ' ');
  if (/^(unknown|anonymous|unbekannt|not specified)/i.test(artist) || artist.length > 80) artist = '';
  const objectName = value('ObjectName');
  const title = objectName && objectName.length <= 150 && !/QS:|\{\{/.test(objectName) ? objectName : commonsTitleFromFile(page.title, artist);
  const date = value('DateTimeOriginal').split(/\s*(?:date\s+)?QS:/)[0].slice(0, 40);
  return {
    id: page.pageid, source: collection.source, title, artist_display: artist,
    date_display: date, date_start: commonsYear(date), classification_title: 'Painting',
    imageUrl, imageWidth: info.thumbwidth || info.width, imageHeight: info.thumbheight || info.height,
    museumName: collection.label, credit_line: collection.label + ' · Wikimedia Commons · ' + license,
    is_public_domain: true
  };
}

function commonsLoader(collection) {
  return async function loadCommonsCollection(onBatch = () => {}, options = {}) {
    const selection = options.filters || {};
    const types = selection.includeUnknown ? [] : selection.types || [];
    // These categories hold paintings only.
    if (types.length && types.indexOf('painting') < 0) return [];
    const results = [];
    for (let round = 0; round < 2; round++) {
      const params = new URLSearchParams({
        action: 'query', format: 'json', origin: '*', generator: 'search', gsrnamespace: '6', gsrlimit: '40',
        gsrsort: 'random', gsrsearch: 'deepcat:"' + collection.category + '" filetype:bitmap',
        prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiurlwidth: '1920',
        iiextmetadatafilter: 'LicenseShortName|Artist|ObjectName|DateTimeOriginal'
      });
      const data = await commonsRequest(COMMONS_API + params, Object.assign({}, options, { timeout: 15000 }));
      const pages = Object.values((data.query || {}).pages || {});
      await publishMuseumBatch(results, pages.map(page => commonsArtwork(page, collection)).filter(Boolean), onBatch, options);
      if (pages.length < 40) break;
    }
    return results;
  };
}
