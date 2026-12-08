// Click-to-play YouTube (owner, 8 Dec 2026): the page shows a local thumbnail and contacts YouTube only when the
// visitor presses play, then loads the privacy-enhanced youtube-nocookie.com player.
(function () {
  function play(box) {
    var id = box.getAttribute('data-yt-id');
    if (!/^[A-Za-z0-9_-]{11}$/.test(id || '')) return;
    var f = document.createElement('iframe');
    f.src = 'https://www.youtube-nocookie.com/embed/' + id + '?autoplay=1&rel=0';
    f.title = 'YouTube video player';
    f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    f.allowFullscreen = true;
    f.referrerPolicy = 'strict-origin-when-cross-origin';
    f.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0';
    box.textContent = '';
    box.appendChild(f);
  }
  function init() {
    document.querySelectorAll('.traced-yt[data-yt-id] > button').forEach(function (b) {
      b.addEventListener('click', function () { play(b.parentNode); });
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
