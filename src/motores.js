/**
 * Punto único para generar un acta con cualquiera de los dos motores.
 * Ambos devuelven { acta, meta } con la misma forma, para que la CLI y las
 * evaluaciones los traten igual.
 */
const { generarActa } = require('./minutas.js');
const { generarActaIA } = require('./motor-ia.js');

const MOTORES = ['reglas', 'ia'];

async function generarConMotor(texto, opciones = {}) {
  const motor = opciones.motor || 'reglas';
  if (!MOTORES.includes(motor)) throw new Error(`Motor desconocido: ${motor}. Usa reglas o ia.`);
  if (motor === 'ia') return generarActaIA(texto, opciones);

  const inicio = Date.now();
  const acta = generarActa(texto, opciones);
  return {
    acta,
    meta: { motor: 'reglas', modelo: null, tokens_entrada: 0, tokens_salida: 0, duracion_ms: Date.now() - inicio, costo_usd: 0 }
  };
}

module.exports = { generarConMotor, MOTORES };
