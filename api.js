(function (root) {
'use strict';
// Cliente desacoplado del backend Apps Script. Sin dependencias; exportable en Node y navegador.
// Lecturas: GET sin cabeceras personalizadas. Escrituras: POST text/plain con la clave operativa,
// que se pide una vez por sesión y vive solo en sessionStorage (nunca en almacenamiento persistente).

const OFFICIAL_ORDER = Object.freeze(['PV11','E12','PV12','E13','PV13','E14','PV14','E15','PV15','E16','PV16','E17','PV17','E18','PV18','E19','PV19']);
const KEY_STORAGE = 'scada-bms-sesion-operativa';
const DEFAULT_TIMEOUT_MS = 20000;
const CLOSE_FRONTS = Object.freeze(['PV18', 'E19']);
// Límites de texto: mismos valores que LIMITES en AppsScript/Code.gs (la prueba estática los compara). El frontend rechaza, nunca trunca.
const LIMITS = Object.freeze({ unidad: 40, responsable: 80, tag: 90, comentario: 1000 });
// Versiones del backend que este cliente acepta, definidas de forma explícita: VERSION_CODIGO y VERSION_ESQUEMA de Code.gs.
// Igualdad exacta: si el backend cambia, este cliente debe revisarse y actualizarse a propósito.
const EXPECTED_VERSIONS = Object.freeze({ codigo: '2.0.0', esquema: '1.0' });
const URL_MESSAGE = 'URL inválida: use la URL completa de la aplicación web, https://script.google.com/macros/s/<ID>/exec, que termina en /exec (no el ID del proyecto ni una URL /dev).';
const EXEC_URL = /^https:\/\/script\.google\.com\/(?:a\/macros\/[A-Za-z0-9._-]+\/|macros\/)s\/([A-Za-z0-9_-]{20,})\/exec$/;
const PROJECT_ID_SHAPE = /^1[A-Za-z0-9_-]{40,}$/;

class ApiError extends Error {
  constructor(code, message) { super(message); this.name = 'ApiError'; this.code = code; }
}

function validateUrl(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return { ok: false, configured: false, error: 'Backend no configurado: APPS_SCRIPT_URL está vacío.' };
  const m = EXEC_URL.exec(text);
  if (!m || PROJECT_ID_SHAPE.test(m[1])) return { ok: false, configured: true, error: URL_MESSAGE };
  return { ok: true, configured: true, url: text };
}

function validDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number), t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

// Identificador de operación generado por el cliente; se reutiliza solo en reintentos tras un error ambiguo.
function newRequestId() {
  const c = root.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const part = () => Math.random().toString(36).slice(2, 10).padEnd(8, '0');
  return `${Date.now().toString(36)}-${part()}-${part()}`;
}

function defaultStorage() {
  try { return root.sessionStorage || null; } catch { return null; }
}

function createClient(opts = {}) {
  const check = validateUrl(opts.url);
  const fetchFn = opts.fetch || (typeof root.fetch === 'function' ? root.fetch.bind(root) : null);
  const storage = opts.storage === undefined ? defaultStorage() : opts.storage;
  const ask = opts.ask || (typeof root.prompt === 'function' ? m => root.prompt(m) : () => null);
  const timeoutMs = Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0 ? opts.timeoutMs : DEFAULT_TIMEOUT_MS;

  function ready() {
    if (!check.configured) throw new ApiError('NO_CONFIGURADO', check.error);
    if (!check.ok) throw new ApiError('URL_INVALIDA', check.error);
    if (!fetchFn) throw new ApiError('RED', 'Este navegador no ofrece fetch.');
  }

  async function request(url, init) {
    const ctl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, timeoutMs);
    let res, text;
    try {
      res = await fetchFn(url, { ...init, signal: ctl.signal });
      if (!res.ok) throw new ApiError('HTTP', `El servidor respondió HTTP ${res.status}.`);
      text = await res.text();
    } catch (e) {
      if (e instanceof ApiError) throw e;
      if (timedOut) throw new ApiError('TIMEOUT', `El servidor no respondió en ${Math.round(timeoutMs / 1000)} s.`);
      throw new ApiError('RED', 'No se pudo conectar con el servidor.');
    } finally { clearTimeout(timer); }
    let body;
    try { body = JSON.parse(text); } catch { throw new ApiError('NO_JSON', 'La respuesta del servidor no es JSON (¿acceso de la aplicación web mal configurado?).'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError('NO_JSON', 'La respuesta del servidor no es un objeto JSON.');
    if (body.ok === false) throw new ApiError(body.code || 'SERVIDOR', body.error || 'El servidor rechazó la operación.');
    return body;
  }

  async function get(action, params = {}) {
    ready();
    const q = new URLSearchParams({ action, ...params }).toString();
    return request(`${check.url}?${q}`, { method: 'GET' });
  }

  async function dated(action, date) {
    ready();
    if (!validDate(date)) throw new ApiError('FECHA', 'Fecha inválida: use YYYY-MM-DD.');
    return get(action, { date });
  }

  async function operatorKey() {
    const saved = storage && storage.getItem(KEY_STORAGE);
    if (saved) return saved;
    const typed = await ask('Clave operativa para escribir en el servidor (se conserva solo en esta pestaña):');
    const key = typeof typed === 'string' ? typed.trim() : '';
    if (!key) throw new ApiError('SIN_CLAVE', 'Escritura cancelada: no se ingresó la clave operativa.');
    if (storage) { try { storage.setItem(KEY_STORAGE, key); } catch { /* sin almacenamiento: se pedirá de nuevo */ } }
    return key;
  }

  async function post(action, data) {
    ready();
    const key = await operatorKey();
    try {
      return await request(check.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action, key, data }) });
    } catch (e) {
      if (e.code === 'CLAVE_INVALIDA' && storage) { try { storage.removeItem(KEY_STORAGE); } catch { /* nada */ } }
      throw e;
    }
  }

  const str = v => (v === undefined || v === null ? undefined : String(v).trim());
  return {
    configured: check.configured, valid: check.ok, timeoutMs,
    health: () => get('health'),
    bootstrap: () => get('bootstrap'),
    state: date => dated('state', date),
    dailyReport: date => dated('daily_report', date),
    createPlan: p => post('create_plan', { fecha: p.date, frente: p.front, cuadrilla: p.crew === undefined ? undefined : String(p.crew), actividad_id: p.act, meta: p.goal === undefined ? undefined : Number(p.goal), unidad: str(p.unit), request_id: p.requestId }),
    confirmPlan: c => post('confirm_plan', { plan_id: c.planId, cantidad: Number(c.qty), incremento_pp: Number(c.delta), responsable: str(c.who), comentario: str(c.note) ?? '', request_id: c.requestId }),
    saveProtocol: r => post('save_protocol', { fecha: r.date, frente: r.front, codigo: r.code, tag: str(r.tag), estado: r.state, comentario: str(r.note) ?? '', request_id: r.requestId })
  };
}

