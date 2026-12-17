// Most tests mock the Art Institute of Chicago. Since 0.5.1 the first-run default
// is NGA + Rijksmuseum, so tests start with a stored Chicago-only selection.
// Open the page with #fresh to test the real first-run defaults.
module.exports = function useChicagoTestSources() {
  try {
    if (location.hash === '#fresh' || localStorage.getItem('artgallerytb.settings.v1')) return;
    localStorage.setItem('artgallerytb.settings.v1', JSON.stringify({
      version: 1, filterSchema: 3,
      checkboxes: { sourceAIC: true, sourceNGA: false, sourceRijks: false }
    }));
  } catch (_) { /* Tests with blocked storage run with the first-run defaults. */ }
};
