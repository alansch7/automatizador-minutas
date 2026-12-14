/**
 * Precios de la API de Anthropic en USD por millón de tokens (tarifa estándar, sin Batch).
 *
 * Fuente: https://platform.claude.com/docs/en/about-claude/pricing
 * Consultado: 2026-12-14. Revisar antes de publicar cifras nuevas: los precios cambian.
 *
 * - entrada:        tokens de entrada que no vienen de caché
 * - cacheEscritura: escritura en la caché de 5 minutos
 * - cacheLectura:   lectura desde caché
 * - salida:         tokens de salida (incluye el razonamiento del modelo)
 * Claude Haiku 5.5 cobra más cuando el prompt supera los 100.000 tokens.
 */
const PRECIOS = {
  'claude-opus-5-5': { entrada: 4, cacheEscritura: 5, cacheLectura: 0.2, salida: 20 },
  'claude-sonnet-5-5': { entrada: 2, cacheEscritura: 2.5, cacheLectura: 0.1, salida: 10 },
  'claude-haiku-5-5': {
    entrada: 0.1, cacheEscritura: 0.125, cacheLectura: 0.01, salida: 0.5,
    largo: { umbral: 100000, entrada: 0.5, cacheEscritura: 0.625, cacheLectura: 0.05, salida: 2.5 }
  },
  'claude-opus-5': { entrada: 5, cacheEscritura: 6.25, cacheLectura: 0.5, salida: 25 },
  'claude-sonnet-5': { entrada: 2, cacheEscritura: 2.5, cacheLectura: 0.2, salida: 10 }
};

/**
 * Costo en USD de una respuesta a partir de su `usage`.
 * Devuelve null si el modelo no está en la tabla, para no informar un costo inventado.
 */
function calcularCosto(modelo, uso) {
  let p = PRECIOS[modelo];
  if (!p || !uso) return null;
  const entrada = uso.input_tokens || 0;
  const escritura = uso.cache_creation_input_tokens || 0;
  const lectura = uso.cache_read_input_tokens || 0;
  if (p.largo && entrada + escritura + lectura > p.largo.umbral) p = p.largo;
  const usd = (entrada * p.entrada + escritura * p.cacheEscritura + lectura * p.cacheLectura + (uso.output_tokens || 0) * p.salida) / 1e6;
  return Math.round(usd * 1e6) / 1e6;
}

module.exports = { PRECIOS, calcularCosto };
