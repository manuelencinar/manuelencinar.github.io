/* Ofertas del comparador de tarifas (la hoja pública .xlsx) y su comparación con el consumo del usuario. Port de tariffs.py.
   La hoja trae una columna por tarifa y una fila por dato (precios SIN impuestos). Las filas se buscan por su RÓTULO (columna B),
   no por su número, para aguantar que el autor añada o quite filas; si falta un rótulo imprescindible, falla con un mensaje claro
   en vez de comparar con datos inventados. */
(function (g) {
  var L = g.Luz = g.Luz || {};
  var EXCEL_EPOCH_OFFSET = 25569;   // días entre 1899-12-30 y 1970-01-01

  function norm(s) { return s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, ''); }
  function words(s) { return s.split(/\s+/).filter(Boolean).join(' '); }   // espacios simples y sin extremos, como " ".join(s.split())
  function num(s) {
    if (s == null) return null;
    var t = String(s).replace(',', '.').trim();
    if (t === '') return null;
    var n = Number(t);
    return isFinite(n) ? n : null;
  }
  function findRow(rows, needles, after) {
    var keys = Object.keys(rows).map(Number).sort(function (a, b) { return a - b; });
    for (var i = 0; i < keys.length; i++) {
      var r = keys[i];
      if (r > (after || 0) && rows[r][1] != null && needles.every(function (n) { return norm(rows[r][1]).indexOf(n) >= 0; })) return r;
    }
    return null;
  }

  /** {offers, sheetDate} (sheetDate = número de serie de Excel o null). */
  function parseOffers(rows) {
    var need = {
      periodos: findRow(rows, ['periodos']), pot_punta: findRow(rows, ['potencia punta']), pot_valle: findRow(rows, ['potencia valle']),
      e_punta: findRow(rows, ['energia punta', 'kwh']), e_llana: findRow(rows, ['energia llana', 'kwh']), e_valle: findRow(rows, ['energia valle', 'kwh'])
    };
    var missing = Object.keys(need).filter(function (k) { return need[k] === null; });
    if (missing.length) throw L.SheetError('la hoja ha cambiado de formato: no encuentro las filas ' + missing.join(', '));
    var rSurplus = findRow(rows, ['compensacion', 'excedentes']), rBattery = findRow(rows, ['bateria virtual']), rPerm = findRow(rows, ['permanencia']),
        rMonths = findRow(rows, ['mantenimiento', 'precios']), rNote = findRow(rows, ['nota importante']);
    // Condiciones extra que la hoja detalla por oferta (todas opcionales: si la fila no está, el dato queda en null).
    var rMax = findRow(rows, ['potencia maxima']), rBiz = findRow(rows, ['empresas']), rMode = findRow(rows, ['nocomp']), rChange = findRow(rows, ['ultimo cambio']),
        rLimit = findRow(rows, ['consumo limite']), rRef = findRow(rows, ['referidos']), rNote2 = null;
    Object.keys(rows).forEach(function (r) { if (rNote2 === null && rows[r][1] != null && norm(rows[r][1]).trim() === 'nota') rNote2 = +r; });
    var rHead = 3;   // retailer en la fila 3 y plan en la 4, como en la hoja actual
    if (!rows[rHead] || !rows[rHead + 1]) throw L.SheetError('la hoja ha cambiado de formato: no encuentro las cabeceras de las tarifas');
    function val(r, c) { return r !== null && rows[r] ? rows[r][c] : undefined; }
    var maxCol = 0;
    Object.keys(rows).forEach(function (r) { Object.keys(rows[r]).forEach(function (c) { maxCol = Math.max(maxCol, +c); }); });
    var offers = [];
    for (var c = 4; c <= maxCol; c++) {   // la columna D (3) es la "personalizada": plantilla vacía del autor
      var retailer = (rows[rHead][c] || '').trim(), plan = (rows[rHead + 1][c] || '').trim();
      var e1 = num(val(need.e_punta, c)), e2 = num(val(need.e_llana, c)), e3 = num(val(need.e_valle, c));
      var p1 = num(val(need.pot_punta, c)), p2 = num(val(need.pot_valle, c));
      if (!retailer || [e1, e2, e3, p1, p2].some(function (x) { return x === null; }) || !(e1 && e3)) continue;   // sin oferta completa: se salta, nunca se rellena con ceros
      var perm = (val(rPerm, c) || '').trim().toLowerCase();
      offers.push({
        retailer: retailer, plan: words(plan), periods: Math.trunc(num(val(need.periodos, c)) || 3),
        power_p1: p1, power_p2: p2, energy: [e1, e2, e3], surplus: num(val(rSurplus, c)) || 0, battery_per_day: num(val(rBattery, c)) || 0,
        permanence: perm.indexOf('no') === 0 ? false : (perm.indexOf('si') === 0 || perm.indexOf('sí') === 0) ? true : null,
        price_months: num(val(rMonths, c)), note: words(val(rNote, c) || ''),
        permanence_text: words(val(rPerm, c) || ''), note2: words(val(rNote2, c) || ''), max_power: num(val(rMax, c)), business: words(val(rBiz, c) || ''), surplus_mode: words(val(rMode, c) || ''),
        last_change: num(val(rChange, c)), consumption_limit: num(val(rLimit, c)), referral: words(val(rRef, c) || '')
      });
    }
    if (!offers.length) throw L.SheetError('no he encontrado ninguna oferta completa en la hoja');
    return { offers: offers, sheetDate: num(rows[1] && rows[1][1]) };
  }

  var OFFER_KEYS = ['retailer', 'plan', 'periods', 'power_p1', 'power_p2', 'energy', 'surplus', 'battery_per_day', 'permanence', 'price_months', 'note',
                    'permanence_text', 'note2', 'max_power', 'business', 'surplus_mode', 'last_change', 'consumption_limit', 'referral'];

  /** Ofertas ya convertidas a JSON (tools/build_offers.mjs) en vez de la hoja: se comprueba la forma y los rangos y se descarta
      todo campo desconocido, igual que si vinieran de parseOffers. Lanza SheetError si algo no cuadra. */
  function validateOffers(doc) {
    if (!doc || !Array.isArray(doc.offers) || !doc.offers.length) throw L.SheetError('el fichero de ofertas está vacío o tiene otro formato');
    function ok(x, lo, hi) { return typeof x === 'number' && isFinite(x) && x >= lo && x <= hi; }
    var offers = doc.offers.map(function (o, i) {
      var bad = !o || typeof o.retailer !== 'string' || !o.retailer || typeof o.plan !== 'string' || !Array.isArray(o.energy) || o.energy.length !== 3 ||
        !o.energy.every(function (e) { return ok(e, 0, 2); }) || !ok(o.power_p1, 0, 1) || !ok(o.power_p2, 0, 1);
      if (bad) throw L.SheetError('la oferta ' + (i + 1) + ' del fichero de ofertas no es válida');
      var c = {};
      OFFER_KEYS.forEach(function (k) { if (o[k] !== undefined) c[k] = o[k]; });
      return c;
    });
    return { offers: offers, sheetDate: ok(doc.sheetDate, 0, 1e6) ? doc.sheetDate : null };
  }

  /** Número de serie de Excel → 'YYYY-MM-DD'. */
  function excelDate(serial) {
    if (serial == null) return null;
    return new Date((Math.trunc(serial) - EXCEL_EPOCH_OFFSET) * 86400000).toISOString().slice(0, 10);
  }

  /** ¿Se puede contratar con esta potencia y este consumo? `excluded`: no se puede (la hoja da una potencia máxima inferior a la tuya).
      `warnings`: cosas a tener en cuenta (límite de consumo anual que podría hacer que la rechacen, precio fijo corto, permanencia...). */
  function availability(offer, kw, kwhYear) {
    var k = L.kwPair(kw), kmax = Math.max(k.p1, k.p2), warnings = [], excluded = null;
    if (offer.max_power != null && kmax > offer.max_power) excluded = 'Solo se contrata hasta ' + offer.max_power + ' kW y tú tienes ' + kmax + ' kW.';
    if (offer.consumption_limit != null && kwhYear > offer.consumption_limit) warnings.push('Tu consumo estimado (' + Math.round(kwhYear) + ' kWh/año) supera el límite de ' + offer.consumption_limit + ' kWh/año que indica la hoja: podría ser motivo de rechazo.');
    if (offer.price_months != null && offer.price_months <= 6) warnings.push('El precio solo se mantiene ' + offer.price_months + ' meses: después puede subir.');
    if (offer.permanence === true) warnings.push('Tiene permanencia.');
    if (offer.battery_per_day > 0) warnings.push('Incluye una batería virtual obligatoria (' + offer.battery_per_day.toFixed(4).replace('.', ',') + ' €/día), ya sumada al coste.');
    return { excluded: excluded, warnings: warnings };
  }

  /** Factura del periodo con esta oferta (impuestos incluidos, sin bono social: las ofertas de mercado libre no lo llevan). */
  function costWith(offer, kw, days, kwhBy) {
    var kwh = kwhBy[0] + kwhBy[1] + kwhBy[2];
    var energy = kwhBy[0] * offer.energy[0] + kwhBy[1] * offer.energy[1] + kwhBy[2] * offer.energy[2] + days * offer.battery_per_day;   // batería virtual obligatoria, aparte
    return L.billFromTotals(days, kwh, energy, L.offerTariff(offer), kw, null);
  }

  /** Ofertas de precio fijo ordenadas de más barata a más cara; `base` = lo que pagarías ahora (factura del periodo). Se omiten las indexadas. */
  function compare(offers, kw, days, kwhBy, base) {
    if (!(days > 0)) throw new Error('days debe ser positivo');
    return offers.filter(function (o) { return o.price_months !== null; }).map(function (o) {
      var b = costWith(o, kw, days, kwhBy);
      return { offer: o, periodTotal: b.total, perYear: b.total * 365 / days, savingPerYear: (base.total - b.total) * 365 / days, bill: b };
    }).sort(function (a, b) { return a.periodTotal - b.periodTotal; });
  }

  L.parseOffers = parseOffers; L.validateOffers = validateOffers; L.excelDate = excelDate; L.costWith = costWith; L.availability = availability; L.compare = compare;
  if (typeof module !== 'undefined') module.exports = L;
})(typeof self !== 'undefined' ? self : globalThis);
