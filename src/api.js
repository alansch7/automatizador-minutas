/**
 * Cliente mínimo de la API de Mensajes de Anthropic con fetch nativo (Node 18+).
 * Reintenta errores transitorios (429, 5xx y fallas de red) con espera exponencial
 * o la que indique el encabezado retry-after.
 */
const URL_API = 'https://api.anthropic.com/v1/messages';
const VERSION_API = '2026-10-21';

class ErrorApi extends Error {
  constructor(mensaje, estado) {
    super(mensaje);
    this.name = 'ErrorApi';
    this.estado = estado;
  }
}

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Envía una solicitud a /v1/messages y devuelve el JSON de la respuesta.
 * @param {object} cuerpo cuerpo de la solicitud
 * @param {{apiKey: string, betas?: string[], fetchImpl?: Function, reintentos?: number, esperar?: Function}} opciones
 */
async function llamarClaude(cuerpo, { apiKey, betas = [], fetchImpl = globalThis.fetch, reintentos = 3, esperar = dormir } = {}) {
  if (!apiKey) {
    throw new ErrorApi('Falta la variable ANTHROPIC_API_KEY. Agrégala al archivo .env (ver .env.example).');
  }
  const encabezados = {
    'content-type': 'application/json',
    'x-api-key': apiKey,
    'anthropic-version': VERSION_API
  };
  if (betas.length) encabezados['anthropic-beta'] = betas.join(',');

  for (let intento = 0; ; intento++) {
    let res;
    try {
      res = await fetchImpl(URL_API, { method: 'POST', headers: encabezados, body: JSON.stringify(cuerpo) });
    } catch (e) {
      if (intento < reintentos) {
        await esperar(1000 * 2 ** intento);
        continue;
      }
      throw new ErrorApi(`No se pudo conectar con la API: ${e.message}`);
    }
    if (res.ok) return res.json();

    const reintentable = res.status === 429 || res.status >= 500;
    if (reintentable && intento < reintentos) {
      const espera = Number(res.headers && res.headers.get && res.headers.get('retry-after'));
      await esperar(espera > 0 ? espera * 1000 : 1000 * 2 ** intento);
      continue;
    }
    let detalle = '';
    try {
      const err = await res.json();
      detalle = err && err.error ? `${err.error.type}: ${err.error.message}` : '';
    } catch (_) { /* cuerpo no JSON */ }
    throw new ErrorApi(`La API respondió ${res.status}${detalle ? ` (${detalle})` : ''}`, res.status);
  }
}

module.exports = { llamarClaude, ErrorApi, URL_API, VERSION_API };
