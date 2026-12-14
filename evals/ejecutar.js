#!/usr/bin/env node
/**
 * Corre un motor sobre un conjunto de reuniones y guarda la salida con sus métricas
 * de uso en evals/resultados/<version>-<motor>-<modelo>-<conjunto>.json
 *
 * Uso:
 *   node evals/ejecutar.js --conjunto desarrollo --motor ia --modelo claude-haiku-5-5 --version v1
 *   node evals/ejecutar.js --conjunto desarrollo --motor reglas
 *   node evals/ejecutar.js --conjunto prueba --motor ia --modelo <id> --version <vN> --confirmo-prueba
 *
 * El conjunto de prueba se corre una sola vez: exige --confirmo-prueba y no sobrescribe un resultado existente.
 */
const fs = require('node:fs');
const path = require('node:path');
const { generarConMotor, MOTORES } = require('../src/motores.js');
const { MODELO_POR_DEFECTO, VERSION_POR_DEFECTO, cargarPrompt } = require('../src/motor-ia.js');
const { cargarEnv } = require('../src/env.js');

const DIR_EVALS = __dirname;
const DIR_RESULTADOS = path.join(DIR_EVALS, 'resultados');
const CONJUNTOS = ['desarrollo', 'prueba'];

function leerArgs(argv) {
  const a = { conjunto: 'desarrollo', motor: 'ia', modelo: MODELO_POR_DEFECTO, version: VERSION_POR_DEFECTO, respaldo: true };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === '--conjunto') a.conjunto = argv[++i];
    else if (x === '--motor') a.motor = argv[++i];
    else if (x === '--modelo') a.modelo = argv[++i];
    else if (x === '--version') a.version = argv[++i];
    else if (x === '--esfuerzo') a.esfuerzo = argv[++i];
    else if (x === '--sin-respaldo') a.respaldo = false;
    else if (x === '--solo') a.solo = argv[++i].split(',');
    else if (x === '--confirmo-prueba') a.confirmoPrueba = true;
    else throw new Error(`Argumento desconocido: ${x}`);
  }
  if (!CONJUNTOS.includes(a.conjunto)) throw new Error(`--conjunto debe ser ${CONJUNTOS.join(' o ')}`);
  if (!MOTORES.includes(a.motor)) throw new Error(`--motor debe ser ${MOTORES.join(' o ')}`);
  if (a.motor === 'reglas') a.modelo = 'sin-modelo';
  return a;
}

function nombreResultado({ version, motor, modelo, conjunto }) {
  const limpio = (s) => String(s).replace(/[^A-Za-z0-9.-]/g, '_');
  return `${limpio(version)}-${motor}-${limpio(modelo)}-${conjunto}`;
}

/** Reuniones del conjunto, leídas de respuestas.json (solo id, archivo y fecha: las respuestas no se pasan al motor). */
function reunionesDelConjunto(conjunto, solo) {
  const { reuniones } = JSON.parse(fs.readFileSync(path.join(DIR_EVALS, 'respuestas.json'), 'utf8'));
  return Object.entries(reuniones)
    .filter(([id, r]) => r.conjunto === conjunto && (!solo || solo.includes(id)))
    .map(([id, r]) => ({ id, archivo: r.archivo, fecha: r.fecha }));
}

async function main() {
  const args = leerArgs(process.argv.slice(2));
  const base = nombreResultado(args);
  const destino = path.join(DIR_RESULTADOS, `${base}.json`);

  if (args.conjunto === 'prueba') {
    if (!args.confirmoPrueba) throw new Error('El conjunto de prueba se corre una sola vez, con la versión elegida. Agrega --confirmo-prueba.');
    if (fs.existsSync(destino)) throw new Error(`Ya existe ${path.relative(process.cwd(), destino)}. El conjunto de prueba no se vuelve a correr.`);
  }
  if (args.motor === 'ia') cargarEnv();
  const prompt = args.motor === 'ia' ? cargarPrompt(args.version) : null;

  const reuniones = reunionesDelConjunto(args.conjunto, args.solo);
  if (!reuniones.length) throw new Error('No hay reuniones para ese conjunto.');
  console.error(`Ejecutando ${base} sobre ${reuniones.length} reuniones…`);

  const salida = {
    version: args.version,
    motor: args.motor,
    modelo: args.motor === 'ia' ? args.modelo : null,
    conjunto: args.conjunto,
    prompt_sha256: prompt ? prompt.sha256 : null,
    esfuerzo: args.esfuerzo || null,
    ejecutado: new Date().toISOString(),
    reuniones: []
  };

  for (const r of reuniones) {
    const texto = fs.readFileSync(path.join(DIR_EVALS, r.archivo), 'utf8');
    try {
      const { acta, meta } = await generarConMotor(texto, { ...args, fecha: r.fecha });
      salida.reuniones.push({
        id: r.id,
        acta,
        tokens_entrada: meta.tokens_entrada,
        tokens_salida: meta.tokens_salida,
        duracion_ms: meta.duracion_ms,
        costo_usd: meta.costo_usd,
        modelo_respuesta: meta.modelo_respuesta || null,
        respaldo: meta.respaldo || false
      });
      const costo = meta.costo_usd == null ? '' : ` · US$ ${meta.costo_usd.toFixed(4)}`;
      console.error(`  ${r.id}: ${acta.compromisos.length} compromisos · ${(meta.duracion_ms / 1000).toFixed(1)} s${costo}`);
    } catch (e) {
      salida.reuniones.push({ id: r.id, error: e.message });
      console.error(`  ${r.id}: ERROR ${e.message}`);
      if (e.estado === 401 || /ANTHROPIC_API_KEY/.test(e.message)) throw e; // sin credenciales no tiene sentido seguir
    }
  }

  const ok = salida.reuniones.filter((r) => !r.error);
  salida.totales = {
    reuniones: salida.reuniones.length,
    errores: salida.reuniones.length - ok.length,
    tokens_entrada: ok.reduce((s, r) => s + r.tokens_entrada, 0),
    tokens_salida: ok.reduce((s, r) => s + r.tokens_salida, 0),
    costo_usd: ok.some((r) => r.costo_usd == null) ? null : Math.round(ok.reduce((s, r) => s + r.costo_usd, 0) * 1e6) / 1e6
  };

  fs.mkdirSync(DIR_RESULTADOS, { recursive: true });
  fs.writeFileSync(destino, JSON.stringify(salida, null, 2) + '\n', 'utf8');
  console.error(`Guardado en ${path.relative(process.cwd(), destino)}${salida.totales.costo_usd != null ? ` · costo total US$ ${salida.totales.costo_usd.toFixed(4)}` : ''}`);
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`Error: ${e.message}`);
    process.exit(1);
  });
}

module.exports = { leerArgs, nombreResultado, reunionesDelConjunto };
