// Tests del motor de IA con la API simulada: ninguno hace llamadas reales.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const IA = require('../src/motor-ia.js');
const { calcularCosto } = require('../src/precios.js');
const { llamarClaude } = require('../src/api.js');
const { emparejar } = require('../evals/juez.js');

const TRANSCRIPCION = fs.readFileSync(path.join(__dirname, '..', 'ejemplos', 'seguimiento-semanal.txt'), 'utf8');
const sinEspera = async () => {};

/** fetch falso que devuelve las respuestas en orden y guarda las solicitudes. */
function fetchFalso(...respuestas) {
  const llamadas = [];
  const fn = async (url, init) => {
    llamadas.push({ url, init, cuerpo: JSON.parse(init.body) });
    const r = respuestas[Math.min(llamadas.length - 1, respuestas.length - 1)];
    return {
      ok: r.status === undefined || r.status < 400,
      status: r.status || 200,
      headers: { get: (h) => (r.headers || {})[h.toLowerCase()] || null },
      json: async () => r.body
    };
  };
  fn.llamadas = llamadas;
  return fn;
}

const ENTRADA = {
  asistentes: ['Valentina Soto', 'Matías Herrera'],
  temas: ['Comunicaciones'],
  decisiones: [{ texto: 'Se publica después del comité', hablante: 'Fernanda Paredes', hora: '09:06' }],
  compromisos: [
    { tarea: 'Preparar el escaneo de rutas largas', responsable: 'Matías Herrera', fecha: '2026-10-22', hablante: 'Valentina Soto', hora: '09:03' },
    { tarea: 'Coordinar con los dueños de contenido', responsable: 'Fernanda Paredes', fecha: null, hablante: 'Valentina Soto', hora: '09:12' }
  ],
  riesgos: [{ texto: 'Rutas largas en Operaciones', hablante: 'Matías Herrera', hora: '09:01' }],
  pendientes_sin_responsable: [{ texto: 'Confirmar cupo de licencias', hablante: 'Ignacio Morales', hora: '09:11' }]
};

