/**
 * Motor de IA: genera el acta con un modelo de Claude y devuelve la misma
 * estructura que generarActa() del motor de reglas (src/minutas.js).
 *
 * La salida se fuerza a JSON válido con una herramienta estricta (strict tool use):
 * el modelo "llama" a registrar_acta y sus argumentos son el acta.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { llamarClaude } = require('./api.js');
const { calcularCosto } = require('./precios.js');
const { parsearTranscripcion } = require('./minutas.js');

const MODELO_POR_DEFECTO = 'claude-opus-5-5';
const VERSION_POR_DEFECTO = 'v1';
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
// Modelos con respaldo automático del servidor si el modelo rechaza la solicitud (stop_reason "refusal").
const CON_RESPALDO = new Set(['claude-opus-5-5', 'claude-sonnet-5-5']);
const BETA_RESPALDO = 'server-side-fallback-2026-07-01';

class ErrorMotorIA extends Error {
  constructor(mensaje, codigo) {
    super(mensaje);
    this.name = 'ErrorMotorIA';
    this.codigo = codigo;
  }
}

const ITEM = (descripcion) => ({
  type: 'object',
  description: descripcion,
  additionalProperties: false,
  required: ['texto', 'hablante', 'hora'],
  properties: {
    texto: { type: 'string' },
    hablante: { type: 'string', description: 'Quién lo dijo' },
    hora: { type: 'string', description: 'Hora de la línea (hh:mm) o texto vacío' }
  }
});

const HERRAMIENTA = {
  name: 'registrar_acta',
  description: 'Registra el acta estructurada de la reunión. Llamar exactamente una vez.',
  strict: true,
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['asistentes', 'temas', 'decisiones', 'compromisos', 'riesgos', 'pendientes_sin_responsable'],
    properties: {
      asistentes: { type: 'array', items: { type: 'string' } },
      temas: { type: 'array', items: { type: 'string' } },
      decisiones: { type: 'array', items: ITEM('Decisión tomada en la reunión') },
      compromisos: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['tarea', 'responsable', 'fecha', 'hablante', 'hora'],
          properties: {
            tarea: { type: 'string', description: 'Acción en infinitivo' },
            responsable: { type: 'string', description: 'Persona o grupo que asume la tarea' },
            fecha: { anyOf: [{ type: 'string', format: 'date' }, { type: 'null' }], description: 'AAAA-MM-DD o null si no hay plazo' },
            hablante: { type: 'string' },
            hora: { type: 'string' }
          }
        }
      },
      riesgos: { type: 'array', items: ITEM('Riesgo o problema mencionado') },
      pendientes_sin_responsable: { type: 'array', items: ITEM('Tarea mencionada que nadie tomó') }
    }
  }
};

/** Lee el prompt versionado (src/prompts/<version>.md) y su hash, para trazar qué versión produjo cada resultado. */
function cargarPrompt(version = VERSION_POR_DEFECTO) {
  if (!/^v\d+[\w-]*$/.test(version)) throw new ErrorMotorIA(`Versión de prompt inválida: ${version}`, 'version');
  const ruta = path.join(__dirname, 'prompts', `${version}.md`);
  if (!fs.existsSync(ruta)) throw new ErrorMotorIA(`No existe el prompt ${ruta}`, 'version');
  const texto = fs.readFileSync(ruta, 'utf8');
  return { version, texto, sha256: crypto.createHash('sha256').update(texto).digest('hex').slice(0, 12) };
}

function diaSemana(iso) {
  const d = new Date(iso + 'T00:00:00Z');
  return isNaN(d) ? '' : DIAS[d.getUTCDay()];
}

/** Arma el cuerpo de la solicitud. El prompt va en `system` (estable, cacheable) y la reunión en el mensaje. */
function construirSolicitud({ texto, fecha, titulo, modelo, prompt, esfuerzo, respaldo = true }) {
  const contenido = [
    `Fecha de la reunión: ${fecha} (${diaSemana(fecha)})`,
    `Título: ${titulo}`,
    '',
    '<transcripcion>',
    texto.trim(),
    '</transcripcion>',
    '',
    'Registra el acta llamando a la herramienta registrar_acta.'
  ].join('\n');

  const cuerpo = {
    model: modelo,
    max_tokens: 16000,
    system: [{ type: 'text', text: prompt, cache_control: { type: 'ephemeral' } }],
    tools: [HERRAMIENTA],
    tool_choice: { type: 'auto' },
    messages: [{ role: 'user', content: contenido }]
  };
  if (esfuerzo) cuerpo.output_config = { effort: esfuerzo };
  const betas = [];
  if (respaldo && CON_RESPALDO.has(modelo)) {
    cuerpo.fallbacks = 'default';
    betas.push(BETA_RESPALDO);
  }
  return { cuerpo, betas };
}

const esTexto = (v) => typeof v === 'string';
const esFecha = (v) => v === null || (esTexto(v) && /^\d{4}-\d{2}-\d{2}$/.test(v));

