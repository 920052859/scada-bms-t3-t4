(function (root) {
'use strict';
// Parámetros NO secretos del dashboard. Nunca escribir aquí claves, hashes ni tokens.
// APPS_SCRIPT_URL: pegar la URL completa de la aplicación web desplegada (termina en /exec).
// Vacía = modo local (solo este dispositivo).
const config = Object.freeze({
  APPS_SCRIPT_URL: 'https://script.google.com/macros/s/AKfycbyqkxKRWA8W6PoPyEbCWwMdK3tC_4dDs1HbnL-zpkjoKwA4mECSQLEZMkJdinICWC2Rtg/exec',
  TIMEOUT_MS: 20000,
  TIMEZONE: 'America/Lima'
});
if (typeof module !== 'undefined' && module.exports) module.exports = config; else root.SCADA_CONFIG = config;
})(globalThis);
