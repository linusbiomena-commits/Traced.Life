(function () {
  var id = '';
  try { id = decodeURIComponent((location.hash || '').slice(1)); } catch (e) { return; }
  if (!id || !/^[A-Za-z][\w-]*$/.test(id) || !document.getElementById(id)) return;
  var stop = false, started = Date.now(), ro = null;
  function end() { stop = true; if (ro) ro.disconnect(); }
  ['wheel', 'touchstart', 'keydown', 'mousedown'].forEach(function (t) { window.addEventListener(t, end, { passive: true, once: true }); });
  function go() {
    if (stop) return;
    var el = document.getElementById(id);
    if (!el) return;
    try { el.scrollIntoView({ block: 'start', behavior: 'instant' }); } catch (e) { el.scrollIntoView(true); }
  }
  go();
  if (window.ResizeObserver) {
    ro = new ResizeObserver(function () { if (Date.now() - started > 15000) end(); else go(); });
    ro.observe(document.documentElement);
  }
  document.addEventListener('DOMContentLoaded', go);
  window.addEventListener('load', function () { go(); setTimeout(function () { go(); end(); }, 600); });
})();
