// Minneapolis Institute of Art. The search service has a random endpoint and
// marks rights per object. Its IIIF server is gone (checked 17.12.2026), so only
// the 800 pixel renditions are available: fine with a mat, soft when filling the screen.
function miaArtwork(work) {
  if (!work || work.rights_type !== 'Public Domain' || work.image !== 'valid' || !Number.isInteger(work.id)) return null;
  return {
    id: work.id, source: 'mia', title: work.title,
    // The catalogue sizes describe the original scan, not the 800 px file:
    // leave them out so orientation and quality are measured on the real image.
    imageUrl: 'https://' + (work.id % 8) + '.api.artsmia.org/800/' + work.id + '.jpg',
    artist_display: [work.artist, work.life_date].filter(Boolean).join(', '),
    date_display: work.dated, date_start: commonsYear(work.dated),
    classification_title: [work.classification, work.object_name].filter(Boolean).join(' '),
    department_title: work.department, place_of_origin: work.country || work.continent,
    nationality: work.nationality, medium_display: work.medium, dimensions: work.dimension,
    credit_line: work.creditline, is_public_domain: true, is_on_view: /^G\d/.test(work.room || '')
  };
}

async function loadMiaData(onBatch = () => {}, options = {}) {
  const selection = options.filters || {};
  const names = { painting: ['Paintings'], photograph: ['Photographs'], drawing: ['Drawings'], print: ['Prints'],
    sculpture: ['Sculpture'], decorative: ['Textiles', 'Ceramics', 'Furniture'] };
  const types = selection.includeUnknown ? [] : selection.types || [];
  const classes = types.flatMap(type => names[type] || []);
  let query = 'rights_type:"Public Domain" AND image:valid';
  if (classes.length) query += ' AND (' + classes.map(name => 'classification:"' + name + '"').join(' OR ') + ')';
  const results = [];
  for (let round = 0; round < 3; round++) {
    const data = await museumJSON('https://search.artsmia.org/random/art?size=40&q=' + encodeURIComponent(query), options);
    const hits = Array.isArray(data) ? data : (data.hits || {}).hits || [];
    await publishMuseumBatch(results, hits.map(hit => miaArtwork(hit._source || hit)).filter(Boolean), onBatch, options);
  }
  return results;
}
