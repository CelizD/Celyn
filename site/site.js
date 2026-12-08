// Rellena los enlaces con site/config.js (si el script no carga, quedan los enlaces por defecto del HTML)
(function () {
  var c = window.SITE || {};
  document.querySelectorAll("[data-download]").forEach(function (a) { if (c.downloads) a.href = c.downloads; });
  document.querySelectorAll("[data-version]").forEach(function (s) { if (c.version) s.textContent = c.version; });
  document.querySelectorAll("[data-buy]").forEach(function (a) {
    if (c.buy) { a.href = c.buy; a.textContent = "Comprar licencia comercial"; }
    else if (c.contact) a.href = c.contact;
  });
  document.querySelectorAll("[data-buy-contact]").forEach(function (a) { if (c.contact) a.href = c.contact; });
})();