// Filas del Sheet (nombres de columna) -> modelo del frontend.
function mapState(body) {
  const list = k => (Array.isArray(body && body[k]) ? body[k] : []);
  return {
    plans: list('planes').map(r => ({ id: String(r.id), date: String(r.fecha), front: String(r.frente), crew: String(r.cuadrilla), act: String(r.actividad_id), goal: Number(r.meta), unit: String(r.unidad) })),
    confirms: list('confirmaciones').map(r => ({ id: String(r.id), planId: String(r.plan_id), date: String(r.fecha), front: String(r.frente), act: String(r.actividad_id), qty: Number(r.cantidad), delta: Number(r.incremento_pp), who: String(r.responsable), note: String(r.comentario ?? ''), at: String(r.registrado_en ?? '') })),
    protocols: list('protocolos').map(r => ({ id: String(r.id), date: String(r.fecha), front: String(r.frente), code: String(r.codigo), tag: String(r.tag), state: String(r.estado), note: String(r.comentario ?? ''), at: String(r.registrado_en ?? '') }))
  };
}

const shown = v => (v === undefined ? 'vacío' : JSON.stringify(v));

// Compara el bootstrap del servidor con los datos locales (datos.js). Devuelve lista de problemas; vacía = coherente.
function checkBootstrap(local, boot) {
  const problems = [];
  if (!boot || boot.ok !== true || !Array.isArray(boot.frentes) || !Array.isArray(boot.actividades) || !Array.isArray(boot.catalogo)) {
    return ['Respuesta de bootstrap incompleta.'];
  }
  if (boot.version_codigo !== EXPECTED_VERSIONS.codigo) problems.push(`Versión de código del servidor incompatible: se esperaba ${EXPECTED_VERSIONS.codigo} y llegó ${shown(boot.version_codigo)}.`);
  if (boot.version_esquema !== EXPECTED_VERSIONS.esquema) problems.push(`Versión de esquema del servidor incompatible: se esperaba ${EXPECTED_VERSIONS.esquema} y llegó ${shown(boot.version_esquema)}.`);
  const order = OFFICIAL_ORDER.join(',');
  const remote = boot.frentes.map(f => f.id).join(',');
  if (remote !== order) problems.push(`El orden de frentes del servidor no es el oficial (${remote || 'vacío'}).`);
  if (Array.isArray(boot.orden_oficial) && boot.orden_oficial.join(',') !== order) problems.push('El orden oficial declarado por el servidor difiere del local.');
  if (local.fronts.map(f => f.id).join(',') !== order) problems.push('El orden de frentes local no es el oficial.');
  // Por frente: orden, tipo, activo, nombre, inicio, fin y WBS (el tramo no se compara: el frontend no lo usa).
  local.fronts.forEach((f, i) => {
    const r = boot.frentes[i];
    if (!r || typeof r !== 'object' || r.id !== f.id) return; // ya reportado como diferencia de orden/identidad
    const diff = [['orden', r.orden, i + 1], ['tipo', r.tipo, f.pv ? 'pozo' : 'estacion'], ['nombre', r.nombre, f.name], ['inicio_plan', r.inicio_plan, f.from_], ['fin_plan', r.fin_plan, f.to], ['wbs', r.wbs, f.wbs]];
    for (const [campo, got, want] of diff) if (got === undefined || got === null || String(got) !== String(want)) problems.push(`Frente ${f.id}: ${campo} del servidor (${shown(got)}) difiere del local (${want}).`);
    if (r.activo !== true) problems.push(`Frente ${f.id}: debe estar activo=true en el servidor (llegó ${shown(r.activo)}).`);
  });
  for (const tipo of ['pozo', 'estacion']) {
    const front = local.fronts.find(f => (tipo === 'pozo') === !!f.pv);
    const mine = (front ? front.acts : []).map(a => ({ id: a.key, peso: a.peso, close: !!a.close }));
    const theirs = boot.actividades.filter(a => a.tipo_frente === tipo && a.activo !== false).map(a => ({ id: a.actividad_id, peso: Number(a.peso), close: a.cierre_documental === true }));
    if (mine.length !== theirs.length || mine.some((a, i) => a.id !== theirs[i].id)) { problems.push(`Las actividades de ${tipo} difieren de las locales.`); continue; }
    mine.forEach((a, i) => {
      if (Math.abs(a.peso - theirs[i].peso) > 1e-9) problems.push(`El peso de ${tipo}/${a.id} difiere del local.`);
      if (a.close !== theirs[i].close) problems.push(`La aplicabilidad (cierre documental) de ${tipo}/${a.id} difiere del local.`);
    });
  }
  const cat = list => list.map(c => c.code || c.codigo).join(',');
  if (cat(local.catalog) !== cat(boot.catalogo.filter(c => c.activo !== false))) problems.push('El catálogo de protocolos del servidor difiere del local.');
  return problems;
}

