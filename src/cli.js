#!/usr/bin/env node
/**
 * Uso:
 *   node src/cli.js <transcripcion.txt> [--motor reglas|ia] [--modelo claude-opus-5-5]
 *                   [--version v1] [--esfuerzo low|medium|high] [--sin-respaldo]
 *                   [--json] [--salida acta.md] [--fecha AAAA-MM-DD] [--titulo "..."]
 * Sin archivo, lee la transcripción desde stdin.
 * El motor de IA lee ANTHROPIC_API_KEY del entorno o del archivo .env.
 */
const fs = require('node:fs');
const { aMarkdown } = require('./minutas.js');
const { generarConMotor } = require('./motores.js');
const { MODELO_POR_DEFECTO, VERSION_POR_DEFECTO } = require('./motor-ia.js');
const { cargarEnv } = require('./env.js');

const AYUDA = `Uso: node src/cli.js <transcripcion.txt> [opciones]

  --motor reglas|ia     motor de extracción (por defecto: reglas)
  --modelo <id>         modelo de Claude para el motor ia (por defecto: ${MODELO_POR_DEFECTO})
  --version <vN>        versión del prompt en src/prompts/ (por defecto: ${VERSION_POR_DEFECTO})
  --esfuerzo <nivel>    esfuerzo del modelo (low, medium, high, xhigh, max)
  --sin-respaldo        no usar el modelo de respaldo del servidor si el modelo rechaza la solicitud
  --json                salida en JSON en lugar de Markdown
  --salida, -o <ruta>   guardar en un archivo
  --fecha AAAA-MM-DD    fecha por defecto si la transcripción no la trae
  --titulo "..."        título por defecto si la transcripción no lo trae`;

function leerArgs(argv) {
  const args = { archivo: null, json: false, salida: null, fecha: undefined, titulo: undefined, motor: 'reglas', respaldo: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') args.json = true;
    else if (a === '--salida' || a === '-o') args.salida = argv[++i];
    else if (a === '--fecha') args.fecha = argv[++i];
    else if (a === '--titulo') args.titulo = argv[++i];
    else if (a === '--motor') args.motor = argv[++i];
    else if (a === '--modelo') args.modelo = argv[++i];
    else if (a === '--version') args.version = argv[++i];
    else if (a === '--esfuerzo') args.esfuerzo = argv[++i];
    else if (a === '--sin-respaldo') args.respaldo = false;
    else if (a === '--help' || a === '-h') args.ayuda = true;
    else args.archivo = a;
  }
  return args;
}

async function main() {
  const args = leerArgs(process.argv.slice(2));
  if (args.ayuda) {
    console.log(AYUDA);
    return;
  }
  if (args.motor === 'ia') cargarEnv();

  const texto = fs.readFileSync(args.archivo || 0, 'utf8');
  const { acta, meta } = await generarConMotor(texto, args);
  // En JSON, el motor de IA agrega sus métricas (modelo, tokens, costo) en el campo "motor".
  const datos = meta.motor === 'ia' ? { ...acta, motor: meta } : acta;
  const salida = args.json ? JSON.stringify(datos, null, 2) + '\n' : aMarkdown(acta);

  if (meta.motor === 'ia') {
    const costo = meta.costo_usd === null ? 'costo desconocido' : `US$ ${meta.costo_usd.toFixed(4)}`;
    console.error(`IA: ${meta.modelo_respuesta} · prompt ${meta.version_prompt} · ${meta.tokens_entrada} tokens de entrada, ${meta.tokens_salida} de salida · ${(meta.duracion_ms / 1000).toFixed(1)} s · ${costo}${meta.respaldo ? ' · respondió el modelo de respaldo' : ''}`);
  }
  if (args.salida) {
    fs.mkdirSync(require('node:path').dirname(args.salida), { recursive: true });
    fs.writeFileSync(args.salida, salida, 'utf8');
    console.error(`Acta guardada en ${args.salida} (${acta.compromisos.length} compromisos, ${acta.decisiones.length} decisiones).`);
  } else {
    process.stdout.write(salida);
  }
}

main().catch((e) => {
  console.error(`Error: ${e.message}`);
  process.exit(1);
});