/** Valida los argumentos de la herramienta. Devuelve la lista de problemas (vacía = válido). */
function validarEntrada(e) {
  const errores = [];
  if (!e || typeof e !== 'object') return ['la entrada no es un objeto'];
  const lista = (campo, validar) => {
    if (!Array.isArray(e[campo])) return errores.push(`${campo} no es una lista`);
    e[campo].forEach((x, i) => { if (!validar(x)) errores.push(`${campo}[${i}] inválido`); });
  };
  const item = (x) => x && esTexto(x.texto) && esTexto(x.hablante) && esTexto(x.hora);
  lista('asistentes', esTexto);
  lista('temas', esTexto);
  lista('decisiones', item);
  lista('riesgos', item);
  lista('pendientes_sin_responsable', item);
  lista('compromisos', (c) => c && esTexto(c.tarea) && esTexto(c.responsable) && esFecha(c.fecha) && esTexto(c.hablante) && esTexto(c.hora));
  return errores;
}

/**
 * Convierte la respuesta de la API en un acta. Lanza ErrorMotorIA si el modelo
 * rechazó la solicitud, se cortó por max_tokens, no llamó a la herramienta o
 * entregó datos inválidos.
 */
function interpretarRespuesta(respuesta, { titulo, fecha }) {
  if (respuesta.stop_reason === 'refusal') {
    const cat = respuesta.stop_details && respuesta.stop_details.category;
    throw new ErrorMotorIA(`El modelo rechazó la solicitud${cat ? ` (${cat})` : ''}.`, 'rechazo');
  }
  if (respuesta.stop_reason === 'max_tokens') throw new ErrorMotorIA('La respuesta se cortó por max_tokens.', 'max_tokens');

  const bloque = (respuesta.content || []).find((b) => b.type === 'tool_use' && b.name === HERRAMIENTA.name);
  if (!bloque) throw new ErrorMotorIA('El modelo no llamó a la herramienta registrar_acta.', 'sin_herramienta');

  const e = bloque.input;
  const errores = validarEntrada(e);
  if (errores.length) throw new ErrorMotorIA(`Entrada inválida: ${errores.slice(0, 3).join('; ')}`, 'entrada_invalida');

  const fuente = (x) => ({ texto: x.texto, hablante: x.hablante, hora: x.hora });
  return {
    titulo,
    fecha,
    asistentes: e.asistentes,
    temas: e.temas,
    decisiones: e.decisiones.map(fuente),
    compromisos: e.compromisos.map((c, i) => ({
      tarea: c.tarea, responsable: c.responsable, fecha: c.fecha, hablante: c.hablante, hora: c.hora, id: i + 1
    })),
    riesgos: e.riesgos.map(fuente),
    sinResponsable: e.pendientes_sin_responsable.map(fuente)
  };
}

/** True si el servidor usó un modelo de respaldo en esta respuesta. */
function usoRespaldo(respuesta) {
  const bloques = (respuesta.content || []).some((b) => b.type === 'fallback');
  const iteraciones = ((respuesta.usage && respuesta.usage.iterations) || []).some((it) => it.type === 'fallback_message');
  return bloques || iteraciones;
}

/**
 * Genera el acta con IA.
 * @returns {Promise<{acta, meta: {motor, modelo, modelo_respuesta, version_prompt, prompt_sha256,
 *   tokens_entrada, tokens_salida, duracion_ms, costo_usd, respaldo, intentos}}>}
 */
async function generarActaIA(texto, opciones = {}) {
  const {
    modelo = MODELO_POR_DEFECTO,
    version = VERSION_POR_DEFECTO,
    esfuerzo,
    respaldo = true,
    apiKey = process.env.ANTHROPIC_API_KEY,
    fetchImpl,
    esperar
  } = opciones;
  const { meta } = parsearTranscripcion(texto);
  const fecha = meta.fecha || opciones.fecha || new Date().toISOString().slice(0, 10);
  const titulo = meta.titulo || opciones.titulo || 'Reunión sin título';
  const prompt = cargarPrompt(version);
  const { cuerpo, betas } = construirSolicitud({ texto, fecha, titulo, modelo, prompt: prompt.texto, esfuerzo, respaldo });

  const uso = { entrada: 0, salida: 0, costo: 0, costoConocido: true };
  const inicio = Date.now();
  let respuesta;
  let acta;
  let intentos = 0;
  // Con tool_choice "auto" el modelo podría no llamar a la herramienta: se reintenta una vez.
  for (;;) {
    intentos++;
    respuesta = await llamarClaude(cuerpo, { apiKey, betas, fetchImpl, esperar });
    const u = respuesta.usage || {};
    uso.entrada += (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
    uso.salida += u.output_tokens || 0;
    const costo = calcularCosto(respuesta.model || modelo, u);
    if (costo === null) uso.costoConocido = false;
    else uso.costo += costo;
    try {
      acta = interpretarRespuesta(respuesta, { titulo, fecha });
      break;
    } catch (e) {
      if (e.codigo === 'sin_herramienta' && intentos < 2) continue;
      throw e;
    }
  }

  return {
    acta,
    meta: {
      motor: 'ia',
      modelo,
      modelo_respuesta: respuesta.model || modelo,
      version_prompt: prompt.version,
      prompt_sha256: prompt.sha256,
      tokens_entrada: uso.entrada,
      tokens_salida: uso.salida,
      duracion_ms: Date.now() - inicio,
      costo_usd: uso.costoConocido ? Math.round(uso.costo * 1e6) / 1e6 : null,
      respaldo: usoRespaldo(respuesta),
      intentos
    }
  };
}

module.exports = {
  generarActaIA, construirSolicitud, interpretarRespuesta, validarEntrada, cargarPrompt, usoRespaldo,
  HERRAMIENTA, MODELO_POR_DEFECTO, VERSION_POR_DEFECTO, ErrorMotorIA
};
