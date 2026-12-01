/* Factura 2.0TD: potencia + energía + financiación del bono + impuesto eléctrico + alquiler del contador + IVA, con bono social
   opcional. Port de billing.py (validado allí contra una factura real PVPC con bono: 0,09 EUR de diferencia).
   Valores regulados de 2026: hay que revisarlos cada enero (peajes y cargos). */
(function (g) {
  var L = g.Luz = g.Luz || {};

  var TARIFF = {
    power_p1: 0.063904 + 0.011999,       // peaje + cargo de potencia, punta (EUR/kW·día)
    power_p2: 0.001216 + 0.000772,       // idem, valle
    margin_fixed: 0.008529,              // margen de comercialización del PVPC, sobre la potencia punta
    bono_financing_per_day: 0.024688,    // financiación del bono social (la paga todo el mundo)
    meter_rent_per_day: 0.02663,
    electricity_tax: 0.0511269632,
    electricity_tax_min_per_kwh: 0.0005, // mínimo legal de 0,5 EUR/MWh
    vat: 0.21
  };

  // Valores regulados que cambian cada enero se pueden actualizar sin publicar una versión nueva (rates.json remoto, ver applyRates).
  // Cada clave tiene un rango razonable: un fichero erróneo o manipulado no puede dar facturas absurdas.
  var RATE_LIMITS = {
    power_p1: [0, 1], power_p2: [0, 1], margin_fixed: [0, 0.1], bono_financing_per_day: [0, 0.2], meter_rent_per_day: [0, 0.2],
    electricity_tax: [0, 0.2], electricity_tax_min_per_kwh: [0, 0.01], vat: [0, 0.3]
  };
  var BASE_TARIFF = Object.assign({}, TARIFF);
  var ratesInfo = { from: null, updated: null };

  /** `r` = {updated, rates: [{from: 'YYYY-MM-DD', tariff: {clave: valor}}]}. Aplica la última entrada con from <= todayKey sobre los
      valores incluidos en la app. Devuelve true si se aplicó; con cualquier dato fuera de rango no toca nada. */
  function applyRates(r, todayKey) {
    if (!r || !Array.isArray(r.rates)) return false;
    var best = null;
    r.rates.forEach(function (e) {
      if (e && /^\d{4}-\d{2}-\d{2}$/.test(e.from) && e.from <= todayKey && (!best || e.from > best.from)) best = e;
    });
    if (!best || !best.tariff || typeof best.tariff !== 'object') return false;
    var keys = Object.keys(best.tariff);
    for (var i = 0; i < keys.length; i++) {
      var lim = RATE_LIMITS[keys[i]], v = best.tariff[keys[i]];
      if (!lim || typeof v !== 'number' || !isFinite(v) || v < lim[0] || v > lim[1]) return false;
    }
    Object.assign(TARIFF, BASE_TARIFF, best.tariff);
    ratesInfo = { from: best.from, updated: typeof r.updated === 'string' ? r.updated.slice(0, 10) : null };
    return true;
  }

  function r2(x) { return Math.round((x + 1e-9) * 100) / 100; }

  /** Potencia contratada: un número (la misma en punta y valle) o {p1, p2} (P1 = punta/llano, P2 = valle). */
  function kwPair(kw) { return typeof kw === 'number' ? { p1: kw, p2: kw } : kw; }

  /** `t` = TARIFF con `kw` (potencia contratada, ver kwPair) y, si se quiere, power_p1/power_p2/margin_fixed propios (una oferta del mercado libre).
      `bono` = {discount: 0.575, capKwhYear: n} o null. El margen de comercialización va sobre la potencia de punta, como en billing.py. */
  function billFromTotals(days, kwh, energyEur, t, kw, bono) {
    var k = kwPair(kw);
    var power = days * (k.p1 * t.power_p1 + k.p2 * t.power_p2 + k.p1 * t.margin_fixed);
    var financing = days * t.bono_financing_per_day;
    var meter = days * t.meter_rent_per_day;
    function totalFor(discount) {
      var subtotal = power + energyEur + financing - discount;
      var iee = Math.max(subtotal * t.electricity_tax, t.electricity_tax_min_per_kwh * kwh);
      var vat = (subtotal + iee + meter) * t.vat;
      return { subtotal: subtotal, iee: iee, vat: vat, total: subtotal + iee + meter + vat };
    }
    var discount = 0;
    if (bono && bono.discount > 0 && kwh > 0) {
      // Solo se descuenta hasta el tope anual de kWh, prorrateado por días: la parte de energía que cabe en el tope,
      // la potencia y la financiación llevan descuento; lo que se pasa se factura a precio PVPC normal.
      var within = Math.min(1, bono.capKwhYear * days / 365 / kwh);
      discount = bono.discount * (power + financing + energyEur * within);
    }
    var x = totalFor(discount);
    return { days: days, kwh: kwh, power: r2(power), energy: r2(energyEur), financing: r2(financing), discount: r2(discount),
             subtotal: r2(x.subtotal), iee: r2(x.iee), meter: r2(meter), vat: r2(x.vat), total: r2(x.total), withoutBono: r2(totalFor(0).total) };
  }

  /** Tarifa de una oferta del mercado libre: sus precios de potencia, sin margen aparte; el resto es regulado y común. */
  function offerTariff(offer) {
    return Object.assign({}, TARIFF, { power_p1: offer.power_p1, power_p2: offer.power_p2, margin_fixed: 0 });
  }

  L.applyRates = applyRates; L.ratesInfo = function () { return ratesInfo; };
  L.kwPair = kwPair; L.TARIFF = TARIFF; L.billFromTotals = billFromTotals; L.offerTariff = offerTariff;
  if (typeof module !== 'undefined') module.exports = L;
})(typeof self !== 'undefined' ? self : globalThis);
