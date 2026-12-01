// Convierte la hoja de ofertas (.xlsx) en offers.json y deja en status.json cómo ha ido, para que la app de administración avise si algo falla.
// En GitHub Actions: SHEET_URL (secreto del repositorio) = enlace de descarga de la hoja. A mano: node builder/build.mjs ruta/a/hoja.xlsx
// Nunca publica una hoja rota: si la descarga o la validación fallan, offers.json se queda como estaba y status.json cuenta qué pasó.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
for (const f of ['calendar', 'billing', 'xlsx', 'offers']) require(join(here, `lib/${f}.js`));   // cuelgan de globalThis.Luz
const L = globalThis.Luz;

const outDir = process.env.OUT_DIR || process.cwd();
const readJson = (name) => { try { return JSON.parse(readFileSync(join(outDir, name), 'utf8')); } catch { return null; } };
const old = readJson('offers.json'), oldStatus = readJson('status.json');

const status = { checked: new Date().toISOString(), ok: false, error: null, offers: null, sheetDate: null, changed: false, lastOk: oldStatus?.lastOk ?? null };

// Los mensajes de error no llevan nunca el enlace de la hoja.
async function loadSheet() {
  const file = process.argv[2];
  if (file) return new Uint8Array(readFileSync(file));
  const url = (process.env.SHEET_URL || '').replace(/^[\s﻿]+|[\s﻿]+$/g, '');   // un salto de línea o BOM al guardar el secreto lo invalidaría
  if (!url) throw new Error('falta el secreto SHEET_URL en el repositorio');
  let res;
  try { res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(60000) }); }
  catch (e) {
    // Sin enseñar el enlace: solo su forma, para poder arreglar un secreto mal guardado.
    const shape = e.cause?.code === 'ERR_INVALID_URL' ? ` (el secreto mide ${url.length} caracteres y ${/^https:\/\//.test(url) ? 'empieza por https://' : 'NO empieza por https://'})` : '';
    throw new Error('no se pudo descargar la hoja de Dropbox (' + (e.cause?.code || e.name) + ')' + shape);
  }
  if (!res.ok) throw new Error('Dropbox respondió ' + res.status + ' al descargar la hoja (¿bloquea las descargas desde GitHub o caducó el enlace?)');
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > 8 * 1024 * 1024) throw new Error('el fichero descargado es demasiado grande para ser la hoja');
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error('Dropbox no devolvió un .xlsx (¿página de bloqueo o enlace caducado?)');
  return bytes;
}

try {
  const parsed = L.parseOffers(await L.readSheet(await loadSheet()));
  L.validateOffers(parsed);
  // Una caída brusca del número de ofertas casi siempre es una hoja rota, no que de verdad queden menos.
  if (old && parsed.offers.length < Math.max(5, Math.floor(old.offers.length / 2)))
    throw new Error('la hoja trae ' + parsed.offers.length + ' ofertas y había ' + old.offers.length + ': no se publica');
  const same = old && JSON.stringify(old.offers) === JSON.stringify(parsed.offers) && old.sheetDate === parsed.sheetDate;
  if (!same) {
    writeFileSync(join(outDir, 'offers.json'), JSON.stringify({ v: 1, generated: status.checked.slice(0, 10), sheetDate: parsed.sheetDate, offers: parsed.offers }, null, 1) + '\n', 'utf8');
  }
  Object.assign(status, { ok: true, offers: parsed.offers.length, sheetDate: parsed.sheetDate, changed: !same, lastOk: status.checked });
  console.log(same ? 'sin cambios' : 'offers.json actualizado', '-', parsed.offers.length, 'ofertas');
} catch (e) {
  status.error = String(e.message || e).slice(0, 300);
  status.offers = old?.offers?.length ?? null; status.sheetDate = old?.sheetDate ?? null;
  console.error('ERROR:', status.error);
}
writeFileSync(join(outDir, 'status.json'), JSON.stringify(status, null, 1) + '\n', 'utf8');
process.exitCode = status.ok ? 0 : 1;
