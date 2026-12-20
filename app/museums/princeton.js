// Princeton University Art Museum. The search only takes keywords, so each hit
// is checked against its full record: classification, rights and image.
function princetonPublicDomain(work) {
  // nowebuse arrives as the text "False" or "True".
  if (work.restrictions || work.nowebuse === true || /^true$/i.test(String(work.nowebuse || ''))) return false;
  // Treat a work as public domain only if every known maker died more than
  // 70 years ago; without maker dates the work itself must predate 1880.
  const limit = new Date().getFullYear() - 71;
  const deaths = (work.makers || []).map(maker => Number(maker.dateend)).filter(year => year > 0);
  if (deaths.length) return deaths.every(year => year <= limit);
  return Number(work.dateend) > 0 && Number(work.dateend) < 1880;
}

function princetonArtwork(work) {
  if (!work || !work.objectid) return null;
  const media = (work.media || []).find(item => item.isprimary && !item.restrictions) || null;
  const service = (media || {}).uri || (work.primaryimage || [])[0];
  if (!/^https:\/\/media\.artmuseum\.princeton\.edu\/iiif\/3\/collection\/[\w-]+$/.test(service || '')) return null;
  if (!princetonPublicDomain(work)) return null;
  return {
    id: work.objectid, source: 'princeton', title: work.displaytitle || dig(work, 'titles.0.title'),
    imageUrl: service + '/full/!1920,1080/0/default.jpg',
    artist_display: (work.makers || []).map(maker => maker.displaymaker || maker.displayname).filter(Boolean).join(', '),
    date_display: work.displaydate, date_start: Number(work.datebegin) || null, date_end: Number(work.dateend) || null,
    classification_title: work.classification, department_title: work.department,
    place_of_origin: work.displayculture || (work.cultures || []).map(culture => culture.displayculture).join(', '),
    medium_display: work.medium, dimensions: work.dimensions, credit_line: work.creditline,
    is_public_domain: true, is_on_view: work.on_view === true || work.on_view === 1
  };
}

async function loadPrincetonData(onBatch = () => {}, options = {}) {
  const selection = options.filters || {};
  const words = { painting: 'painting', photograph: 'photograph', drawing: 'drawing', print: 'print', sculpture: 'sculpture', decorative: 'ceramic' };
  const types = selection.includeUnknown ? [] : selection.types || [];
  const queries = types.length ? types.map(type => words[type]).filter(Boolean) : ['painting'];
  const base = 'https://data.artmuseum.princeton.edu/';
  const results = [];
  for (const query of queries) {
    const search = from => museumJSON(base + 'search?hasimage=true&size=40&from=' + from + '&q=' + encodeURIComponent(query), options);
    const first = await search(0);
    const total = Number(valueOr(dig(first, 'hits.total.value'), dig(first, 'hits.total'))) || 0;
    const offsets = sampledOffsets(total, 40, Math.max(1, Math.floor(4 / queries.length)), 5000);
    for (const offset of offsets) {
      const page = offset ? await search(offset) : first;
      const ids = shuffleArray((dig(page, 'hits.hits') || []).map(hit => dig(hit, '_source.objectid')).filter(id => Number.isInteger(id)));
      results.push(...await loadMuseumObjects(ids.slice(0, 24), async id =>
        princetonArtwork(await museumJSON(base + 'objects/' + id, options)), onBatch, options));
    }
  }
  return results;
}