const respuestaHerramienta = (entrada = ENTRADA, extra = {}) => ({
  body: {
    model: 'claude-opus-5-5',
    stop_reason: 'tool_use',
    content: [{ type: 'tool_use', id: 'toolu_1', name: 'registrar_acta', input: entrada }],
    usage: { input_tokens: 1000, output_tokens: 500, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    ...extra
  }
});

test('la solicitud usa herramienta estricta, tool_choice auto y el prompt versionado en system', () => {
  const prompt = IA.cargarPrompt('v1');
  const { cuerpo, betas } = IA.construirSolicitud({ texto: TRANSCRIPCION, fecha: '2026-10-19', titulo: 'X', modelo: 'claude-opus-5-5', prompt: prompt.texto });
  assert.equal(cuerpo.model, 'claude-opus-5-5');
  assert.equal(cuerpo.tools[0].strict, true);
  assert.deepEqual(cuerpo.tool_choice, { type: 'auto' }); // Opus 5.5 rechaza el uso forzado de herramientas
  assert.equal(cuerpo.temperature, undefined);
  assert.match(cuerpo.system[0].text, /esta semana/i);
  assert.match(cuerpo.messages[0].content, /Fecha de la reunión: 2026-10-19 \(lunes\)/);
  assert.equal(cuerpo.fallbacks, 'default');
  assert.deepEqual(betas, ['server-side-fallback-2026-07-01']);
});

test('Haiku no lleva respaldo del servidor y --sin-respaldo lo desactiva', () => {
  const base = { texto: 'x', fecha: '2026-10-19', titulo: 'X', prompt: 'p' };
  assert.equal(IA.construirSolicitud({ ...base, modelo: 'claude-haiku-5-5' }).cuerpo.fallbacks, undefined);
  assert.equal(IA.construirSolicitud({ ...base, modelo: 'claude-opus-5-5', respaldo: false }).cuerpo.fallbacks, undefined);
  assert.deepEqual(IA.construirSolicitud({ ...base, modelo: 'claude-opus-5-5', esfuerzo: 'low' }).cuerpo.output_config, { effort: 'low' });
});

test('convierte la respuesta en la misma estructura que el motor de reglas', async () => {
  const f = fetchFalso(respuestaHerramienta());
  const { acta, meta } = await IA.generarActaIA(TRANSCRIPCION, { apiKey: 'clave-de-prueba', fetchImpl: f, esperar: sinEspera });
  assert.deepEqual(Object.keys(acta).sort(), ['asistentes', 'compromisos', 'decisiones', 'fecha', 'riesgos', 'sinResponsable', 'temas', 'titulo']);
  assert.equal(acta.fecha, '2026-10-19');
  assert.match(acta.titulo, /Seguimiento semanal/);
  assert.deepEqual(acta.compromisos[0], { tarea: 'Preparar el escaneo de rutas largas', responsable: 'Matías Herrera', fecha: '2026-10-22', hablante: 'Valentina Soto', hora: '09:03', id: 1 });
  assert.equal(acta.compromisos[1].fecha, null);
  assert.equal(acta.sinResponsable.length, 1);
  assert.equal(meta.tokens_entrada, 1000);
  assert.equal(meta.tokens_salida, 500);
  assert.equal(meta.costo_usd, 0.014); // 1000 × $4 + 500 × $20 por millón
  assert.equal(meta.version_prompt, 'v1');
  assert.equal(meta.respaldo, false);
  assert.equal(f.llamadas[0].init.headers['x-api-key'], 'clave-de-prueba');
  assert.equal(f.llamadas[0].init.headers['anthropic-version'], '2026-10-21');
});

test('si el modelo no llama a la herramienta, reintenta una vez y suma los tokens', async () => {
  const sinHerramienta = { body: { model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Aquí está el acta…' }], usage: { input_tokens: 800, output_tokens: 100 } } };
  const f = fetchFalso(sinHerramienta, respuestaHerramienta());
  const { meta } = await IA.generarActaIA(TRANSCRIPCION, { apiKey: 'k', fetchImpl: f, esperar: sinEspera });
  assert.equal(meta.intentos, 2);
  assert.equal(meta.tokens_entrada, 1800);
});

test('un rechazo del modelo o un corte por max_tokens son errores claros', async () => {
  const rechazo = { body: { model: 'claude-opus-5-5', stop_reason: 'refusal', stop_details: { category: 'cyber' }, content: [], usage: {} } };
  await assert.rejects(IA.generarActaIA(TRANSCRIPCION, { apiKey: 'k', fetchImpl: fetchFalso(rechazo), esperar: sinEspera }), (e) => e.codigo === 'rechazo' && /cyber/.test(e.message));
  const corte = respuestaHerramienta(ENTRADA, { stop_reason: 'max_tokens' });
  await assert.rejects(IA.generarActaIA(TRANSCRIPCION, { apiKey: 'k', fetchImpl: fetchFalso(corte), esperar: sinEspera }), (e) => e.codigo === 'max_tokens');
});

test('detecta datos inválidos de la herramienta', () => {
  assert.deepEqual(IA.validarEntrada(ENTRADA), []);
  const mala = { ...ENTRADA, compromisos: [{ ...ENTRADA.compromisos[0], fecha: 'el viernes' }] };
  assert.match(IA.validarEntrada(mala)[0], /compromisos\[0\]/);
  assert.throws(() => IA.interpretarRespuesta(respuestaHerramienta(mala).body, { titulo: 'X', fecha: '2026-10-19' }), (e) => e.codigo === 'entrada_invalida');
});

test('detecta cuando respondió el modelo de respaldo', () => {
  assert.equal(IA.usoRespaldo({ content: [{ type: 'fallback', from: { model: 'a' }, to: { model: 'b' } }] }), true);
  assert.equal(IA.usoRespaldo({ content: [], usage: { iterations: [{ type: 'fallback_message' }] } }), true);
  assert.equal(IA.usoRespaldo(respuestaHerramienta().body), false);
});

test('sin clave no se hace ninguna llamada', async () => {
  const f = fetchFalso(respuestaHerramienta());
  await assert.rejects(IA.generarActaIA(TRANSCRIPCION, { apiKey: '', fetchImpl: f }), /ANTHROPIC_API_KEY/);
  assert.equal(f.llamadas.length, 0);
});

test('reintenta los errores 429 y 5xx, pero no los 400', async () => {
  const f = fetchFalso({ status: 429, headers: { 'retry-after': '1' }, body: {} }, { status: 529, body: {} }, respuestaHerramienta());
  const r = await llamarClaude({}, { apiKey: 'k', fetchImpl: f, esperar: sinEspera });
  assert.equal(r.stop_reason, 'tool_use');
  assert.equal(f.llamadas.length, 3);
  const malo = fetchFalso({ status: 400, body: { error: { type: 'invalid_request_error', message: 'mal' } } });
  await assert.rejects(llamarClaude({}, { apiKey: 'k', fetchImpl: malo, esperar: sinEspera }), /400 \(invalid_request_error: mal\)/);
  assert.equal(malo.llamadas.length, 1);
});

test('costos por modelo, con el tramo largo de Haiku y caché', () => {
  assert.equal(calcularCosto('claude-haiku-5-5', { input_tokens: 50000, output_tokens: 1e6 }), 0.505); // 50k × $0,10 + 1M × $0,50
  assert.equal(calcularCosto('claude-haiku-5-5', { input_tokens: 200000, output_tokens: 0 }), 0.1); // 200k × $0,50
  assert.equal(calcularCosto('claude-sonnet-5-5', { input_tokens: 0, cache_read_input_tokens: 1e6, cache_creation_input_tokens: 1e6, output_tokens: 0 }), 2.6);
  assert.equal(calcularCosto('modelo-inexistente', { input_tokens: 10 }), null);
});

test('el juez devuelve un emparejamiento por compromiso extraído', async () => {
  const f = fetchFalso({
    body: {
      model: 'claude-haiku-5-5',
      stop_reason: 'tool_use',
      content: [{ type: 'tool_use', name: 'registrar_emparejamientos', input: { emparejamientos: [
        { extraido: 'c1', referencia: 'R01-02', motivo: 'misma acción' },
        { extraido: 'c2', referencia: 'R99-99', motivo: 'id inexistente' },
        { extraido: 'c9', referencia: 'R01-01', motivo: 'clave inexistente' }
      ] } }],
      usage: { input_tokens: 1000, output_tokens: 100 }
    }
  });
  const referencias = [{ id: 'R01-01', tarea: 'A' }, { id: 'R01-02', tarea: 'B' }];
  const j = await emparejar({ referencias, extraidos: [{ tarea: 'b' }, { tarea: 'z' }, { tarea: 'y' }], apiKey: 'k', fetchImpl: f, esperar: sinEspera });
  assert.deepEqual(Object.fromEntries(Object.entries(j.mapa).map(([k, v]) => [k, v.ref])), { c1: 'R01-02', c2: null, c3: null });
  assert.equal(j.costo_usd, 0.00015);
  assert.deepEqual(f.llamadas[0].cuerpo.tools[0].input_schema.properties.emparejamientos.items.properties.referencia.anyOf[0].enum, ['R01-01', 'R01-02']);
  // Sin compromisos extraídos no se llama a la API.
  const vacio = fetchFalso({ body: {} });
  await emparejar({ referencias, extraidos: [], apiKey: 'k', fetchImpl: vacio });
  assert.equal(vacio.llamadas.length, 0);
});
