/* OC Retail Link: favorito (bookmarklet) que se usa en Retail Link › WebEDI › Inbound Documents.
   Marca las OC del día (Directas = sin CEDI 5406), da Queue PDF, espera que estén listas y da Download Selected.
   Todo corre en la página de Retail Link con la sesión del usuario; no manda datos a ningún otro lado. */
(function () {
  var ID = 'rz-rloc', CEDI = '5406';
  var viejo = document.getElementById(ID); if (viejo) { viejo.remove(); clearInterval(window.__rzRlocT); return; }
  var MES = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
  var p2 = function (n) { return (n < 10 ? '0' : '') + n; };
  var hoyISO = function () { var d = new Date(); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); };
  var MESES = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];
  var dmy = function (iso) { var a = iso.split('-'); return a[2] + '/' + MESES[+a[1] - 1] + '/' + a[0]; };
  var txt = function (el) { return (el && (el.innerText || el.textContent) || '').replace(/\s+/g, ' ').trim(); };
  var visible = function (el) { return !!(el && el.getClientRects().length); };
  /* "Thu, Dec 10, 2026 9:41 AM" → 2026-12-10 */
  var fechaDe = function (s) { var m = /([A-Z][a-z]{2})[a-z]*\.? +(\d{1,2}), *(\d{4})/.exec(s); if (m && MES[m[1]]) return m[3] + '-' + p2(MES[m[1]]) + '-' + p2(+m[2]); m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s); return m ? m[3] + '-' + p2(+m[1]) + '-' + p2(+m[2]) : ''; };

  /* Tabla de documentos: la que tiene encabezados Document, Date y Location. */
  function tabla() {
    var ts = [].slice.call(document.querySelectorAll('table')).filter(visible), best = null;
    ts.forEach(function (t) {
      var ths = [].slice.call(t.querySelectorAll('thead th, thead td')).map(txt);
      if (!ths.length) { var f = t.querySelector('tr'); if (f) ths = [].slice.call(f.cells).map(txt); }
      var col = function (re) { for (var i = 0; i < ths.length; i++) if (re.test(ths[i])) return i; return -1; };
      var c = { doc: col(/^document/i), fecha: col(/^date/i), loc: col(/^location/i), pdf: col(/^pdf$/i) };
      if (c.doc >= 0 && c.fecha >= 0 && c.loc >= 0 && !best) best = { t: t, c: c };
    });
    return best;
  }
  function filas() {
    var tb = tabla(); if (!tb) return null;
    return [].slice.call(tb.t.querySelectorAll('tbody tr')).filter(function (r) { return visible(r) && r.cells.length > tb.c.loc; }).map(function (r) {
      var pdfCell = tb.c.pdf >= 0 ? r.cells[tb.c.pdf] : r;
      return {
        r: r, doc: txt(r.cells[tb.c.doc]), fecha: fechaDe(txt(r.cells[tb.c.fecha])), loc: (txt(r.cells[tb.c.loc]).match(/\d+/) || [''])[0],
        chk: r.querySelector('input[type=checkbox]'),
        listo: !!pdfCell.querySelector('.fa-download, [class*="download"]'),
        espera: !!pdfCell.querySelector('.fa-clock, .fa-clock-o, [class*="clock"], [class*="spin"]')
      };
    });
  }
  /* Queue PDF y Download Selected solo existen con algo marcado, y en ventanas angostas su texto va escondido:
     se buscan por el texto aunque no se vean (el clic funciona igual). */
  function link(re) {
    var xs = [].slice.call(document.querySelectorAll('a, button, input[type=button], input[type=submit]')).filter(function (a) { return re.test((a.textContent || a.value || '').replace(/\s+/g, ' ').trim()); });
    return xs.filter(visible)[0] || xs[0];
  }
  function masPaginas() {
    var n = [].slice.call(document.querySelectorAll('.paginate_button.next, a[aria-label*="Next" i], li.next, .pagination .next')).filter(visible)[0];
    return !!(n && !/disabled/.test(n.className + ' ' + (n.parentNode && n.parentNode.className)) && n.getAttribute('aria-disabled') !== 'true');
  }
  /* Si la tabla tiene "Show N entries", se pone el máximo para ver todo en una página. */
  function verTodo() {
    var s = [].slice.call(document.querySelectorAll('select')).filter(function (x) { return visible(x) && x.options.length > 1 && [].every.call(x.options, function (o) { return /^-?\d+$/.test(o.value); }); })[0];
    if (!s) return false;
    var best = [].slice.call(s.options).reduce(function (a, o) { var v = +o.value; return v < 0 ? o : (a && (+a.value < 0 || +a.value >= v) ? a : o); }, null);
    if (best && s.value !== best.value) { s.value = best.value; s.dispatchEvent(new Event('change', { bubbles: true })); return true; }
    return false;
  }

  /* ---------- panel ---------- */
  var box = document.createElement('div'); box.id = ID;
  box.innerHTML = '<style>#' + ID + '{position:fixed;z-index:2147483647;top:12px;right:12px;width:360px;max-height:86vh;overflow:auto;background:#111827;color:#F3F4F6;font:13px/1.4 system-ui,Segoe UI,sans-serif;border:1px solid #374151;border-radius:12px;box-shadow:0 12px 32px rgba(0,0,0,.45);padding:12px 14px}' +
    '#' + ID + ' b{color:#FCD34D}#' + ID + ' .h{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;font-size:14px;font-weight:700}' +
    '#' + ID + ' button{font:600 12px system-ui;border-radius:8px;border:1px solid #4B5563;background:#1F2937;color:#F3F4F6;padding:7px 10px;cursor:pointer}' +
    '#' + ID + ' button.p{background:#FCD34D;color:#111827;border-color:#FCD34D}#' + ID + ' button:disabled{opacity:.4;cursor:default}' +
    '#' + ID + ' input,#' + ID + ' select{font:13px system-ui;background:#0B1220;color:#F3F4F6;border:1px solid #4B5563;border-radius:6px;padding:4px 6px}' +
    '#' + ID + ' .f{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:6px 0}#' + ID + ' .m{color:#9CA3AF;font-size:12px}' +
    '#' + ID + ' .av{background:#422006;border:1px solid #92400E;color:#FDE68A;border-radius:8px;padding:6px 8px;margin:6px 0}' +
    '#' + ID + ' .ok{background:#052e16;border:1px solid #166534;color:#BBF7D0;border-radius:8px;padding:6px 8px;margin:6px 0}' +
    '#' + ID + ' .bar{height:6px;background:#374151;border-radius:3px;overflow:hidden;margin:6px 0}#' + ID + ' .bar i{display:block;height:100%;background:#FCD34D;width:0}' +
    '#' + ID + ' ul{margin:4px 0;padding-left:18px;max-height:180px;overflow:auto;color:#D1D5DB}</style>' +
    '<div class="h"><span>OC Retail Link · Rinze</span><button data-x title="Cerrar">✕</button></div>' +
    '<div class="f"><label>Fecha <input type="date" data-f></label><select data-modo><option value="d">Directas (sin 5406)</option><option value="c">Solo CEDI 5406</option><option value="t">Todas</option></select></div>' +
    '<div class="f"><button data-buscar>Buscar</button><button class="p" data-queue disabled>1 · Preparar PDF</button><button class="p" data-down disabled>2 · Descargar zip</button></div>' +
    '<div data-out class="m">Abre esta página en Retail Link › WebEDI › Inbound Documents y toca Buscar.</div>';
  document.body.appendChild(box);
  var $ = function (s) { return box.querySelector(s); };
  $('[data-f]').value = hoyISO();
  var sel = [], fase = '';
  var out = function (h) { $('[data-out]').innerHTML = h; };
  $('[data-x]').onclick = function () { clearInterval(window.__rzRlocT); box.remove(); };

  function elegir() {
    var fs = filas(); if (!fs) return null;
    var f = $('[data-f]').value, modo = $('[data-modo]').value;
    return fs.filter(function (x) { return x.fecha === f && x.doc && (modo === 't' || (modo === 'c' ? x.loc === CEDI : x.loc !== CEDI)); });
  }
  function marcar(docs) {
    var fs = filas(), n = 0, malos = 0;
    fs.forEach(function (x) {
      if (!x.chk) return;
      var quiero = docs.indexOf(x.doc) >= 0;
      if (x.chk.checked !== quiero) x.chk.click();
      if (x.chk.checked !== quiero) { x.chk.checked = quiero; x.chk.dispatchEvent(new Event('change', { bubbles: true })); }
      if (x.chk.checked) { n++; if (docs.indexOf(x.doc) < 0) malos++; }
    });
    return { n: n, malos: malos };
  }
  function lista(xs) {
    var tiendas = {}; xs.forEach(function (x) { tiendas[x.loc] = (tiendas[x.loc] || 0) + 1; });
    var ks = Object.keys(tiendas).sort(function (a, b) { return a - b; });
    return '<div class="m" style="margin:6px 0;max-height:150px;overflow:auto">Tiendas: ' + ks.map(function (k) { return k + (tiendas[k] > 1 ? ' (' + tiendas[k] + ')' : ''); }).join(', ') + '</div>';
  }
  function estado() {
    var docs = sel.map(function (x) { return x.doc; });
    var fs = (filas() || []).filter(function (x) { return docs.indexOf(x.doc) >= 0; });
    return { total: docs.length, vistos: fs.length, listos: fs.filter(function (x) { return x.listo && !x.espera; }).length };
  }

  $('[data-buscar]').onclick = function () {
    clearInterval(window.__rzRlocT); fase = '';
    if (!tabla()) { out('<div class="av">No encuentro la tabla de documentos. Abre <b>WebEDI › Inbound Documents</b> (buzón 46042) y vuelve a tocar Buscar.</div>'); return; }
    if (verTodo()) { out('Mostrando todas las filas…'); setTimeout(function () { $('[data-buscar]').onclick(); }, 2500); return; }
    sel = elegir() || [];
    var f = $('[data-f]').value, st = estado();
    var h = sel.length ? '<b>' + sel.length + '</b> OC del ' + dmy(f) + ' en ' + Object.keys(sel.reduce(function (a, x) { a[x.loc] = 1; return a; }, {})).length + ' ubicaciones.' + lista(sel)
      : '<div class="av">No hay OC del ' + dmy(f) + ' con ese filtro en lo que se ve. Si ya se archivaron, cambia el filtro de la página a <b>Status = Archive</b>.</div>';
    var todas = filas() || [], ult = todas[todas.length - 1];
    if (masPaginas() && ult && ult.fecha <= f) h += '<div class="av">La tabla tiene más páginas y puede haber OC del ' + dmy(f) + ' en la siguiente. Ordena por <b>Date</b> (más nuevo arriba) y vuelve a Buscar.</div>';
    else if (ult && ult.fecha === f) h += '<div class="av">La última fila de la tabla también es del ' + dmy(f) + ': puede haber más OC en la página siguiente. Ordena por <b>Date</b> (más nuevo arriba) o revisa la otra página.</div>';
    if (sel.length && st.listos === sel.length) h += '<div class="ok">Los PDF ya están listos: puedes descargar directo.</div>';
    out(h);
    $('[data-queue]').disabled = !sel.length;
    $('[data-down]').disabled = !(sel.length && st.listos === sel.length);
  };

  $('[data-queue]').onclick = function () {
    var docs = sel.map(function (x) { return x.doc; }), m = marcar(docs);
    if (m.n !== docs.length || m.malos) { out('<div class="av">Quedaron ' + m.n + ' marcadas de ' + docs.length + '. Revisa la tabla y vuelve a Buscar.</div>'); return; }
    var q = link(/^queue\s*pdf/i); if (!q) { out('<div class="av">No encuentro el botón <b>Queue PDF</b>.</div>'); return; }
    q.click(); fase = 'cola'; $('[data-queue]').disabled = true; $('[data-down]').disabled = true;
    var t0 = Date.now();
    out('Preparando PDF…<div class="bar"><i></i></div><span data-pr class="m"></span>');
    window.__rzRlocT = setInterval(function () {
      var st = estado(), seg = Math.round((Date.now() - t0) / 1000);
      var i = box.querySelector('.bar i'); if (i) i.style.width = Math.round(100 * st.listos / (st.total || 1)) + '%';
      var pr = box.querySelector('[data-pr]'); if (pr) pr.textContent = 'Listos ' + st.listos + ' de ' + st.total + ' · ' + seg + ' s' + (st.vistos < st.total ? ' · se ven ' + st.vistos : '');
      if (st.total && st.listos === st.total) { clearInterval(window.__rzRlocT); fase = 'listo'; $('[data-down]').disabled = false; out('<div class="ok">Los ' + st.total + ' PDF están listos. Toca <b>2 · Descargar zip</b>.</div>'); }
      if (seg > 600) { clearInterval(window.__rzRlocT); out('<div class="av">Pasaron 10 min y van ' + st.listos + ' de ' + st.total + '. Recarga la página y vuelve a abrir el favorito.</div>'); }
    }, 3000);
  };

  $('[data-down]').onclick = function () {
    var docs = sel.map(function (x) { return x.doc; }), m = marcar(docs);
    if (m.n !== docs.length || m.malos) { out('<div class="av">Quedaron ' + m.n + ' marcadas de ' + docs.length + '. Vuelve a Buscar.</div>'); return; }
    var d = link(/^download\s*selected/i); if (!d) { out('<div class="av">No encuentro el botón <b>Download Selected</b>.</div>'); return; }
    d.click();
    out('<div class="ok">Bajando <b>BulkDownload-….zip</b> con ' + docs.length + ' OC a tu carpeta Descargas.<br>Súbelo tal cual en <b>Centro de Control › Documentos</b>: une las OC por tienda y las guarda como OC Walmart D.</div>');
  };
  $('[data-buscar]').onclick();
})();
