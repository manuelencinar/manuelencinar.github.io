/* Lector mínimo de .xlsx (un zip con XML): solo valores de la primera hoja, nunca fórmulas ni macros. Sin dependencias: usa
   DecompressionStream, que traen el WebView de Android y Node. Port de read_sheet de tariffs.py. */
(function (g) {
  var L = g.Luz = g.Luz || {};
  var MAX_ENTRY = 16 * 1024 * 1024;   // tope descomprimido por fichero del zip (contra "bombas" de compresión)

  function SheetError(msg) { var e = new Error(msg); e.sheetError = true; return e; }

  function u16(b, o) { return b[o] | (b[o + 1] << 8); }
  function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }

  /** Directorio central del zip: {nombre: {method, start, csize, usize}}. */
  function zipEntries(b) {
    var eocd = -1;
    for (var i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) {
      if (u32(b, i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw SheetError('el fichero no es un .xlsx válido');
    var n = u16(b, eocd + 10), p = u32(b, eocd + 16), out = {};
    var dec = new TextDecoder('utf-8');
    for (var k = 0; k < n; k++) {
      if (u32(b, p) !== 0x02014b50) throw SheetError('el fichero no es un .xlsx válido');
      var method = u16(b, p + 10), csize = u32(b, p + 20), usize = u32(b, p + 24);
      var nl = u16(b, p + 28), el = u16(b, p + 30), cl = u16(b, p + 32), lo = u32(b, p + 42);
      var name = dec.decode(b.subarray(p + 46, p + 46 + nl));
      if (u32(b, lo) !== 0x04034b50) throw SheetError('el fichero no es un .xlsx válido');
      var start = lo + 30 + u16(b, lo + 26) + u16(b, lo + 28);
      out[name] = { method: method, start: start, csize: csize, usize: usize };
      p += 46 + nl + el + cl;
    }
    return out;
  }

  function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') {
      return Promise.reject(SheetError('este móvil no puede leer la hoja de tarifas: actualiza «Android System WebView» desde Google Play'));
    }
    var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Response(stream).arrayBuffer().then(function (ab) { return new Uint8Array(ab); });
  }

  function readEntry(b, entries, name) {
    var e = entries[name];
    if (!e) return Promise.resolve(null);
    if (e.usize > MAX_ENTRY) throw SheetError('el fichero es demasiado grande para ser la hoja de tarifas');
    var raw = b.subarray(e.start, e.start + e.csize);
    var p = e.method === 0 ? Promise.resolve(raw) : e.method === 8 ? inflateRaw(raw) : Promise.reject(SheetError('el .xlsx usa una compresión no admitida'));
    return p.then(function (u) { return new TextDecoder('utf-8').decode(u); });
  }

  var ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  function unescapeXml(s) {
    return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, function (m, e) {
      if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
      return ENT[e];
    });
  }
  function attr(tag, name) {
    var m = new RegExp('(?:^|\\s)' + name + '="([^"]*)"').exec(tag);
    return m ? unescapeXml(m[1]) : null;
  }
  function textOf(xml) {
    var out = '', re = /<t\b[^>]*>([\s\S]*?)<\/t>/g, m;
    while ((m = re.exec(xml))) out += unescapeXml(m[1]);
    return out;
  }
  function colIndex(ref) {
    var letters = /^[A-Z]+/.exec(ref)[0], n = 0;
    for (var i = 0; i < letters.length; i++) n = n * 26 + letters.charCodeAt(i) - 64;
    return n - 1;
  }

  /** {fila: {columna: texto}} de la primera hoja (valores ya calculados; las celdas vacías no aparecen). */
  function readSheet(bytes) {
    var b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    var entries;
    try { entries = zipEntries(b); } catch (e) { return Promise.reject(e); }
    return Promise.all([readEntry(b, entries, 'xl/sharedStrings.xml'), readEntry(b, entries, 'xl/workbook.xml'),
      readEntry(b, entries, 'xl/_rels/workbook.xml.rels')]).then(function (r) {
      var shared = [];
      if (r[0]) {
        var sre = /<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g, sm;
        while ((sm = sre.exec(r[0]))) shared.push(sm[1] ? textOf(sm[1]) : '');
      }
      if (!r[1] || !r[2]) throw SheetError('el fichero no es un .xlsx válido');
      var sheetTag = /<sheet\b[^>]*>/.exec(r[1]);
      if (!sheetTag) throw SheetError('el .xlsx no tiene hojas');
      var rid = attr(sheetTag[0], 'r:id'), target = null, rel, rrx = /<Relationship\b[^>]*>/g;
      while ((rel = rrx.exec(r[2]))) if (attr(rel[0], 'Id') === rid) target = attr(rel[0], 'Target');
      if (!target) throw SheetError('el .xlsx no tiene la hoja que dice tener');
      var path = 'xl/' + target.replace(/^\//, '').replace(/^xl\//, '');
      return readEntry(b, entries, path).then(function (xml) {
        if (!xml) throw SheetError('el .xlsx no tiene la hoja que dice tener');
        var rows = {}, rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g, rm;
        while ((rm = rowRe.exec(xml))) {
          if (!rm[2]) continue;
          var cells = {}, cre = /<c\b([^>]*?)\/>|<c\b([^>]*)>([\s\S]*?)<\/c>/g, cm;
          while ((cm = cre.exec(rm[2]))) {
            if (cm[1] !== undefined) continue;              // celda vacía y autocerrada
            var t = attr(cm[2], 't'), v = /<v>([\s\S]*?)<\/v>/.exec(cm[3]), text;
            if (t === 's' && v) text = shared[parseInt(v[1], 10)];
            else if (t === 'inlineStr') text = textOf(cm[3]);
            else if (v) text = unescapeXml(v[1]);
            else continue;
            if (text !== undefined && text !== '') cells[colIndex(attr(cm[2], 'r'))] = text;
          }
          if (Object.keys(cells).length) rows[parseInt(attr(rm[1], 'r'), 10)] = cells;
        }
        return rows;
      });
    });
  }

  L.readSheet = readSheet; L.SheetError = SheetError;
  if (typeof module !== 'undefined') module.exports = L;
})(typeof self !== 'undefined' ? self : globalThis);
