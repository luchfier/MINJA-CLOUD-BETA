(function () {
  window.__minjaDeferredPrompt = null;
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    window.__minjaDeferredPrompt = e;
    window.dispatchEvent(new Event('minja:pwa-prompt-ready'));
  });
  window.addEventListener('appinstalled', function () {
    window.__minjaDeferredPrompt = null;
    window.dispatchEvent(new Event('minja:pwa-installed'));
  });

  var host = (window.location.hostname || '').toLowerCase();
  var path = (window.location.pathname || '/').toLowerCase();
  var search = (window.location.search || '').toLowerCase();
  var isGalleryHost = host.indexOf('gallery.') === 0;
  var isRichHost = host.indexOf('rich.') === 0;
  var isMainBrandDomain = host === 'minja.my.id' || host === 'www.minja.my.id';
  var allowMgmtPaths = isRichHost || (!isMainBrandDomain && !isGalleryHost);

  var isOwnerRoute = allowMgmtPaths && (path.indexOf('/owner') === 0 || search.indexOf('view=owner') !== -1);
  var isOperatorRoute =
    allowMgmtPaths &&
    (path.indexOf('/operator') === 0 ||
      path.indexOf('/kasir') === 0 ||
      search.indexOf('view=operator') !== -1);
  var isPartnerRoute =
    (isRichHost && !isOwnerRoute && !isOperatorRoute) ||
    (allowMgmtPaths && !isRichHost && (path.indexOf('/partner') === 0 || search.indexOf('view=partner') !== -1));

  var manifestEl = document.getElementById('pwa-manifest');
  var themeEl = document.getElementById('pwa-theme-color');
  var appleTitleEl = document.getElementById('pwa-apple-title');
  var canonicalEl = document.getElementById('seo-canonical');

  if (isOwnerRoute) {
    if (manifestEl) manifestEl.setAttribute('href', '/owner-manifest.webmanifest');
    if (themeEl) themeEl.setAttribute('content', '#020617');
    if (appleTitleEl) appleTitleEl.setAttribute('content', 'Minja Owner');
    document.title = 'Minja Owner — Master Command Center';
  } else if (isOperatorRoute) {
    if (manifestEl) manifestEl.setAttribute('href', '/operator-manifest.webmanifest');
    if (themeEl) themeEl.setAttribute('content', '#070A10');
    if (appleTitleEl) appleTitleEl.setAttribute('content', 'Minja Kasir');
    document.title = 'Minja Kasir — Portal Operator Lapangan';
  } else if (isPartnerRoute) {
    if (manifestEl) manifestEl.setAttribute('href', '/partner-manifest.webmanifest');
    if (themeEl) themeEl.setAttribute('content', '#020617');
    if (appleTitleEl) appleTitleEl.setAttribute('content', 'Minja Partner');
    document.title = 'Minja Partner — Portal Manajemen Mitra';
  } else if (isGalleryHost) {
    document.title = 'Minja Studio — Galeri Foto Digital';
  }

  // Blokir indeks mesin pencari pada subdomain manajemen & galeri privat pelanggan
  if (isRichHost || isGalleryHost || isOwnerRoute || isOperatorRoute || isPartnerRoute) {
    if (canonicalEl && canonicalEl.parentNode) canonicalEl.parentNode.removeChild(canonicalEl);
    var robotsMeta = document.createElement('meta');
    robotsMeta.id = 'seo-robots';
    robotsMeta.name = 'robots';
    robotsMeta.content = 'noindex, nofollow';
    document.head.appendChild(robotsMeta);
  }
})();
