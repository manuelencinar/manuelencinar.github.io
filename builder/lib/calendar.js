/* Calendario de la tarifa 2.0TD: hora de Madrid y periodos punta/llano/valle. Port de `periodof` de domotica/billing.py.
   Scripts clásicos que cuelgan de `Luz` (también se cargan con require() en los tests). */
(function (g) {
  var L = g.Luz = g.Luz || {};
  var TZ = 'Europe/Madrid';
  var fmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short' });
  var WD = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  /** Campos de un instante (ms UTC) en hora de Madrid. wd: 0 = lunes … 6 = domingo. */
  function madrid(ms) {
    var o = {};
    fmt.formatToParts(new Date(ms)).forEach(function (p) { o[p.type] = p.value; });
    var y = +o.year, m = +o.month, d = +o.day;
    return { y: y, m: m, d: d, h: +o.hour, wd: WD[o.weekday], key: y + '-' + pad(m) + '-' + pad(d), month: y + '-' + pad(m) };
  }

  /** Desfase de Madrid respecto a UTC en ms en ese instante (3 600 000 en invierno, 7 200 000 en verano). */
  function offsetMs(ms) {
    var p = madrid(ms);
    return Date.UTC(p.y, p.m - 1, p.d, p.h) - Math.floor(ms / 3600000) * 3600000;
  }

  /** ms UTC de una hora local de Madrid (y, m 1-12, d, h 0-23). En la hora repetida de octubre toma la segunda vuelta no: da la primera. */
  function madridToMs(y, m, d, h) {
    var g0 = Date.UTC(y, m - 1, d, h);
    var t = g0 - offsetMs(g0);
    return g0 - offsetMs(t);
  }

  /** Domingo de Pascua (Meeus/Jones/Butcher), como [mes, día]. */
  function easter(year) {
    var a = year % 19, b = Math.floor(year / 100), c = year % 100;
    var d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), gg = Math.floor((b - f + 1) / 3);
    var h = (19 * a + b - d - gg + 15) % 30, i = Math.floor(c / 4), k = c % 4;
    var l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    var x = h + l - 7 * m + 114;
    return [Math.floor(x / 31), (x % 31) + 1];
  }

  var holidayCache = {};
  /** Festivos nacionales que son valle todo el día en la 2.0TD (1 ene, Viernes Santo, 1 may, 15 ago, 12 oct, 1 nov, 6 dic, 8 dic, 25 dic).
      Igual que en la app de casa: sin contrastar contra el calendario oficial de la CNMC. */
  function holidays(year) {
    if (holidayCache[year]) return holidayCache[year];
    var em = easter(year);
    var good = new Date(Date.UTC(year, em[0] - 1, em[1] - 2));
    var set = {};
    [[1, 1], [5, 1], [8, 15], [10, 12], [11, 1], [12, 6], [12, 8], [12, 25]].forEach(function (md) { set[year + '-' + pad(md[0]) + '-' + pad(md[1])] = true; });
    set[good.getUTCFullYear() + '-' + pad(good.getUTCMonth() + 1) + '-' + pad(good.getUTCDate())] = true;
    return (holidayCache[year] = set);
  }

  /** 1 = punta, 2 = llano, 3 = valle, para el instante `ms` (la hora de inicio de la hora que se mide). */
  function periodOf(ms) {
    var t = madrid(ms);
    if (t.wd >= 5 || holidays(t.y)[t.key]) return 3;
    if ((t.h >= 10 && t.h < 14) || (t.h >= 18 && t.h < 22)) return 1;
    if ((t.h >= 8 && t.h < 10) || (t.h >= 14 && t.h < 18) || t.h >= 22) return 2;
    return 3;
  }

  /** Suma `n` días a una clave 'YYYY-MM-DD' (calendario, sin horas). */
  function addDays(key, n) {
    var p = key.split('-');
    var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + n));
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  }

  L.madrid = madrid; L.madridToMs = madridToMs; L.periodOf = periodOf; L.holidays = holidays; L.addDays = addDays; L.pad = pad;
  if (typeof module !== 'undefined') module.exports = L;
})(typeof self !== 'undefined' ? self : globalThis);
