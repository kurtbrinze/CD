// ═════════════ 8 · Reportes: qué pidió Walmart y qué se le envió a cada tienda ═════════════
// Fuentes: historial de envíos cerrados (lo pedido y lo decidido en Enviar), y las OC futuras del
// Control de OC que todavía no se cierran: lo pedido sale del PDF en «JMFB y PANISA OC Futuras» y lo
// decidido del sugerido ya armado (abierto en esta sesión o guardado como avance). Sin sugerido,
// «Enviado» queda en blanco. Las OC reemplazadas por otra (POD) no se cuentan para no sumar doble.
const RPT = { desde: '', hasta: '', tiendas: [], ocs: [], prov: '', vista: 'oc', datos: null, pdf: new Map(), cargando: false, qT: '', qO: '', tipo: (() => { try { return localStorage.getItem('cd.rptTipo') || 'item'; } catch (e) { return 'item'; } })() };
const RPT_PROV = { '1': 'Panisa 1 · 811', '2': 'Panisa 2 · 812' };
const rptDmy = ymd => ymd ? dmyOf(ymdDate(ymd)) : '';
const rptCorta = ymd => { const d = ymdDate(ymd); return String(d.getDate()).padStart(2, '0') + '/' + MESES_TXT[d.getMonth()]; };
const rptPc = v => v == null || !isFinite(v) ? '—' : (v * 100).toFixed(1) + '%';
const rptColFR = v => v == null ? 'var(--muted)' : v >= 0.95 ? 'var(--ok)' : v >= 0.85 ? 'var(--warn)' : 'var(--bad)';
function rptRangoInicial() {
  // Últimas 4 semanas Walmart (la actual y 3 anteriores); hasta: hoy o la OC futura más lejana.
  const hoy = todayYMD(), d = ymdDate(hoy), sab = addDays(hoy, -((d.getDay() + 1) % 7));
  return { desde: addDays(sab, -21), hasta: hoy };
}
function rptTienda(s) {
  const T = RPT.datos ? RPT.datos.tiendas : {};
  const t = T[String(s)] || {};
  return { s: Number(s), nombre: t.nombre || '', formato: t.formato || '' };
}
// Carpeta de OC Futuras → mapa OC → archivo (una sola pasada)
async function rptMapaPdf(pedir) {
  const rec = templates.find(t => t.kind === 'ocfuturas');
  if (!rec || !rec.handle) return { mapa: new Map(), falta: 'sin carpeta' };
  let p = await qPerm(rec.handle, 'read').catch(() => 'denied');
  if (p !== 'granted' && pedir) p = await rec.handle.requestPermission({ mode: 'read' }).catch(() => 'denied');
  if (p !== 'granted') return { mapa: new Map(), falta: 'sin permiso' };
  const mapa = new Map();
  const walk = async (h, depth) => {
    for await (const [nm, e] of h.entries()) {
      if (e.kind === 'file' && /\.pdf$/i.test(nm)) { const oc = OC_DE_NOMBRE(nm); if (oc && !mapa.has(oc)) mapa.set(oc, e); }
      else if (e.kind === 'directory' && depth < 2) await walk(e, depth + 1);
    }
  };
  try { await walk(rec.handle, 0); } catch (e) { return { mapa, falta: 'error' }; }
  return { mapa, falta: '' };
}
async function rptLineasPdf(oc, fh, items) {
  const file = await fh.getFile(), k = oc + '|' + file.lastModified + '|' + file.size;
  if (RPT.pdf.has(k)) return RPT.pdf.get(k);
  const w = await ingresoHelper();
  const info = await w.getPdfOcFull(new Uint8Array(await file.arrayBuffer()), w.eval('browserIo'));
  const out = [];
  (info && info.lineas || []).forEach(ln => {
    const inf = items.get(String(ln.item)); const clave = inf ? inf.clave : String(ln.item);
    (ln.pares || []).forEach(([s, q]) => { if (q > 0) out.push({ tienda: Number(s), item: Number(ln.item), clave, ped: q }); });
  });
  RPT.pdf.set(k, out);
  return out;
}
// Lo decidido de una OC sin cerrar: el sugerido abierto en esta sesión o el guardado (envio-fijo)
async function rptDecidido(oc) {
  const x = (env.results || []).find(r => !r.error && r.wbk && String(r.wbk.form.oc || '') === oc && r.res);
  if (x) { const m = new Map(); x.res.rows.forEach(z => { const k = String(z.r.A).replace(/\.0+$/, '') + '|' + String(z.r.E).trim(); m.set(k, (m.get(k) || 0) + envOf(x, z)); }); return { m, de: 'sugerido abierto' }; }
  const f = await DB.get('envio-fijo:' + oc).catch(() => null);
  if (f && f.rows) return { m: new Map(Object.entries(f.rows).map(([k, v]) => [k, Number(v) || 0])), de: 'sugerido guardado' };
  return null;
}
async function rptCargar(pedir) {
  RPT.cargando = true; rptPintar();
  const avisos = [];
  const hist = await histAll(); try { await ctrlLoad(); } catch (e) {}
  const items = await itemsMaestro();
  const tiendas = lsJson('rz.tiendasWM', {});
  const lineas = [], ocs = new Map();
  // 1) Cerradas (historial)
  Object.values(hist).forEach(h => {
    if (!h.fecha || h.reemplazadaPor) return;
    const oc = String(h.oc), suf = String(h.suf || VENDOR_SUFFIX[String(h.vendor)] || '');
    let P = 0, E = 0, ok = 0; const ts = new Set();
    h.filas.forEach(f => { const ped = Number(f[3]) || 0, en = Number(f[4]) || 0; if (!(ped > 0) && !(en > 0)) return;
      lineas.push({ oc, fecha: h.fecha, suf, tienda: Number(f[0]), item: Number(f[1]), clave: String(f[2]), ped, env: en, estado: 'cerrada' });
      P += ped; E += en; ok += Math.min(ped, en); ts.add(Number(f[0])); });
    ocs.set(oc, { oc, fecha: h.fecha, suf, estado: 'cerrada', ped: P, env: E, ok, tiendas: ts.size, cita: h.cita || '' });
  });
  // 2) Futuras del Control de OC sin cerrar
  const hoy = todayYMD();
  const pend = ((ctrl.data && ctrl.data.rows) || []).filter(r => r.oc && r.fecha && r.fecha >= addDays(hoy, -3) && !hist[String(r.oc)] && !ocAnulada(r.oc));
  if (pend.length) {
    const { mapa, falta } = await rptMapaPdf(pedir);
    if (falta === 'sin permiso') avisos.push('Para leer lo que piden las OC futuras hace falta dar acceso a la carpeta de OC Futuras (botón «Actualizar»).');
    else if (falta === 'sin carpeta') avisos.push('Vincula la carpeta de OC Futuras en Inicio para ver lo que piden las OC futuras.');
    for (const r of pend) {
      const oc = String(r.oc), suf = VENDOR_SUFFIX[String(r.vendor)] || (String(r.prov || '').match(/\d$/) || [''])[0];
      const fh = mapa.get(oc);
      let ls = [];
      if (fh) { try { ls = await rptLineasPdf(oc, fh, items); } catch (e) { avisos.push('No pude leer el PDF de la OC ' + oc + '.'); } }
      const dec = ls.length ? await rptDecidido(oc) : null;
      let P = 0, E = 0, ok = 0; const ts = new Set();
      ls.forEach(l => {
        const v = dec ? (dec.m.get(l.tienda + '|' + l.clave) ?? null) : null;
        lineas.push({ oc, fecha: r.fecha, suf, tienda: l.tienda, item: l.item, clave: l.clave, ped: l.ped, env: v, estado: dec ? 'sugerido' : 'pendiente' });
        P += l.ped; if (v != null) { E += v; ok += Math.min(l.ped, v); } ts.add(l.tienda);
      });
      ocs.set(oc, { oc, fecha: r.fecha, suf, estado: ls.length ? (dec ? 'sugerido' : 'pendiente') : 'sinpdf', ped: ls.length ? P : (Number(r.uni) || 0), env: dec ? E : null, ok: dec ? ok : null, tiendas: ts.size, cita: r.cita || '', de: dec ? dec.de : '' });
    }
  }
  const futMax = [...ocs.values()].filter(o => o.estado !== 'cerrada').reduce((m, o) => o.fecha > m ? o.fecha : m, '');
  RPT.datos = { lineas, ocs, tiendas, items, avisos, futMax, at: Date.now() };
  if (!RPT.desde) { const r = rptRangoInicial(); RPT.desde = r.desde; RPT.hasta = futMax && futMax > r.hasta ? futMax : r.hasta; }
  RPT.cargando = false;
  rptPintar();
}
function rptFiltradas() {
  const D = RPT.datos; if (!D) return [];
  const ts = new Set(RPT.tiendas.map(Number)), os = new Set(RPT.ocs);
  return D.lineas.filter(l => (!RPT.desde || l.fecha >= RPT.desde) && (!RPT.hasta || l.fecha <= RPT.hasta) && (!RPT.prov || l.suf === RPT.prov) && (!ts.size || ts.has(l.tienda)) && (!os.size || os.has(l.oc)));
}
function rptOCsFiltradas(L) {
  const D = RPT.datos, por = new Map();
  L.forEach(l => { const o = por.get(l.oc) || { ...D.ocs.get(l.oc), ped: 0, env: null, ok: 0, okP: 0, ts: new Set() }; o.ped += l.ped; o.ts.add(l.tienda); if (l.env != null) { o.env = (o.env || 0) + l.env; o.ok += Math.min(l.ped, l.env); o.okP += l.ped; } por.set(l.oc, o); });
  // OC futuras sin PDF: sólo cuando no se filtra por tienda
  if (!RPT.tiendas.length) D.ocs.forEach(o => { if (o.estado === 'sinpdf' && !por.has(o.oc) && (!RPT.desde || o.fecha >= RPT.desde) && (!RPT.hasta || o.fecha <= RPT.hasta) && (!RPT.prov || o.suf === RPT.prov) && (!RPT.ocs.length || RPT.ocs.includes(o.oc))) por.set(o.oc, { ...o, ts: new Set(), okP: 0, ok: 0 }); });
  return [...por.values()].sort((a, b) => a.fecha.localeCompare(b.fecha) || a.oc.localeCompare(b.oc));
}
const RPT_EST = { cerrada: ['Cerrada', 'var(--ok)'], sugerido: ['Con sugerido', 'var(--warn)'], pendiente: ['Pendiente · sin sugerido', 'var(--muted)'], sinpdf: ['Pendiente · sin PDF', 'var(--muted)'] };
function rptKpis(L, O) {
  const k = { ped: 0, env: 0, ok: 0, okP: 0, no: 0, p: { 1: [0, 0], 2: [0, 0] }, fechas: new Set(), tiendas: new Set(), futOC: 0, futU: 0 };
  L.forEach(l => { k.ped += l.ped; k.fechas.add(l.fecha); k.tiendas.add(l.tienda); const pp = k.p[l.suf]; if (pp) pp[0] += l.ped;
    if (l.env != null) { k.env += l.env; k.ok += Math.min(l.ped, l.env); k.okP += l.ped; k.no += Math.max(0, l.ped - l.env); if (pp) pp[1] += l.env; } });
  O.forEach(o => { if (o.estado !== 'cerrada') { k.futOC++; k.futU += o.ped || 0; } });
  k.fr = k.okP ? k.ok / k.okP : null;
  return k;
}
// ── Gráficas (SVG con colores fijos para que la imagen compartida se vea igual) ──
function rptColores() {
  const cs = getComputedStyle(document.body);
  return { tx: cs.color || '#E5E7EB', mu: (cs.getPropertyValue('--muted') || '#9CA3AF').trim(), line: (cs.getPropertyValue('--line') || '#262A32').trim(), bg: (cs.getPropertyValue('--card') || '#16191E').trim(),
    ped: '#85B7EB', env: '#378ADD', ok: '#4ADE80', warn: '#FBBF24', bad: '#F87171' };
}
const rptFRc = (C, v) => v == null ? C.mu : v >= 0.95 ? C.ok : v >= 0.85 ? C.warn : C.bad;
function rptGrafFechas(L, ancho) {
  const C = rptColores(), por = new Map();
  L.forEach(l => { const f = por.get(l.fecha) || { ped: 0, env: 0, ok: 0, okP: 0, dec: false }; f.ped += l.ped; if (l.env != null) { f.env += l.env; f.ok += Math.min(l.ped, l.env); f.okP += l.ped; f.dec = true; } por.set(l.fecha, f); });
  const fs = [...por.keys()].sort(); if (!fs.length) return '';
  const W = Math.max(520, Math.round(ancho || 900)), H = 290, pl = 46, pr = 12, pt = 26, pb = 46, iw = W - pl - pr, ih = H - pt - pb;
  const max = Math.max(1, ...fs.map(f => Math.max(por.get(f).ped, por.get(f).env)));
  const paso = Math.pow(10, Math.floor(Math.log10(max))), top = Math.ceil(max / paso) * paso;
  const g = iw / fs.length, bw = Math.max(3, Math.min(22, g * 0.34)), y = v => pt + ih - v / top * ih;
  const hoy = todayYMD(); let s = '';
  for (let i = 0; i <= 4; i++) { const v = top * i / 4, yy = y(v); s += '<line x1="' + pl + '" x2="' + (W - pr) + '" y1="' + yy + '" y2="' + yy + '" stroke="' + C.line + '" stroke-width="1"/><text x="' + (pl - 6) + '" y="' + (yy + 4) + '" text-anchor="end" font-size="10" fill="' + C.mu + '">' + nf(Math.round(v)) + '</text>'; }
  const iFut = fs.findIndex(f => f > hoy);
  if (iFut >= 0) { const xf = pl + iFut * g; s += '<rect x="' + xf + '" y="' + pt + '" width="' + (W - pr - xf) + '" height="' + ih + '" fill="' + C.warn + '" opacity=".07"/><line x1="' + xf + '" x2="' + xf + '" y1="' + (pt - 8) + '" y2="' + (pt + ih) + '" stroke="' + C.warn + '" stroke-dasharray="4 3"/>' + (W - pr - xf > 190 ? '<text x="' + (xf + 5) + '" y="' + (pt - 12) + '" font-size="10.5" fill="' + C.warn + '">OC futuras pendientes de entrega →</text>' : '<text x="' + (W - pr) + '" y="' + (pt - 12) + '" font-size="10.5" text-anchor="end" fill="' + C.warn + '">← OC futuras pendientes</text>'); }
  const rot = fs.length > 16;
  fs.forEach((f, i) => {
    const d = por.get(f), cx = pl + g * i + g / 2, fut = f > hoy;
    s += '<rect x="' + (cx - bw - 1) + '" y="' + y(d.ped) + '" width="' + bw + '" height="' + (pt + ih - y(d.ped)) + '" rx="2" fill="' + C.ped + '"' + (fut ? ' opacity=".55"' : '') + '><title>' + rptDmy(f) + ' · pedido ' + nf(d.ped) + '</title></rect>';
    if (d.dec) s += '<rect x="' + (cx + 1) + '" y="' + y(d.env) + '" width="' + bw + '" height="' + (pt + ih - y(d.env)) + '" rx="2" fill="' + C.env + '"' + (fut ? ' opacity=".6"' : '') + '><title>' + rptDmy(f) + ' · enviado ' + nf(d.env) + '</title></rect>';
    const fr = d.okP ? d.ok / d.okP : null;
    if (fr != null && g >= 18) s += '<text x="' + cx + '" y="' + (y(Math.max(d.ped, d.env)) - 4) + '" text-anchor="middle" font-size="' + (g < 30 ? 8.5 : 10) + '" fill="' + rptFRc(C, fr) + '">' + Math.round(fr * 100) + '%</text>';
    const ly = pt + ih + 14;
    s += rot ? '<text x="' + cx + '" y="' + ly + '" font-size="9.5" fill="' + C.mu + '" text-anchor="end" transform="rotate(-45 ' + cx + ' ' + ly + ')">' + rptCorta(f) + '</text>' : '<text x="' + cx + '" y="' + ly + '" font-size="10" fill="' + C.mu + '" text-anchor="middle">' + rptCorta(f) + '</text>';
  });
  s += '<g font-size="10.5" fill="' + C.tx + '"><rect x="' + pl + '" y="6" width="10" height="10" rx="2" fill="' + C.ped + '"/><text x="' + (pl + 14) + '" y="15">Pedido Walmart</text><rect x="' + (pl + 110) + '" y="6" width="10" height="10" rx="2" fill="' + C.env + '"/><text x="' + (pl + 124) + '" y="15">Enviado</text><text x="' + (pl + 180) + '" y="15" fill="' + C.mu + '">% = fill rate</text></g>';
  return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="Pedido contra enviado por fecha de entrega" style="display:block">' + s + '</svg>';
}
function rptGrafBarras(filas, titulo, ancho) {
  // filas: [{etq, fr, okP}] ordenadas; barras horizontales de fill rate
  const C = rptColores(); if (!filas.length) return '';
  const W = Math.max(360, Math.round(ancho || 430)), fh = 20, pl = 150, pr = 48, pt = 6, H = pt + filas.length * fh + 18, iw = W - pl - pr;
  let s = '';
  [0, 0.5, 1].forEach(v => { const x = pl + v * iw; s += '<line x1="' + x + '" x2="' + x + '" y1="' + pt + '" y2="' + (H - 16) + '" stroke="' + C.line + '"/><text x="' + x + '" y="' + (H - 4) + '" font-size="9.5" text-anchor="middle" fill="' + C.mu + '">' + (v * 100) + '%</text>'; });
  const xm = pl + 0.95 * iw; s += '<line x1="' + xm + '" x2="' + xm + '" y1="' + pt + '" y2="' + (H - 16) + '" stroke="' + C.ok + '" stroke-dasharray="3 3"/>';
  filas.forEach((f, i) => { const yy = pt + i * fh, w = Math.max(1, (f.fr || 0) * iw), c = rptFRc(C, f.fr);
    s += '<text x="' + (pl - 6) + '" y="' + (yy + 13) + '" font-size="10.5" text-anchor="end" fill="' + C.tx + '">' + esc(f.etq) + '</text><rect x="' + pl + '" y="' + (yy + 3) + '" width="' + w + '" height="' + (fh - 7) + '" rx="2" fill="' + c + '"><title>' + esc(f.etq) + ' · ' + rptPc(f.fr) + ' · pedido ' + nf(f.okP) + '</title></rect><text x="' + (pl + w + 5) + '" y="' + (yy + 13) + '" font-size="10" fill="' + C.tx + '">' + rptPc(f.fr) + '</text>'; });
  return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="' + esc(titulo) + '" style="display:block">' + s + '</svg>';
}
function rptFRpor(L, key) {
  const m = new Map(); L.forEach(l => { if (l.env == null) return; const k = key(l), o = m.get(k) || { ok: 0, okP: 0 }; o.ok += Math.min(l.ped, l.env); o.okP += l.ped; m.set(k, o); });
  return m;
}
async function rptCompartir(svg, nombre) {
  if (!svg) return;
  const C = rptColores(), vb = svg.viewBox.baseVal, k = 2, cv = document.createElement('canvas');
  cv.width = vb.width * k; cv.height = vb.height * k + 40 * k;
  const ctx = cv.getContext('2d'); ctx.fillStyle = C.bg || '#16191E'; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.fillStyle = C.tx; ctx.font = (600 * 1) + ' ' + (15 * k) + 'px system-ui,sans-serif'; ctx.fillText(nombre, 12 * k, 25 * k);
  const clon = svg.cloneNode(true); clon.setAttribute('width', vb.width); clon.setAttribute('height', vb.height);
  const img = new Image(), url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clon)], { type: 'image/svg+xml' }));
  await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = url; });
  ctx.drawImage(img, 0, 40 * k, vb.width * k, vb.height * k); URL.revokeObjectURL(url);
  const blob = await new Promise(ok => cv.toBlob(ok, 'image/png')), file = new File([blob], nombre.replace(/[\\/:*?"<>|]/g, '-') + '.png', { type: 'image/png' });
  try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: nombre }); return; } } catch (e) { if (e.name === 'AbortError') return; }
  try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); toast('Gráfica copiada: pégala en WhatsApp con Ctrl+V.'); return; } catch (e) {}
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  toast('Gráfica descargada: ' + file.name);
}
// ── Pantalla ──
const RPT_ICO_SH = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/></svg>';
// ═════════════ Resumen por OC e item ═════════════
// Próximas: las OC de hoy en adelante. Historial: cualquier día de entrega hacia atrás.
// OC cerrada → pedido contra enviado; OC por calcular → lo que pidió Walmart contra el promedio de las 4 semanas
// anteriores (mismo día y proveedor). Se ve UN día de entrega a la vez: se elige en la franja de días (sel: '' = la
// entrega de hoy o, si hoy no hay, la siguiente; 'todos' = comparación de las próximas). Parrillas y QQ salen de DB › Rendimientos y se calculan sobre lo pedido.
const RIO = { modo: 'prox', sel: '', dia: '', fmt: '', oc: '' };
const RIO_REND = { SR16: 'S16' };   // se produce como otra clave
const rioDiaL = ymd => ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'][ymdDate(ymd).getDay()];
const rioDia = ymd => rioDiaL(ymd).slice(0, 3) + ' ' + rptCorta(ymd);
const rioQQ = (c, u) => { let r = null; try { r = window.RZRend && RZRend.rend(RIO_REND[c] || c); } catch (e) {} return r ? Math.ceil(u / r * 2 - 1e-9) / 2 : null; };
const rioParr = (c, u) => { const b = uxpDe(c); return b ? Math.ceil(u / b - 1e-9) : null; };
const rioN1 = v => v == null ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const rioFmt = s => !RIO.fmt || (s && rptTienda(s).formato === RIO.fmt);
// Líneas por OC. Si todavía no se puede leer el PDF de una OC futura, usa lo que leyó Documentos (sin tiendas).
function rioLineas() {
  const D = RPT.datos; if (D._rio) return D._rio;
  const m = new Map(); D.ocs.forEach((o, k) => m.set(k, { ...o, L: [] }));
  D.lineas.forEach(l => { const o = m.get(l.oc); if (o) o.L.push(l); });
  const doc = (lsJson('rz.ocWM.CD', {}) || {}).ocs || {};
  m.forEach(o => { const x = doc[o.oc]; if (o.L.length || !x) return;
    o.L = (x.items || []).map(([i, u]) => ({ oc: o.oc, fecha: o.fecha, suf: o.suf, tienda: 0, item: Number(i), clave: (D.items.get(String(i).replace(/^0+/, '')) || {}).clave || String(i), ped: Number(u) || 0, env: null })); });
  return (D._rio = m);
}
function rioItems(ocs) {
  const m = new Map();
  ocs.forEach(o => o.L.forEach(l => { if (!rioFmt(l.tienda)) return;
    const r = m.get(l.item) || { item: l.item, clave: l.clave, ped: 0, env: 0, ok: 0, ts: new Set(), por: {} }; m.set(l.item, r);
    r.ped += l.ped; r.por[o.oc] = (r.por[o.oc] || 0) + l.ped; if (l.tienda) r.ts.add(l.tienda); if (l.env != null) { r.env += l.env; r.ok += Math.min(l.ped, l.env); } }));
  return [...m.values()].sort((a, b) => b.ped - a.ped || a.item - b.item);
}
function rioProm(fecha, suf) {
  const T = [...rioLineas().values()], m = new Map(); let n = 0;
  [7, 14, 21, 28].forEach(k => { const d = addDays(fecha, -k), os = T.filter(o => o.fecha === d && o.suf === suf && o.L.length); if (!os.length) return; n++; rioItems(os).forEach(r => m.set(r.item, (m.get(r.item) || 0) + r.ped)); });
  if (n) m.forEach((v, k) => m.set(k, v / n));
  return { n, m };
}
const rioVar = (a, p) => { if (p == null || !Math.round(p)) return '—'; const v = Math.round((a / p - 1) * 100); return '<span style="color:' + (v < 0 ? 'var(--bad)' : v > 0 ? 'var(--ok)' : 'inherit') + '">' + (v > 0 ? '+' : '') + v + '%</span>'; };
const rioFR = (ok, p) => p ? '<span style="color:' + rptColFR(ok / p) + '">' + rptPc(ok / p) + '</span>' : '—';
const rioDif = d => '<span' + (d < 0 ? ' style="color:var(--bad)"' : '') + '>' + nf(d) + '</span>';
const rioSum = (R, f) => R.reduce((a, r) => a + (f(r) || 0), 0);
const rioShare = (id, tit, sub) => '<button class="rpt-sh" data-rio-img="' + id + '" data-tit="' + esc(tit) + '" data-sub="' + esc(sub) + '" title="Compartir como imagen" aria-label="Compartir ' + esc(tit) + ' como imagen">' + RPT_ICO_SH + '</button>';
function rioTabla(cab, filas, tot) {
  const td = (x, i, t) => '<' + t + (cab[i][1] ? ' class="n"' : '') + '>' + x + '</' + t + '>';
  return '<div class="envtab"><table><thead><tr>' + cab.map((c, i) => td(c[0], i, 'th')).join('') + '</tr></thead><tbody>' + filas.map(f => '<tr>' + f.map((x, i) => td(x, i, 'td')).join('') + '</tr>').join('') + '</tbody><tfoot><tr class="rio-tot">' + tot.map((x, i) => td('<b>' + x + '</b>', i, 'td')).join('') + '</tr></tfoot></table></div>';
}
function rioTarjetaOC(o, solo) {
  const R = rioItems([o]), cerrada = o.estado === 'cerrada', id = 'rio-' + o.oc, tit = 'OC ' + o.oc + ' · ' + (RPT_PROV[o.suf] || 'CEDI') + ' · ' + rioDia(o.fecha);
  const ts = new Set(); o.L.forEach(l => { if (l.tienda && rioFmt(l.tienda)) ts.add(l.tienda); });
  const P = rioSum(R, r => r.ped), E = rioSum(R, r => r.env), K = rioSum(R, r => r.ok);
  const sub = [ts.size ? nf(ts.size) + (ts.size === 1 ? ' tienda' : ' tiendas') : '', o.cita ? 'cita ' + o.cita : '', cerrada ? 'pedido contra enviado' : 'lo que pidió Walmart', RIO.fmt].filter(Boolean).join(' · ');
  let h = '<div class="mcard rio-c" id="' + id + '"><div class="rpt-gh"><div><h2>OC ' + esc(o.oc) + ' · ' + (RPT_PROV[o.suf] || '') + '</h2><p class="sub" style="margin:2px 0 0"><span style="color:' + (cerrada ? 'var(--ok)' : 'var(--warn)') + '">' + (cerrada ? 'Cerrada' : 'Por calcular') + '</span> · ' + esc(sub) + '</p></div>' + (R.length ? rioShare(id, tit, sub) : '') + '</div>';
  if (!R.length) return h + '<p class="sub">' + (o.L.length ? 'Sin líneas de ese formato' + (o.L.some(l => !l.tienda) ? ': esta OC todavía no trae el detalle por tienda.' : '.') : 'No tengo el detalle por item de esta OC (' + nf(o.ped || 0) + ' unidades según el Control de OC). Da acceso a la carpeta de OC Futuras con «Actualizar» o sube el PDF en Documentos.') + '</p></div>';
  const it = r => '<a href="#" class="rio-it" data-rio-det="' + esc(o.oc) + '|' + r.item + '" title="Ver tiendas">' + r.item + '</a>', q = r => rioQQ(r.clave, r.ped), p = r => rioParr(r.clave, r.ped);
  const fin = r => [p(r) == null ? '—' : nf(p(r)), '<b>' + rioN1(q(r)) + '</b>'], finT = [nf(rioSum(R, p)), rioN1(rioSum(R, q))], ti = r => r.ts.size ? nf(r.ts.size) : '—';
  if (cerrada) h += rioTabla([['Item'], ['Clave'], ['Tiendas', 1], ['Pedido', 1], ['Enviado', 1], ['Dif.', 1], ['Fill rate', 1], ['Parrillas', 1], ['QQ', 1]],
    R.map(r => [it(r), '<b>' + esc(r.clave) + '</b>', ti(r), nf(r.ped), '<b>' + nf(r.env) + '</b>', rioDif(r.env - r.ped), rioFR(r.ok, r.ped)].concat(fin(r))), ['TOTAL', '', nf(ts.size), nf(P), nf(E), rioDif(E - P), rioFR(K, P)].concat(finT));
  else {
    const M = solo ? rioProm(o.fecha, o.suf) : { n: 0, m: new Map() }, pr = r => M.n ? M.m.get(r.item) || 0 : null, PT = M.n ? [...M.m.values()].reduce((a, v) => a + v, 0) : null;
    h += rioTabla([['Item'], ['Clave'], ['Tiendas', 1], ['Pedido', 1], ['Prom. ' + (M.n || 4) + ' sem', 1], ['Var.', 1], ['Parrillas', 1], ['QQ', 1]],
      R.map(r => [it(r), '<b>' + esc(r.clave) + '</b>', ti(r), '<b>' + nf(r.ped) + '</b>', pr(r) == null ? '—' : nf(Math.round(pr(r))), rioVar(r.ped, pr(r))].concat(fin(r))), ['TOTAL', '', ts.size ? nf(ts.size) : '—', nf(P), PT == null ? '—' : nf(Math.round(PT)), rioVar(P, PT)].concat(finT));
    if (M.n) { const no = [...M.m.entries()].filter(([k, v]) => Math.round(v) > 0 && !R.some(r => r.item === k)).map(([k]) => (RPT.datos.items.get(String(k)) || {}).clave || k); if (no.length) h += '<p class="sub" style="margin:8px 0 0">Suele pedir y hoy no viene en esta OC: ' + esc(no.join(', ')) + '. Su promedio sí está en el total.</p>'; }
    if (!solo) h += '<p class="sub" style="margin:8px 0 0">Ese día hay más de una OC de este proveedor: la comparación contra el promedio está en el total del día.</p>';
  }
  return h + '</div>';
}
function rioTarjetaDia(f, O) {
  const R0 = rioItems(O), m = new Map();
  R0.forEach(r => { const a = m.get(r.clave) || { clave: r.clave, ped: 0, env: 0, ok: 0, por: {} }; m.set(r.clave, a); a.ped += r.ped; a.env += r.env; a.ok += r.ok; Object.entries(r.por).forEach(([k, v]) => { a.por[k] = (a.por[k] || 0) + v; }); });
  const R = [...m.values()].sort((a, b) => b.ped - a.ped), todas = O.every(o => o.estado === 'cerrada'), id = 'rio-d' + f, P = rioSum(R, r => r.ped), E = rioSum(R, r => r.env), K = rioSum(R, r => r.ok);
  const q = r => rioQQ(r.clave, r.ped), p = r => rioParr(r.clave, r.ped), tit = 'Total del día · ' + rioDia(f), sub = O.length + ' OC' + (RIO.fmt ? ' · ' + RIO.fmt : '');
  if (!R.length) return '';
  // Por calcular: contra el promedio del día, sumando los proveedores que traen OC.
  const M = new Map(); let ns = 0, conP = !todas;
  if (!todas) [...new Set(O.map(o => o.suf))].forEach(sf => { const x = rioProm(f, sf); if (!x.n) conP = false; ns = Math.max(ns, x.n); x.m.forEach((v, k) => { const l = R0.find(y => y.item === k), c = l ? l.clave : (RPT.datos.items.get(String(k)) || {}).clave || String(k); M.set(c, (M.get(c) || 0) + v); }); });
  if (conP) M.forEach((v, c) => { if (Math.round(v) > 0 && !R.some(y => y.clave === c)) R.push({ clave: c, ped: 0, env: 0, ok: 0, por: {} }); });
  const pr = r => conP ? M.get(r.clave) || 0 : null, PT = conP ? [...M.values()].reduce((a, v) => a + v, 0) : null;
  const cab = [['Clave']].concat(O.map(o => ['OC ' + String(o.oc).slice(-3) + (o.suf ? ' · P' + o.suf : ''), 1]), [['Pedido', 1]], todas ? [['Enviado', 1], ['Dif.', 1], ['Fill rate', 1]] : [['Prom. ' + (ns || 4) + ' sem', 1], ['Var.', 1]], [['Parrillas', 1], ['QQ', 1]]);
  return '<div class="mcard rio-t" id="' + id + '"><div class="rpt-gh"><div><h2>' + tit + '</h2><p class="sub" style="margin:2px 0 0">' + esc(sub) + ' sumadas por clave. Parrillas y QQ se redondean sobre la suma.</p></div>' + rioShare(id, tit, sub) + '</div>' +
    rioTabla(cab, R.map(r => ['<b>' + esc(r.clave) + '</b>'].concat(O.map(o => r.por[o.oc] ? nf(r.por[o.oc]) : '–'), ['<b>' + nf(r.ped) + '</b>'], todas ? [nf(r.env), rioDif(r.env - r.ped), rioFR(r.ok, r.ped)] : [pr(r) == null ? '—' : nf(Math.round(pr(r))), rioVar(r.ped, pr(r))], [p(r) == null ? '—' : nf(p(r)), '<b>' + rioN1(q(r)) + '</b>'])),
      ['TOTAL'].concat(O.map(o => nf(rioSum(R, r => r.por[o.oc]))), [nf(P)], todas ? [nf(E), rioDif(E - P), rioFR(K, P)] : [PT == null ? '—' : nf(Math.round(PT)), rioVar(P, PT)], [nf(rioSum(R, p)), rioN1(rioSum(R, q))])) + '</div>';
}
function rioFechasHist() { const hoy = todayYMD(); return [...new Set([...rioLineas().values()].map(o => o.fecha).filter(f => f && f < hoy))].sort(); }
// Próximas: de hoy a la última OC, con los días sin entrega a la vista. Historial: siete entregas alrededor de la elegida.
function rioFranja(T, hoy, H) {
  const hist = RIO.modo === 'hist'; let F;
  if (hist) { const i = Math.max(0, H.indexOf(RIO.dia)), a = Math.max(0, Math.min(i - 3, H.length - 7)); F = H.slice(a, a + 7); }
  else { const E = [...new Set(T.map(o => o.fecha).filter(f => f >= hoy))].sort(); F = [hoy]; if (E.length) for (let f = addDays(hoy, 1), n = 0; f <= E[E.length - 1]; f = addDays(f, 1), n++) if (E.includes(f) || n < 10) F.push(f); }
  const act = hist ? RIO.dia : RIO.sel, uQ = os => { const m = new Map(); rioItems(os).forEach(r => m.set(r.clave, (m.get(r.clave) || 0) + r.ped)); const V = [...m.entries()]; return [V.reduce((a, [, u]) => a + u, 0), V.reduce((a, [c, u]) => a + (rioQQ(c, u) || 0), 0)]; };
  const dif = f => Math.round((ymdDate(f) - ymdDate(hoy)) / 864e5), rel = f => { const n = dif(f); return n === 0 ? 'Hoy' : n === 1 ? 'Mañana' : n === -1 ? 'Ayer' : n > 0 ? 'En ' + n + ' días' : 'Hace ' + -n + ' días'; };
  const btn = f => {
    const os = T.filter(o => o.fecha === f), cab = '<small>' + rel(f) + '</small><b>' + rioDia(f) + '</b>';
    if (!os.length) return '<div class="rio-d rio-d0">' + cab + '<small>No hay entrega</small></div>';
    const c = os.filter(o => o.estado === 'cerrada').length, sc = !hist && os.some(o => o.estado !== 'cerrada' && !o.cita), [u, q] = uQ(os);
    return '<button class="rio-d' + (f === act ? ' on' : '') + '" data-rio-sel="' + f + '" aria-pressed="' + (f === act) + '">' + cab + '<small>' + nf(u) + ' u · ' + rioN1(q) + ' QQ</small><small><i style="color:' + (c === os.length ? 'var(--ok)' : 'var(--warn)') + '">' + (c === os.length ? 'Cerrada' : c ? c + ' de ' + os.length + ' cerradas' : 'Por calcular') + '</i>' + (sc ? ' · <i style="color:var(--bad)">sin cita</i>' : '') + '</small></button>';
  };
  const nd = F.filter(f => T.some(o => o.fecha === f)).length;
  return '<div class="rio-dias" role="group" aria-label="Día de entrega">' + F.map(btn).join('') + (!hist && nd > 1 ? '<button class="rio-d' + (act === 'todos' ? ' on' : '') + '" data-rio-sel="todos" aria-pressed="' + (act === 'todos') + '"><small>Comparar</small><b>Todos</b><small>' + nd + ' entregas</small></button>' : '') + '</div>';
}
// Todos: lo pedido por clave en cada entrega. Parrillas y QQ suman lo redondeado de cada día.
function rioTarjetaTodos(porDia) {
  const m = new Map();
  porDia.forEach(x => { const d = new Map(); rioItems(x.O).forEach(r => d.set(r.clave, (d.get(r.clave) || 0) + r.ped)); d.forEach((u, c) => { const a = m.get(c) || { clave: c, ped: 0, p: 0, q: 0, por: {} }; m.set(c, a); a.por[x.f] = u; a.ped += u; a.p += rioParr(c, u) || 0; a.q += rioQQ(c, u) || 0; }); });
  const R = [...m.values()].sort((a, b) => b.ped - a.ped), tit = 'Próximas entregas · pedido por clave', sub = porDia.length + ' entregas' + (RIO.fmt ? ' · ' + RIO.fmt : ''); if (!R.length) return '';
  return '<div class="mcard rio-t" id="rio-todos"><div class="rpt-gh"><div><h2>' + tit + '</h2><p class="sub" style="margin:2px 0 0">' + esc(sub) + '. Elige un día arriba para ver sus OC.</p></div>' + rioShare('rio-todos', tit, sub) + '</div>' +
    rioTabla([['Clave']].concat(porDia.map(x => [rioDia(x.f), 1]), [['Total', 1], ['Parrillas', 1], ['QQ', 1]]), R.map(r => ['<b>' + esc(r.clave) + '</b>'].concat(porDia.map(x => r.por[x.f] ? nf(r.por[x.f]) : '–'), ['<b>' + nf(r.ped) + '</b>', r.p ? nf(r.p) : '—', '<b>' + (r.q ? rioN1(r.q) : '—') + '</b>'])),
      ['TOTAL'].concat(porDia.map(x => nf(rioSum(R, r => r.por[x.f]))), [nf(rioSum(R, r => r.ped)), nf(rioSum(R, r => r.p)), rioN1(rioSum(R, r => r.q))])) + '</div>';
}
function rioHTML() {
  const D = RPT.datos, T = [...rioLineas().values()], hoy = todayYMD(), H = rioFechasHist();
  if (RIO.modo === 'hist' && !H.includes(RIO.dia)) RIO.dia = H[H.length - 1] || '';
  const prox = [...new Set(T.map(o => o.fecha).filter(f => f >= hoy))].sort(), hist = RIO.modo === 'hist';
  if (!hist && RIO.sel !== 'todos' && !prox.includes(RIO.sel)) RIO.sel = prox[0] || '';
  const todos = !hist && RIO.sel === 'todos', dias = hist ? (RIO.dia ? [RIO.dia] : []) : todos ? prox : RIO.sel ? [RIO.sel] : [];
  const O = T.filter(o => dias.includes(o.fecha)), R = rioItems(O), C = O.filter(o => o.estado === 'cerrada'), RC = rioItems(C), i = H.indexOf(RIO.dia);
  const fmts = [...new Set(Object.values(D.tiendas).map(t => t.formato).filter(Boolean))].sort();
  const seg = (v, l) => '<button class="' + (RIO.modo === v ? 'on' : '') + '" data-rio-modo="' + v + '">' + l + '</button>', kp = (l, v, s, c) => '<div class="rpt-kp"><small>' + l + '</small><b' + (c ? ' style="color:' + c + '"' : '') + '>' + v + '</b><span>' + s + '</span></div>';
  const nav = (n, l, t, off) => '<button class="btn rio-n" data-rio-nav="' + n + '" aria-label="' + t + '"' + (off ? ' disabled' : '') + '>' + l + '</button>';
  let h = '<div class="mcard"><div class="rpt-fila" style="align-items:center"><div class="rpt-seg">' + seg('prox', 'Próximas entregas') + seg('hist', 'Historial') + '</div>' +
    (RIO.modo === 'hist' ? '<div style="display:flex;gap:6px;align-items:center">' + nav(-1, '‹', 'Entrega anterior', i <= 0) + '<select id="rio-dia" class="rio-s" style="width:150px" aria-label="Día de entrega">' + H.slice().reverse().map(f => '<option value="' + f + '"' + (f === RIO.dia ? ' selected' : '') + '>' + rioDia(f) + ' ' + f.slice(0, 4) + '</option>').join('') + '</select>' + nav(1, '›', 'Entrega siguiente', i >= H.length - 1) + '</div>' : '') +
    '<select id="rio-fmt" class="rio-s" style="width:180px" aria-label="Formato"><option value="">Todos los formatos</option>' + fmts.map(f => '<option' + (f === RIO.fmt ? ' selected' : '') + '>' + esc(f) + '</option>').join('') + '</select>' +
    '<input id="rio-oc" class="rio-s" style="width:170px" inputmode="numeric" placeholder="Buscar OC…" autocomplete="off" value="' + esc(RIO.oc) + '" aria-label="Buscar OC"><button class="btn" id="rpt-recargar" style="margin-left:auto" title="Vuelve a leer el historial y las OC futuras">Actualizar</button></div>' +
    (D.avisos.length && RIO.modo === 'prox' ? '<div class="infobox">' + D.avisos.map(esc).join('<br>') + '</div>' : '') + '</div>';
  h += rioFranja(T, hoy, H);
  if (!O.length) return h + '<div class="mcard"><p class="sub" style="margin:0">' + (RIO.modo === 'prox' ? 'No hay OC de hoy en adelante.' : 'Todavía no hay entregas en el historial.') + '</p></div>';
  const P = rioSum(R, r => r.ped), PC = rioSum(RC, r => r.ped), E = rioSum(RC, r => r.env), K = rioSum(RC, r => r.ok);
  const porDia = dias.map(f => ({ f, O: O.filter(o => o.fecha === f).sort((a, b) => String(a.suf).localeCompare(String(b.suf)) || a.oc.localeCompare(b.oc)) }));
  // Los totales suman lo redondeado por clave y día, igual que las tarjetas «Total del día».
  const clavesDia = porDia.flatMap(x => { const m = new Map(); rioItems(x.O).forEach(r => m.set(r.clave, (m.get(r.clave) || 0) + r.ped)); return [...m.entries()]; });
  h += '<div class="rpt-kps">' + kp('Pedido Walmart', nf(P), nf(O.length) + ' OC · ' + nf(dias.length) + (dias.length === 1 ? ' entrega' : ' entregas')) + (C.length ? kp('Enviado', nf(E), 'de ' + nf(PC) + ' pedidas en ' + nf(C.length) + ' OC ' + (C.length === 1 ? 'cerrada' : 'cerradas')) + kp('Fill rate', rptPc(PC ? K / PC : null), 'de las OC cerradas · meta 95%', rptColFR(PC ? K / PC : null)) : '') +
    kp('Parrillas', nf(clavesDia.reduce((a, [c, u]) => a + (rioParr(c, u) || 0), 0)), 'de lo pedido') + kp('QQ equivalentes', rioN1(clavesDia.reduce((a, [c, u]) => a + (rioQQ(c, u) || 0), 0)), 'de lo pedido, sin descontar inventario') + '</div>';
  const falta = [...new Set(R.filter(r => rioQQ(r.clave, 1) == null || rioParr(r.clave, 1) == null).map(r => r.clave))];
  if (falta.length) h += '<div class="infobox">Sin rendimiento o parrilla en DB › Rendimientos (no suman en esas columnas): ' + esc(falta.join(', ')) + '.</div>';
  if (todos) return h + rioTarjetaTodos(porDia);
  porDia.forEach(x => { 
    h += '<div class="rio-h"><h2>' + rioDiaL(x.f) + ' ' + rptCorta(x.f) + '/' + x.f.slice(0, 4) + (x.f === hoy ? ' · hoy' : '') + '</h2><span>' + x.O.length + ' OC · ' + nf(P) + ' pedidas</span></div>' +
      (x.O.length > 1 ? rioTarjetaDia(x.f, x.O) : '') + '<div class="rio-g">' + x.O.map(o => rioTarjetaOC(o, x.O.filter(y => y.suf === o.suf).length === 1)).join('') + '</div>'; });
  return h;
}
function rioDetalle(oc, item) {
  const o = rioLineas().get(oc); if (!o) return;
  const L = o.L.filter(l => l.item === item && rioFmt(l.tienda)).sort((a, b) => b.ped - a.ped || a.tienda - b.tienda), c = o.estado === 'cerrada', cl = L.length ? L[0].clave : '', P = rioSum(L, l => l.ped), E = rioSum(L, l => l.env), K = rioSum(L, l => Math.min(l.ped, l.env || 0));
  const tit = cl + ' · OC ' + oc + ' · ' + rioDia(o.fecha), sub = 'Item ' + item + (RIO.fmt ? ' · ' + RIO.fmt : '');
  const cab = [['Tienda'], ['Formato'], ['Nombre'], ['Canal'], ['Item'], ['Clave'], ['Pedido', 1]].concat(c ? [['Enviado', 1], ['Dif.', 1], ['Fill rate', 1]] : []);
  const d = openDlg('<div class="dlg" id="rio-det"><div class="rpt-gh"><div><h3 style="margin:0">' + esc(tit) + '</h3><p class="sub" style="margin:4px 0 0">' + esc(sub) + '</p></div>' + rioShare('rio-det', tit, sub) + '</div><div class="rio-dt">' +
    rioTabla(cab, L.map(l => { const t = rptTienda(l.tienda); return [l.tienda || '—', esc(t.formato), esc(l.tienda ? t.nombre : 'Sin detalle por tienda'), 'CrossDock', item, esc(l.clave), nf(l.ped)].concat(c ? [nf(l.env || 0), rioDif((l.env || 0) - l.ped), rioFR(Math.min(l.ped, l.env || 0), l.ped)] : []); }), ['TOTAL', '', '', '', '', '', nf(P)].concat(c ? [nf(E), rioDif(E - P), rioFR(K, P)] : [])) +
    '</div><div class="dlg-row"><button class="btn primary" data-a="no">Cerrar</button></div></div>');
  d.onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.rioImg) rioImagen(b); else if (b.dataset.a) d.close(); };
}
// Tabla de la tarjeta → imagen para compartir (fondo blanco, como las demás tablas del Centro)
async function rioImagen(b) {
  const box = $(b.dataset.rioImg), tb = box && box.querySelector('table'); if (!tb) return;
  const F = [...tb.rows].map(tr => [...tr.cells].map(c => { const s = c.querySelector('span[style]'); return { t: c.textContent.trim(), r: c.classList.contains('n'), h: c.tagName === 'TH', b: !!c.querySelector('b'), col: s && /--bad/.test(s.getAttribute('style')) ? '#B91C1C' : s && /--ok/.test(s.getAttribute('style')) ? '#15803D' : s && /--warn/.test(s.getAttribute('style')) ? '#B45309' : '#111' }; }));
  const cv = document.createElement('canvas'), g = cv.getContext('2d'), k = 2, pad = 14, rh = 26, f = '13px Arial'; g.font = 'bold ' + f;
  const an = F[0].map((_, j) => Math.max(44, ...F.map(r => r[j] ? g.measureText(r[j].t).width : 0)) + 20); g.font = 'bold 16px Arial';
  const W = Math.max(an.reduce((a, x) => a + x, 0), g.measureText(b.dataset.tit).width) + pad * 2, H = 62 + F.length * rh + 30;
  cv.width = W * k; cv.height = H * k; g.scale(k, k); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.textBaseline = 'middle';
  g.fillStyle = '#111'; g.font = 'bold 16px Arial'; g.fillText(b.dataset.tit, pad, 22); g.fillStyle = '#666'; g.font = '12px Arial'; g.fillText(b.dataset.sub, pad, 42);
  F.forEach((r, i) => { const y = 62 + i * rh, tot = i === F.length - 1; g.fillStyle = r[0].h ? '#1F2937' : tot ? '#E5E7EB' : i % 2 ? '#fff' : '#F3F4F6'; g.fillRect(pad, y, W - pad * 2, rh); let x = pad;
    r.forEach((c, j) => { g.font = (c.h || c.b ? 'bold ' : '') + f; g.fillStyle = c.h ? '#fff' : c.col; g.textAlign = c.r ? 'right' : 'left'; g.fillText(c.t, c.r ? x + an[j] - 10 : x + 10, y + rh / 2); x += an[j]; }); });
  g.textAlign = 'left'; g.fillStyle = '#999'; g.font = '10px Arial'; g.fillText('Entregas a CEDI', pad, H - 12);
  const blob = await new Promise(ok => cv.toBlob(ok, 'image/png')), file = new File([blob], b.dataset.tit.replace(/[\\/:*?"<>|·]/g, ' ').replace(/\s+/g, ' ').trim() + '.png', { type: 'image/png' });
  try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: b.dataset.tit }); return; } } catch (e) { if (e.name === 'AbortError') return; }
  try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); toast('Imagen copiada: pégala en WhatsApp con Ctrl+V.'); return; } catch (e) {}
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
function rioBuscar(v) {
  const q = String(v).replace(/\D/g, ''); RIO.oc = q; if (q.length < 3) return;
  const T = [...rioLineas().values()].filter(o => o.oc.includes(q)).sort((a, b) => b.fecha.localeCompare(a.fecha)); const o = T.find(x => x.oc === q) || T.find(x => x.oc.endsWith(q)) || T[0];
  if (!o) { toast('No encuentro la OC ' + q + '.'); return; }
  if (o.fecha >= todayYMD()) { RIO.modo = 'prox'; RIO.sel = o.fecha; } else { RIO.modo = 'hist'; RIO.dia = o.fecha; }
  RIO.oc = ''; rptPintar(); const c = $('rio-' + o.oc); if (c) { c.scrollIntoView({ block: 'center' }); c.classList.add('rio-hit'); setTimeout(() => c.classList.remove('rio-hit'), 2500); }
}
function rioClic(d) {
  if (d.rptTipo) { RPT.tipo = d.rptTipo; try { localStorage.setItem('cd.rptTipo', RPT.tipo); } catch (e) {} rptPintar(); return true; }
  if (d.rioModo) { RIO.modo = d.rioModo; rptPintar(); return true; }
  if (d.rioSel) { if (RIO.modo === 'hist') RIO.dia = d.rioSel; else RIO.sel = d.rioSel; rptPintar(); return true; }
  if (d.rioNav) { const H = rioFechasHist(), f = H[H.indexOf(RIO.dia) + Number(d.rioNav)]; if (f) { RIO.dia = f; rptPintar(); } return true; }
  if (d.rioDet) { const [oc, it] = d.rioDet.split('|'); rioDetalle(oc, Number(it)); return true; }
  return false;
}
function openReportes() {
  const el = $('reportes'); RIO.sel = '';
  if (!el.dataset.ok) { el.dataset.ok = '1'; rptEnlazar(el); let t; new ResizeObserver(() => { clearTimeout(t); t = setTimeout(() => { if (RPT.datos && Math.abs((el._w || 0) - el.clientWidth) > 40) rptPintar(); }, 250); }).observe(el); }
  if (!RPT.datos && !RPT.cargando) rptCargar(false); else rptPintar();
}
function rptSugTiendas() {
  const D = RPT.datos; if (!D) return [];
  const q = normTxt(RPT.qT); if (!q) return [];
  const enDatos = new Set(D.lineas.map(l => l.tienda));
  Object.keys(D.tiendas).forEach(s => enDatos.add(Number(s)));
  const out = [];
  [...enDatos].sort((a, b) => a - b).forEach(s => { if (RPT.tiendas.includes(s)) return; const t = rptTienda(s); const txt = normTxt(s + ' ' + t.formato + ' ' + t.nombre); if (String(s).startsWith(q) || txt.includes(q)) out.push(t); });
  return out.slice(0, 14);
}
function rptSugOCs() {
  const D = RPT.datos; if (!D) return [];
  const q = String(RPT.qO).replace(/\D/g, ''); if (!q) return [];
  return [...D.ocs.values()].filter(o => o.oc.includes(q) && !RPT.ocs.includes(o.oc)).sort((a, b) => b.fecha.localeCompare(a.fecha)).slice(0, 12);
}
function rptPintar() {
  const el = $('reportes'); if (!el || !el.dataset.ok) return;
  const D = RPT.datos;
  if (!D) { el.innerHTML = '<div class="mcard"><h2>Reportes de entregas al CEDI</h2><p class="sub">' + (RPT.cargando ? 'Leyendo el historial de envíos y las OC futuras…' : 'Sin datos todavía.') + '</p></div>'; return; }
  const tipos = '<div class="rpt-seg rio-tipo" role="group" aria-label="Tipo de reporte">' + [['item', 'Resumen por OC e item'], ['env', 'Pedido contra enviado']].map(([v, l]) => '<button class="' + (RPT.tipo === v ? 'on' : '') + '" data-rpt-tipo="' + v + '">' + l + '</button>').join('') + '</div>';
  if (RPT.tipo === 'item') { const sc = el.parentElement, y = sc.scrollTop; el.style.minHeight = el.offsetHeight + 'px'; el.innerHTML = tipos + rioHTML(); el._w = el.clientWidth; sc.scrollTop = y; requestAnimationFrame(() => { el.style.minHeight = ''; }); return; }
  const L = rptFiltradas(), O = rptOCsFiltradas(L), K = rptKpis(L, O);
  const formatos = [...new Set(Object.values(D.tiendas).map(t => t.formato).filter(Boolean))].sort();
  const chipT = RPT.tiendas.map(s => { const t = rptTienda(s); return '<span class="chip rpt-chip">' + t.s + (t.formato ? ' · ' + esc(t.formato) : '') + (t.nombre ? ' · ' + esc(t.nombre) : '') + ' <button data-rpt-qt="' + t.s + '" aria-label="Quitar tienda ' + t.s + '">×</button></span>'; }).join('');
  const chipO = RPT.ocs.map(oc => { const o = D.ocs.get(oc) || { fecha: '' }; return '<span class="chip rpt-chip">OC ' + esc(oc) + (o.fecha ? ' · ' + rptCorta(o.fecha) : '') + ' <button data-rpt-qo="' + esc(oc) + '" aria-label="Quitar OC ' + esc(oc) + '">×</button></span>'; }).join('');
  const sT = rptSugTiendas(), sO = rptSugOCs();
  const seg = (k, v, l) => '<button class="' + (RPT[k] === v ? 'on' : '') + '" data-rpt-' + k + '="' + v + '">' + l + '</button>';
  const kp = (l, v, s, c) => '<div class="rpt-kp"><small>' + l + '</small><b' + (c ? ' style="color:' + c + '"' : '') + '>' + v + '</b><span>' + s + '</span></div>';
  const porC = rptFRpor(L, l => l.clave), porT = rptFRpor(L, l => l.tienda);
  const fC = [...porC.entries()].map(([k, o]) => ({ etq: k, fr: o.okP ? o.ok / o.okP : null, okP: o.okP })).sort((a, b) => (a.fr ?? 2) - (b.fr ?? 2));
  const fT = [...porT.entries()].map(([k, o]) => { const t = rptTienda(k); return { etq: k + ' ' + (t.nombre || '').slice(0, 18), fr: o.okP ? o.ok / o.okP : null, okP: o.okP }; }).sort((a, b) => (a.fr ?? 2) - (b.fr ?? 2)).slice(0, 25);
  const anchoT = Math.max(560, (el.clientWidth || 900) - 44), dosCol = anchoT >= 820 && porT.size > 1, anchoB = dosCol ? (anchoT - 16) / 2 - 44 : anchoT;
  const tit = RPT.tiendas.length === 1 ? ' · tienda ' + RPT.tiendas[0] : RPT.tiendas.length ? ' · ' + RPT.tiendas.length + ' tiendas' : '';
  const rango = rptDmy(RPT.desde) + ' a ' + rptDmy(RPT.hasta);
  let h = tipos + '<div class="mcard rpt-filtros">' +
    '<div class="rpt-fila">' +
      '<div class="rpt-campo" style="flex:2;min-width:280px"><label>Tiendas · busca por Store Nbr, formato o nombre (vacío = todas)</label>' +
        '<div class="rpt-box">' + chipT + '<input id="rpt-qt" placeholder="Agregar tienda…" value="' + esc(RPT.qT) + '" autocomplete="off"></div>' +
        (sT.length ? '<div class="rpt-sug">' + sT.map(t => '<button data-rpt-at="' + t.s + '"><b>' + t.s + '</b> ' + esc(t.formato) + ' · ' + esc(t.nombre) + '</button>').join('') + '</div>' : '') +
        '<div class="rpt-atajos">' + formatos.map(f => '<button class="linkbtn" data-rpt-fmt="' + esc(f) + '">+ todas ' + esc(f) + '</button>').join(' · ') + (RPT.tiendas.length ? ' · <button class="linkbtn" data-rpt-limpia="t">Quitar tiendas</button>' : '') + '</div></div>' +
      '<div class="rpt-campo" style="flex:1;min-width:220px"><label>OC (número)</label>' +
        '<div class="rpt-box">' + chipO + '<input id="rpt-qo" placeholder="Agregar OC…" inputmode="numeric" value="' + esc(RPT.qO) + '" autocomplete="off"></div>' +
        (sO.length ? '<div class="rpt-sug">' + sO.map(o => '<button data-rpt-ao="' + esc(o.oc) + '"><b>' + esc(o.oc) + '</b> ' + rptCorta(o.fecha) + ' · ' + (RPT_PROV[o.suf] || '') + ' · ' + RPT_EST[o.estado][0] + '</button>').join('') + '</div>' : '') +
        (RPT.ocs.length ? '<div class="rpt-atajos"><button class="linkbtn" data-rpt-limpia="o">Quitar OC</button></div>' : '') + '</div>' +
      '<div class="rpt-campo"><label>Fecha de entrega (cancel date)</label><div style="display:flex;gap:6px"><input type="date" id="rpt-desde" value="' + RPT.desde + '"><input type="date" id="rpt-hasta" value="' + RPT.hasta + '"></div>' +
        '<div class="rpt-atajos"><button class="linkbtn" data-rpt-r="sem">Semana WM</button> · <button class="linkbtn" data-rpt-r="ant">Anterior</button> · <button class="linkbtn" data-rpt-r="4">4 semanas</button> · <button class="linkbtn" data-rpt-r="mes">Mes</button>' + (D.futMax ? ' · <button class="linkbtn" data-rpt-r="fut">+ futuras</button>' : '') + '</div></div>' +
    '</div>' +
    '<div class="rpt-fila" style="align-items:flex-end;margin-top:4px">' +
      '<div class="rpt-campo"><label>Proveedor</label><div class="rpt-seg">' + seg('prov', '', 'Ambos') + seg('prov', '1', 'Panisa 1 · 811') + seg('prov', '2', 'Panisa 2 · 812') + '</div></div>' +
      '<div style="margin-left:auto;display:flex;gap:8px"><button class="btn" id="rpt-recargar" title="Vuelve a leer el historial y las OC futuras">Actualizar</button><button class="btn primary" id="rpt-xls">Exportar a Excel</button></div>' +
    '</div>' +
    (D.avisos.length ? '<div class="infobox">' + D.avisos.map(esc).join('<br>') + '</div>' : '') +
  '</div>';
  h += '<div class="rpt-kps">' +
    kp('Pedido Walmart', nf(K.ped), 'Panisa 1: ' + nf(K.p[1][0]) + ' · Panisa 2: ' + nf(K.p[2][0])) +
    kp('Enviado (decidido)', nf(K.env), 'Panisa 1: ' + nf(K.p[1][1]) + ' · Panisa 2: ' + nf(K.p[2][1])) +
    kp('Fill rate', rptPc(K.fr), 'de lo que tiene decisión · meta 95%', rptColFR(K.fr)) +
    kp('No enviado', nf(K.no), 'unidades pedidas sin enviar') +
    kp('Entregas', nf(K.fechas.size), nf(O.length) + ' OC · ' + nf(K.tiendas.size) + ' tiendas') +
    kp('OC futuras', nf(K.futOC), nf(K.futU) + ' unidades pedidas') +
  '</div>';
  h += '<div class="mcard rpt-graf"><div class="rpt-gh"><h2>Pedido contra enviado por fecha de entrega</h2><button class="rpt-sh" data-rpt-sh="g1" title="Compartir gráfica" aria-label="Compartir gráfica">' + RPT_ICO_SH + '</button></div><div id="rpt-g1">' + (rptGrafFechas(L, anchoT) || '<p class="sub">Sin datos con estos filtros.</p>') + '</div></div>';
  h += '<div class="rpt-dos" style="grid-template-columns:' + (dosCol ? '1fr 1fr' : '1fr') + '"><div class="mcard rpt-graf"><div class="rpt-gh"><h2>Fill rate por clave</h2><button class="rpt-sh" data-rpt-sh="g2" title="Compartir gráfica" aria-label="Compartir gráfica">' + RPT_ICO_SH + '</button></div><div id="rpt-g2">' + (rptGrafBarras(fC, 'Fill rate por clave', anchoB) || '<p class="sub">Sin envíos decididos.</p>') + '</div></div>' +
    (porT.size > 1 ? '<div class="mcard rpt-graf"><div class="rpt-gh"><h2>Fill rate por tienda' + (porT.size > 25 ? ' · las 25 más bajas' : '') + '</h2><button class="rpt-sh" data-rpt-sh="g3" title="Compartir gráfica" aria-label="Compartir gráfica">' + RPT_ICO_SH + '</button></div><div id="rpt-g3">' + rptGrafBarras(fT, 'Fill rate por tienda', anchoB) + '</div></div>' : '') + '</div>';
  // Detalle
  h += '<div class="mcard"><div class="rpt-gh" style="flex-wrap:wrap;gap:10px"><h2>Detalle · ' + esc(rango) + esc(tit) + '</h2><div class="rpt-seg">' + seg('vista', 'oc', 'Por OC') + seg('vista', 'linea', 'Por línea') + seg('vista', 'matriz', 'Tienda × fecha') + '</div></div>' + rptTabla(L, O) + '</div>';
  el.innerHTML = h; el._w = el.clientWidth;
  el._g = { tit, rango };
}
function rptTabla(L, O) {
  const fr = (ok, p) => p ? '<span style="color:' + rptColFR(ok / p) + '">' + rptPc(ok / p) + '</span>' : '—';
  const est = e => '<span style="color:' + RPT_EST[e][1] + '">' + RPT_EST[e][0] + '</span>';
  if (RPT.vista === 'oc') {
    if (!O.length) return '<p class="sub">Sin OC con estos filtros.</p>';
    return '<div class="envtab"><table><thead><tr><th>OC</th><th>Entrega</th><th>Sem WM</th><th>Proveedor</th><th>Estado</th><th class="n">Tiendas</th><th class="n">Pedido</th><th class="n">Enviado</th><th class="n">No enviado</th><th class="n">Fill rate</th><th></th></tr></thead><tbody>' +
      O.map(o => '<tr><td><b>' + esc(o.oc) + '</b></td><td>' + rptDmy(o.fecha) + '</td><td>' + wmSemana(o.fecha) + '</td><td>' + (RPT_PROV[o.suf] || '—') + '</td><td>' + est(o.estado) + '</td><td class="n">' + (o.ts && o.ts.size ? nf(o.ts.size) : '—') + '</td><td class="n">' + nf(o.ped || 0) + '</td><td class="n">' + (o.env == null ? '' : nf(o.env)) + '</td><td class="n">' + (o.env == null ? '' : nf(Math.max(0, o.okP - o.ok))) + '</td><td class="n">' + fr(o.ok, o.okP) + '</td><td>' + (RPT.ocs.includes(o.oc) ? '' : '<button class="linkbtn" data-rpt-ao="' + esc(o.oc) + '">Ver detalle</button>') + '</td></tr>').join('') + '</tbody></table></div>';
  }
  if (!L.length) return '<p class="sub">Sin líneas con estos filtros.</p>';
  if (RPT.vista === 'linea') {
    const R = L.slice().sort((a, b) => a.fecha.localeCompare(b.fecha) || a.oc.localeCompare(b.oc) || a.tienda - b.tienda || a.clave.localeCompare(b.clave));
    const lim = 3000;
    return (R.length > lim ? '<p class="sub">Se muestran ' + nf(lim) + ' de ' + nf(R.length) + ' líneas; el Excel lleva todas.</p>' : '') +
      '<div class="envtab"><table><thead><tr><th>Entrega</th><th>Sem WM</th><th>OC</th><th>Proveedor</th><th class="n">Tienda</th><th>Formato</th><th>Nombre</th><th>Clave</th><th class="n">Item</th><th class="n">Pedido</th><th class="n">Enviado</th><th class="n">Dif</th><th class="n">Fill rate</th><th>Estado</th></tr></thead><tbody>' +
      R.slice(0, lim).map(l => { const t = rptTienda(l.tienda), d = l.env == null ? null : l.env - l.ped;
        return '<tr><td>' + rptDmy(l.fecha) + '</td><td>' + wmSemana(l.fecha) + '</td><td>' + esc(l.oc) + '</td><td>' + (RPT_PROV[l.suf] || '—') + '</td><td class="n">' + l.tienda + '</td><td>' + esc(t.formato) + '</td><td>' + esc(t.nombre) + '</td><td>' + esc(l.clave) + '</td><td class="n">' + l.item + '</td><td class="n">' + nf(l.ped) + '</td><td class="n">' + (l.env == null ? '' : nf(l.env)) + '</td><td class="n"' + (d < 0 ? ' style="color:var(--bad)"' : '') + '>' + (d == null ? '' : nf(d)) + '</td><td class="n">' + (l.env == null ? '' : fr(Math.min(l.ped, l.env), l.ped)) + '</td><td>' + est(l.estado) + '</td></tr>'; }).join('') + '</tbody></table></div>';
  }
  // Tienda × fecha: claves en columnas, cada celda «pedido → enviado»
  const M = rptMatriz(L);
  return '<p class="sub">Cada celda: pedido → enviado. En rojo lo que se envió de menos.</p><div class="envtab"><table><thead><tr><th>Entrega</th><th class="n">Tienda</th><th>Nombre</th>' + M.claves.map(c => '<th class="n">' + esc(c) + '</th>').join('') + '<th class="n">Total</th><th class="n">Fill rate</th></tr></thead><tbody>' +
    M.filas.map(r => { const t = rptTienda(r.tienda); return '<tr><td>' + rptDmy(r.fecha) + '</td><td class="n">' + r.tienda + '</td><td>' + esc(t.nombre) + '</td>' + M.claves.map(c => { const x = r.c[c]; if (!x) return '<td></td>'; const corto = x.env != null && x.env < x.ped; return '<td class="n"' + (corto ? ' style="color:var(--bad)"' : '') + '>' + nf(x.ped) + ' → ' + (x.env == null ? '·' : nf(x.env)) + '</td>'; }).join('') + '<td class="n"><b>' + nf(r.ped) + ' → ' + (r.dec ? nf(r.env) : '·') + '</b></td><td class="n">' + fr(r.ok, r.okP) + '</td></tr>'; }).join('') + '</tbody></table></div>';
}
function rptMatriz(L) {
  const claves = [...new Set(L.map(l => l.clave))].sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
  const m = new Map();
  L.forEach(l => { const k = l.fecha + '|' + l.tienda, r = m.get(k) || { fecha: l.fecha, tienda: l.tienda, c: {}, ped: 0, env: 0, ok: 0, okP: 0, dec: false }; const x = r.c[l.clave] || (r.c[l.clave] = { ped: 0, env: null });
    x.ped += l.ped; r.ped += l.ped; if (l.env != null) { x.env = (x.env || 0) + l.env; r.env += l.env; r.ok += Math.min(l.ped, l.env); r.okP += l.ped; r.dec = true; } m.set(k, r); });
  return { claves, filas: [...m.values()].sort((a, b) => a.fecha.localeCompare(b.fecha) || a.tienda - b.tienda) };
}
function rptRango(t) {
  const hoy = todayYMD(), d = ymdDate(hoy), sab = addDays(hoy, -((d.getDay() + 1) % 7));
  if (t === 'sem') { RPT.desde = sab; RPT.hasta = addDays(sab, 6); }
  else if (t === 'ant') { RPT.desde = addDays(sab, -7); RPT.hasta = addDays(sab, -1); }
  else if (t === '4') { RPT.desde = addDays(sab, -21); RPT.hasta = hoy; }
  else if (t === 'mes') { RPT.desde = hoy.slice(0, 8) + '01'; RPT.hasta = hoy; }
  else if (t === 'fut' && RPT.datos && RPT.datos.futMax) RPT.hasta = RPT.datos.futMax;
}
function rptEnlazar(el) {
  el.addEventListener('click', async e => {
    const b = e.target.closest('button,a[data-rio-det]'); if (!b || !el.contains(b)) return;
    if (b.tagName === 'A') e.preventDefault();
    const d = b.dataset;
    if (rioClic(d)) return;
    if (d.rioImg) return rioImagen(b);
    if (d.rptAt) { RPT.tiendas.push(Number(d.rptAt)); RPT.qT = ''; rptPintar(); const i = $('rpt-qt'); if (i) i.focus(); return; }
    if (d.rptQt) { RPT.tiendas = RPT.tiendas.filter(s => s !== Number(d.rptQt)); return rptPintar(); }
    if (d.rptAo) { if (!RPT.ocs.includes(d.rptAo)) RPT.ocs.push(d.rptAo); RPT.qO = ''; if (b.textContent === 'Ver detalle') RPT.vista = 'linea'; return rptPintar(); }
    if (d.rptQo) { RPT.ocs = RPT.ocs.filter(o => o !== d.rptQo); return rptPintar(); }
    if (d.rptFmt) { const D = RPT.datos, con = new Set(D.lineas.map(l => l.tienda)); Object.entries(D.tiendas).forEach(([s, t]) => { if (t.formato === d.rptFmt && con.has(Number(s)) && !RPT.tiendas.includes(Number(s))) RPT.tiendas.push(Number(s)); }); return rptPintar(); }
    if (d.rptLimpia) { if (d.rptLimpia === 't') RPT.tiendas = []; else RPT.ocs = []; return rptPintar(); }
    if (d.rptR) { rptRango(d.rptR); return rptPintar(); }
    if (d.rptProv != null) { RPT.prov = d.rptProv; return rptPintar(); }
    if (d.rptVista) { RPT.vista = d.rptVista; return rptPintar(); }
    if (d.rptSh) { const nom = { g1: 'Pedido vs enviado', g2: 'Fill rate por clave', g3: 'Fill rate por tienda' }[d.rptSh]; return rptCompartir(el.querySelector('#rpt-' + d.rptSh + ' svg'), nom + ' CEDI ' + el._g.rango.replace(/\//g, '-') + el._g.tit); }
    if (b.id === 'rpt-recargar') return rptCargar(true);
    if (b.id === 'rpt-xls') return rptExcel(b);
  });
  el.addEventListener('input', e => {
    const t = e.target;
    if (t.id === 'rpt-qt' || t.id === 'rpt-qo') {
      RPT[t.id === 'rpt-qt' ? 'qT' : 'qO'] = t.value; const id = t.id, pos = t.selectionStart;
      clearTimeout(rptEnlazar.t); rptEnlazar.t = setTimeout(() => { rptPintar(); const n = $(id); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (x) {} } }, 180);
    }
  });
  el.addEventListener('keydown', e => {
    const t = e.target; if (t.id === 'rio-oc' && e.key === 'Enter') { e.preventDefault(); return rioBuscar(t.value); }
    if (e.key !== 'Enter' || (t.id !== 'rpt-qt' && t.id !== 'rpt-qo')) return;
    e.preventDefault();
    if (t.id === 'rpt-qt') { const s = rptSugTiendas(); if (s.length) { RPT.tiendas.push(s[0].s); RPT.qT = ''; rptPintar(); $('rpt-qt').focus(); } }
    else { const o = rptSugOCs(); const v = String(RPT.qO).replace(/\D/g, ''); const oc = o.length ? o[0].oc : (RPT.datos.ocs.has(v) ? v : null); if (oc) { RPT.ocs.push(oc); RPT.qO = ''; rptPintar(); $('rpt-qo').focus(); } }
  });
  el.addEventListener('change', e => {
    const t = e.target;
    if (t.id === 'rio-dia') { RIO.dia = t.value; return rptPintar(); }
    if (t.id === 'rio-fmt') { RIO.fmt = t.value; return rptPintar(); }
    if (t.id === 'rpt-desde' || t.id === 'rpt-hasta') { RPT[t.id === 'rpt-desde' ? 'desde' : 'hasta'] = t.value; if (RPT.desde && RPT.hasta && RPT.desde > RPT.hasta) { const x = RPT.desde; RPT.desde = RPT.hasta; RPT.hasta = x; } rptPintar(); }
  });
}
async function rptXlsxLib() {
  if (window.XLSX && window.XLSX.utils) return window.XLSX;
  await new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'https://centrocontrolpana.vercel.app/documentos/xlsx.full.min.js'; s.onload = ok; s.onerror = () => no(new Error('No se pudo cargar la librería de Excel (revisa la conexión).')); document.head.appendChild(s); });
  return window.XLSX;
}
async function rptExcel(btn) {
  const D = RPT.datos; if (!D) return;
  btn.disabled = true; const t0 = btn.textContent; btn.textContent = 'Armando Excel…';
  try {
    const X = await rptXlsxLib();
    const L = rptFiltradas(), O = rptOCsFiltradas(L), K = rptKpis(L, O);
    const fecha = ymd => ymdDate(ymd);   // medianoche local: SheetJS la guarda como ese día
    const hoja = (aoa, anchos, fechas) => {
      const ws = X.utils.aoa_to_sheet(aoa, { cellDates: true });
      ws['!cols'] = anchos.map(w => ({ wch: w }));
      if (aoa.length > 1) ws['!autofilter'] = { ref: X.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: aoa.length - 1, c: aoa[0].length - 1 } }) };
      (fechas || []).forEach(c => { for (let r = 1; r < aoa.length; r++) { const a = X.utils.encode_cell({ r, c }); if (ws[a] && ws[a].t === 'd') ws[a].z = 'dd/mm/yyyy'; } });
      return ws;
    };
    const wb = X.utils.book_new();
    const filtros = [['Reporte de entregas al CEDI'], [], ['Fecha de entrega', rptDmy(RPT.desde) + ' a ' + rptDmy(RPT.hasta)], ['Proveedor', RPT.prov ? RPT_PROV[RPT.prov] : 'Ambos'],
      ['Tiendas', RPT.tiendas.length ? RPT.tiendas.map(s => { const t = rptTienda(s); return s + ' ' + t.nombre; }).join(', ') : 'Todas'], ['OC', RPT.ocs.length ? RPT.ocs.join(', ') : 'Todas'], [],
      ['Pedido Walmart', K.ped], ['  Panisa 1 · 811', K.p[1][0]], ['  Panisa 2 · 812', K.p[2][0]], ['Enviado (decidido)', K.env], ['  Panisa 1 · 811', K.p[1][1]], ['  Panisa 2 · 812', K.p[2][1]],
      ['Fill rate', K.fr == null ? '' : Math.round(K.fr * 10000) / 10000], ['No enviado', K.no], ['Entregas', K.fechas.size], ['OC', O.length], ['Tiendas', K.tiendas.size], ['OC futuras', K.futOC], ['Unidades pedidas en OC futuras', K.futU], [],
      ['Generado', dmyOf(new Date())]];
    const ws0 = X.utils.aoa_to_sheet(filtros); ws0['!cols'] = [{ wch: 32 }, { wch: 60 }]; const fa = filtros.findIndex(r => r[0] === 'Fill rate'); if (ws0['B' + (fa + 1)] && ws0['B' + (fa + 1)].t === 'n') ws0['B' + (fa + 1)].z = '0.0%';
    X.utils.book_append_sheet(wb, ws0, 'Resumen');
    X.utils.book_append_sheet(wb, hoja([['OC', 'ENTREGA', 'SEM WM', 'PROVEEDOR', 'ESTADO', 'TIENDAS', 'PEDIDO', 'ENVIADO', 'NO ENVIADO', 'FILL RATE']].concat(O.map(o => [Number(o.oc), fecha(o.fecha), Number(wmSemana(o.fecha)), RPT_PROV[o.suf] || '', RPT_EST[o.estado][0], o.ts ? o.ts.size : '', o.ped || 0, o.env == null ? '' : o.env, o.env == null ? '' : Math.max(0, o.okP - o.ok), o.okP ? Math.round(o.ok / o.okP * 10000) / 10000 : ''])), [12, 11, 8, 15, 22, 8, 9, 9, 11, 9], [1]), 'Por OC');
    const R = L.slice().sort((a, b) => a.fecha.localeCompare(b.fecha) || a.oc.localeCompare(b.oc) || a.tienda - b.tienda || a.clave.localeCompare(b.clave));
    X.utils.book_append_sheet(wb, hoja([['ENTREGA', 'SEM WM', 'OC', 'PROVEEDOR', 'STORE NBR', 'FORMATO', 'NOMBRE', 'CLAVE', 'ITEM NBR', 'PEDIDO', 'ENVIADO', 'DIF', 'FILL RATE', 'ESTADO']].concat(R.map(l => { const t = rptTienda(l.tienda);
      return [fecha(l.fecha), Number(wmSemana(l.fecha)), Number(l.oc), RPT_PROV[l.suf] || '', l.tienda, t.formato, t.nombre, l.clave, l.item, l.ped, l.env == null ? '' : l.env, l.env == null ? '' : l.env - l.ped, l.env == null ? '' : Math.round(Math.min(l.ped, l.env) / l.ped * 10000) / 10000, RPT_EST[l.estado][0]]; })), [11, 8, 12, 15, 9, 10, 26, 10, 11, 8, 8, 7, 9, 22], [0]), 'Detalle por línea');
    const M = rptMatriz(L);
    const enc = ['ENTREGA', 'STORE NBR', 'FORMATO', 'NOMBRE']; M.claves.forEach(c => enc.push(c + ' PED', c + ' ENV')); enc.push('TOTAL PED', 'TOTAL ENV', 'FILL RATE');
    X.utils.book_append_sheet(wb, hoja([enc].concat(M.filas.map(r => { const t = rptTienda(r.tienda); const f = [fecha(r.fecha), r.tienda, t.formato, t.nombre]; M.claves.forEach(c => { const x = r.c[c]; f.push(x ? x.ped : '', x && x.env != null ? x.env : ''); }); f.push(r.ped, r.dec ? r.env : '', r.okP ? Math.round(r.ok / r.okP * 10000) / 10000 : ''); return f; })), [11, 9, 10, 26].concat(M.claves.flatMap(() => [9, 9]), [10, 10, 9]), [0]), 'Tienda x fecha');
    const porC = new Map(); L.forEach(l => { const o = porC.get(l.clave) || { ped: 0, env: 0, ok: 0, okP: 0 }; o.ped += l.ped; if (l.env != null) { o.env += l.env; o.ok += Math.min(l.ped, l.env); o.okP += l.ped; } porC.set(l.clave, o); });
    X.utils.book_append_sheet(wb, hoja([['CLAVE', 'PEDIDO', 'ENVIADO', 'NO ENVIADO', 'FILL RATE']].concat([...porC.entries()].sort((a, b) => a[0].localeCompare(b[0], 'es', { numeric: true })).map(([c, o]) => [c, o.ped, o.env, Math.max(0, o.okP - o.ok), o.okP ? Math.round(o.ok / o.okP * 10000) / 10000 : ''])), [12, 10, 10, 11, 9]), 'Por clave');
    const porF = new Map(); L.forEach(l => { const o = porF.get(l.fecha) || { ped: 0, env: 0, ok: 0, okP: 0 }; o.ped += l.ped; if (l.env != null) { o.env += l.env; o.ok += Math.min(l.ped, l.env); o.okP += l.ped; } porF.set(l.fecha, o); });
    X.utils.book_append_sheet(wb, hoja([['ENTREGA', 'SEM WM', 'PEDIDO', 'ENVIADO', 'FILL RATE', 'FUTURA']].concat([...porF.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([f, o]) => [fecha(f), Number(wmSemana(f)), o.ped, o.okP ? o.env : '', o.okP ? Math.round(o.ok / o.okP * 10000) / 10000 : '', f > todayYMD() ? 'Sí' : ''])), [11, 8, 10, 10, 9, 8], [0]), 'Por fecha (gráfica)');
    ['Por OC', 'Detalle por línea', 'Tienda x fecha', 'Por clave', 'Por fecha (gráfica)'].forEach(n => { const ws = wb.Sheets[n], rg = X.utils.decode_range(ws['!ref'] || 'A1'); for (let c = rg.s.c; c <= rg.e.c; c++) { const h = ws[X.utils.encode_cell({ r: 0, c })]; if (!h || !/FILL RATE/.test(String(h.v))) continue; for (let r = 1; r <= rg.e.r; r++) { const a = ws[X.utils.encode_cell({ r, c })]; if (a && a.t === 'n') a.z = '0.0%'; } } });
    const num = ymd => ymd.slice(8, 10) + '-' + ymd.slice(5, 7) + '-' + ymd.slice(0, 4);
    const nombre = 'Reporte CEDI ' + num(RPT.desde) + ' a ' + num(RPT.hasta) + (RPT.tiendas.length === 1 ? ' tienda ' + RPT.tiendas[0] : RPT.tiendas.length ? ' ' + RPT.tiendas.length + ' tiendas' : '') + (RPT.ocs.length === 1 ? ' OC ' + RPT.ocs[0] : '') + '.xlsx';
    const bytes = X.write(wb, { type: 'array', bookType: 'xlsx' });
    const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nombre; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    toast('Excel descargado: ' + nombre);
  } catch (e) { toast('No se pudo armar el Excel: ' + (e.message || e)); }
  btn.disabled = false; btn.textContent = t0;
}