// Intenta conectar. Nunca lanza: devuelve { mode: 'connected' | 'local' | 'error', client, message, health }.
async function connect(opts = {}) {
  const check = validateUrl(opts.url);
  if (!check.configured) return { mode: 'local', client: null, message: 'Backend no configurado: modo local, solo este dispositivo.' };
  if (!check.ok) return { mode: 'error', client: null, message: check.error };
  const client = createClient(opts);
  try {
    const health = await client.health();
    if (Array.isArray(health.hojas) && health.hojas.some(h => !h.existe)) {
      return { mode: 'error', client: null, message: 'Faltan hojas en el libro: ejecute configurar() en Apps Script.' };
    }
    const problems = checkBootstrap(opts.local, await client.bootstrap());
    if (problems.length) return { mode: 'error', client: null, message: `Catálogos incompatibles con el servidor: ${problems.join(' ')}` };
    return { mode: 'connected', client, health, message: 'Conectado al servidor.' };
  } catch (e) {
    return { mode: 'error', client: null, message: e.message || 'No se pudo conectar con el servidor.' };
  }
}

const api = { OFFICIAL_ORDER, CLOSE_FRONTS, LIMITS, EXPECTED_VERSIONS, KEY_STORAGE, validDate, ApiError, newRequestId, validateUrl, createClient, mapState, checkBootstrap, connect };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SCADAAPI = api;
})(globalThis);
