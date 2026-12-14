/**
 * Juez LLM: decide qué compromiso extraído corresponde a cuál de la referencia.
 * No puntúa responsable ni fecha (eso lo hace evals/puntaje.js con código).
 */
const { llamarClaude } = require('../src/api.js');
const { calcularCosto } = require('../src/precios.js');

const MODELO_JUEZ = 'claude-haiku-5-5';

const INSTRUCCIONES = `Eres un evaluador. Recibirás dos listas de compromisos de una misma reunión:
- REFERENCIA: los compromisos correctos, cada uno con un id.
- EXTRAIDOS: los que detectó un sistema automático, cada uno con una clave (c1, c2, …).

Para cada compromiso extraído, decide a qué compromiso de la referencia corresponde, o si no corresponde a ninguno (null).

Reglas:
- Corresponde si describe la MISMA acción, aunque cambie la redacción.
- Ignora el responsable y la fecha: se evalúan por separado. Solo importa si es la misma acción.
- Una acción distinta, más general o que no está en la referencia es null.
- Si dos extraídos describen la misma acción de la referencia (duplicado o división), asigna ambos a ese id. No elijas por ellos.
- Responde llamando una sola vez a la herramienta registrar_emparejamientos, con una entrada por cada compromiso extraído.`;

function herramienta(idsReferencia) {
  return {
    name: 'registrar_emparejamientos',
    description: 'Registra a qué compromiso de la referencia corresponde cada compromiso extraído.',
    strict: true,
    input_schema: {
      type: 'object',
      additionalProperties: false,
      required: ['emparejamientos'],
      properties: {
        emparejamientos: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['extraido', 'referencia', 'motivo'],
            properties: {
              extraido: { type: 'string', description: 'Clave del compromiso extraído (c1, c2, …)' },
              referencia: { anyOf: [{ type: 'string', enum: idsReferencia }, { type: 'null' }] },
              motivo: { type: 'string', description: 'Justificación breve' }
            }
          }
        }
      }
    }
  };
}

/**
 * @returns {Promise<{mapa: Object<string, {ref, motivo}>, tokens_entrada, tokens_salida, costo_usd}>}
 */
async function emparejar({ referencias, extraidos, modelo = MODELO_JUEZ, apiKey, fetchImpl, esperar }) {
  const vacio = { mapa: {}, tokens_entrada: 0, tokens_salida: 0, costo_usd: 0 };
  extraidos.forEach((_, i) => (vacio.mapa[`c${i + 1}`] = { ref: null, motivo: 'sin referencia' }));
  if (!extraidos.length || !referencias.length) return vacio;

  const ids = referencias.map((r) => r.id);
  const contenido = [
    'REFERENCIA:',
    ...referencias.map((r) => `- ${r.id}: ${r.tarea}`),
    '',
    'EXTRAIDOS:',
    ...extraidos.map((c, i) => `- c${i + 1}: ${c.tarea}`)
  ].join('\n');

  const respuesta = await llamarClaude({
    model: modelo,
    max_tokens: 4000,
    system: INSTRUCCIONES,
    tools: [herramienta(ids)],
    tool_choice: { type: 'auto' },
    messages: [{ role: 'user', content: contenido }]
  }, { apiKey, fetchImpl, esperar });

  if (respuesta.stop_reason === 'refusal' || respuesta.stop_reason === 'max_tokens') {
    throw new Error(`El juez no terminó (stop_reason: ${respuesta.stop_reason}).`);
  }
  const bloque = (respuesta.content || []).find((b) => b.type === 'tool_use' && b.name === 'registrar_emparejamientos');
  if (!bloque || !Array.isArray(bloque.input && bloque.input.emparejamientos)) {
    throw new Error('El juez no llamó a la herramienta registrar_emparejamientos.');
  }

  const mapa = { ...vacio.mapa };
  for (const e of bloque.input.emparejamientos) {
    if (!(e.extraido in mapa)) continue; // clave que no existe: se ignora
    mapa[e.extraido] = { ref: ids.includes(e.referencia) ? e.referencia : null, motivo: String(e.motivo || '') };
  }
  const u = respuesta.usage || {};
  return {
    mapa,
    tokens_entrada: (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0),
    tokens_salida: u.output_tokens || 0,
    costo_usd: calcularCosto(respuesta.model || modelo, u)
  };
}

module.exports = { emparejar, MODELO_JUEZ, INSTRUCCIONES };
