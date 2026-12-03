// TRACED public website (3 Dec 2026): reliable in-page anchors, e.g. the header Shop button →
// /traced/products/test/#traced-packages. On this long, image-heavy page the browser's own fragment scroll arrives late
// (1.5–3 s at phone width) or not at all, so visitors first see the top of the Store page. This scrolls the target into
// view as soon as the document is parsed and once more after images and fonts have loaded (layout shift), unless the
// visitor has already started scrolling. No data is read or sent.
(function () {
  var id = '';
  try { id = decodeURIComponent((location.hash || '').slice(1)); } catch (e) { return; }
  if (!id || !/^[A-Za-z][\w-]*$/.test(id)) return;
  var userScrolled = false;
  var mark = function () { userScrolled = true; };
  ['wheel', 'touchmove', 'keydown', 'mousedown'].forEach(function (type) {
    window.addEventListener(type, mark, { passive: true, once: true });
  });
  function go() {
    if (userScrolled) return;
    var el = document.getElementById(id);
    if (!el) return;
    try { el.scrollIntoView({ block: 'start', behavior: 'instant' }); } catch (e) { el.scrollIntoView(true); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go); else go();
  window.addEventListener('load', function () { go(); setTimeout(go, 400); });
})();
