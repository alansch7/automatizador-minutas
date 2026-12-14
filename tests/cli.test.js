// La CLI se prueba con el motor de reglas. El motor de IA solo se prueba sin clave,
// para confirmar que falla antes de llamar a la API.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { nombreResultado } = require('../evals/ejecutar.js');

const RAIZ = path.join(__dirname, '..');
const correr = (args, env = {}) =>
  spawnSync(process.execPath, args, { cwd: RAIZ, encoding: 'utf8', env: { ...process.env, ANTHROPIC_API_KEY: '', ...env } });

test('CLI con --motor reglas genera el acta en JSON', () => {
  const r = correr(['src/cli.js', 'ejemplos/seguimiento-semanal.txt', '--motor', 'reglas', '--json']);
  assert.equal(r.status, 0, r.stderr);
  const acta = JSON.parse(r.stdout);
  assert.equal(acta.compromisos.length, 6);
  assert.equal(acta.compromisos[0].responsable, 'Matías Herrera');
  assert.equal(acta.motor, undefined); // el JSON del motor de reglas no cambia
});

test('CLI sin --motor usa reglas y produce Markdown', () => {
  const r = correr(['src/cli.js', 'ejemplos/comite-cambios.txt']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^# Acta: Comité de cambios/);
});

test('CLI rechaza un motor desconocido', () => {
  const r = correr(['src/cli.js', 'ejemplos/comite-cambios.txt', '--motor', 'magia']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Motor desconocido: magia/);
});

test('CLI con --motor ia y sin clave falla con un mensaje claro', () => {
  const r = correr(['src/cli.js', 'ejemplos/comite-cambios.txt', '--motor', 'ia']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Falta la variable ANTHROPIC_API_KEY/);
});

test('ejecutar.js protege el conjunto de prueba y nombra los resultados', () => {
  const r = correr(['evals/ejecutar.js', '--conjunto', 'prueba', '--motor', 'reglas']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--confirmo-prueba/);
  assert.equal(nombreResultado({ version: 'v1', motor: 'ia', modelo: 'claude-haiku-5-5', conjunto: 'desarrollo' }), 'v1-ia-claude-haiku-5-5-desarrollo');
});
