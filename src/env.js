/**
 * Lee un archivo .env a mano (sin dependencias) y carga sus variables en process.env.
 * No sobrescribe variables que ya existan en el entorno, y nunca imprime valores.
 */
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');

function cargarEnv(ruta = path.join(RAIZ, '.env')) {
  let texto;
  try {
    texto = fs.readFileSync(ruta, 'utf8');
  } catch (_) {
    return false; // sin .env: se usa solo el entorno
  }
  for (const linea of texto.split(/\r?\n/)) {
    const m = linea.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m || linea.trim().startsWith('#')) continue;
    let valor = m[2];
    if (/^(['"]).*\1$/.test(valor)) valor = valor.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = valor;
  }
  return true;
}

module.exports = { cargarEnv, RAIZ };
