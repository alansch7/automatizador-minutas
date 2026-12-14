#!/usr/bin/env node
/**
 * Compara los resultados de evals/resultados/ contra respuestas.json siguiendo evals/REGLAS.md.
 *
 * 1. Emparejamiento: correcciones manuales (evals/correcciones.json) > juez LLM (en caché).
 * 2. Puntaje determinista: responsable, fecha, duplicados y métricas (evals/puntaje.js).
 * 3. Salidas: <resultado>.emparejamientos.csv para revisar, <resultado>.juez.json (caché del juez)
 *    y evals/RESULTADOS.md con una fila por motor, modelo y versión.
 *
 * Uso:
 *   node evals/puntuar.js                       puntúa todos los resultados
 *   node evals/puntuar.js --resultados v1-ia-claude-haiku-5-5-desarrollo
 *   node evals/puntuar.js --juez claude-haiku-5-5 --rejuzgar
 *   node evals/puntuar.js --sin-juez            sin llamar a la API: solo caché y correcciones
 */
const fs = require('node:fs');
const path = require('node:path');
const { puntuarReunion, agregar } = require('./puntaje.js');
const { emparejar, MODELO_JUEZ } = require('./juez.js');
const { cargarEnv } = require('../src/env.js');

const DIR_EVALS = __dirname;
const DIR_RESULTADOS = path.join(DIR_EVALS, 'resultados');
const SUFIJOS_AUXILIARES = ['.juez.json'];

function leerArgs(argv) {
  const a = { juez: MODELO_JUEZ, sinJuez: false, rejuzgar: false, resultados: null };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === '--juez') a.juez = argv[++i];
    else if (x === '--sin-juez') a.sinJuez = true;
    else if (x === '--rejuzgar') a.rejuzgar = true;
    else if (x === '--resultados') a.resultados = argv[++i].split(',').map((s) => path.basename(s).replace(/\.json$/, ''));
    else throw new Error(`Argumento desconocido: ${x}`);
  }
  return a;
}

const leerJSON = (ruta, defecto) => (fs.existsSync(ruta) ? JSON.parse(fs.readFileSync(ruta, 'utf8')) : defecto);

function listarResultados(filtro) {
  if (!fs.existsSync(DIR_RESULTADOS)) return [];
  return fs.readdirSync(DIR_RESULTADOS)
    .filter((f) => f.endsWith('.json') && !SUFIJOS_AUXILIARES.some((s) => f.endsWith(s)))
    .map((f) => f.replace(/\.json$/, ''))
    .filter((b) => !filtro || filtro.includes(b))
    .sort();
}

function csv(filas, columnas) {
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [columnas.join(','), ...filas.map((f) => columnas.map((c) => esc(f[c])).join(','))].join('\n') + '\n';
}

/**
 * Puntúa un archivo de resultados. `juzgar` es la función que llama al juez
 * (inyectable para los tests); con sinJuez nunca se llama.
 */
async function puntuarResultado(base, { respuestas, correcciones, args, juzgar, dir = DIR_RESULTADOS }) {
  const resultado = leerJSON(path.join(dir, `${base}.json`));
  const rutaJuez = path.join(dir, `${base}.juez.json`);
  const cache = (!args.rejuzgar && leerJSON(rutaJuez, null)) || { modelo_juez: args.juez, reuniones: {} };
  const corr = correcciones[base] || {};
  const filasCSV = [];
  const porReunion = [];
  let costoJuez = 0;
  let sinDecision = 0;

  for (const r of resultado.reuniones) {
    const ref = respuestas.reuniones[r.id];
    if (!ref) throw new Error(`${base}: la reunión ${r.id} no está en respuestas.json`);
    const extraidos = r.error ? [] : r.acta.compromisos;
    const tareas = extraidos.map((c) => c.tarea);

    // El juez se reutiliza de la caché mientras los compromisos extraídos no cambien.
    let decision = cache.reuniones[r.id];
    const vigente = decision && JSON.stringify(decision.extraidos) === JSON.stringify(tareas);
    if (!vigente) {
      if (!extraidos.length) {
        decision = { extraidos: [], mapa: {} }; // nada que emparejar: no se llama al juez
      } else if (args.sinJuez) {
        decision = null;
      } else {
        const j = await juzgar({ referencias: ref.compromisos, extraidos, modelo: args.juez });
        decision = { extraidos: tareas, mapa: j.mapa };
        cache.reuniones[r.id] = decision;
        cache.modelo_juez = args.juez;
        costoJuez += j.costo_usd || 0;
      }
    }

    const emparejamiento = {};
    extraidos.forEach((_, i) => {
      const clave = `c${i + 1}`;
      const manual = corr[r.id] && Object.prototype.hasOwnProperty.call(corr[r.id], clave);
      if (manual) emparejamiento[clave] = { ref: corr[r.id][clave], origen: 'correccion' };
      else if (decision && decision.mapa[clave]) emparejamiento[clave] = { ...decision.mapa[clave], origen: 'juez' };
      else sinDecision++;
    });

    const p = puntuarReunion(extraidos, ref.compromisos, emparejamiento);
    porReunion.push({ ...p, id: r.id, error: r.error || null });
    for (const f of p.filas) filasCSV.push({ reunion: r.id, ...f, responsable_ok: f.responsable_ok ?? '', fecha_ok: f.fecha_ok ?? '' });
    if (r.error) filasCSV.push({ reunion: r.id, resultado: 'ERROR', motivo: r.error });
  }

  if (!args.sinJuez) fs.writeFileSync(rutaJuez, JSON.stringify(cache, null, 2) + '\n', 'utf8');
  const columnas = ['reunion', 'clave', 'resultado', 'tarea', 'responsable', 'fecha', 'ref', 'tarea_ref', 'responsable_ok', 'fecha_ok', 'origen', 'motivo'];
  fs.writeFileSync(path.join(dir, `${base}.emparejamientos.csv`), csv(filasCSV, columnas), 'utf8');

  const ok = resultado.reuniones.filter((r) => !r.error);
  const prom = (campo) => (ok.length ? ok.reduce((s, r) => s + (r[campo] || 0), 0) / ok.length : null);
  return {
    base,
    version: resultado.version,
    motor: resultado.motor,
    modelo: resultado.modelo,
    conjunto: resultado.conjunto,
    reuniones: resultado.reuniones.length,
    errores: resultado.reuniones.length - ok.length,
    respaldos: ok.filter((r) => r.respaldo).length,
    sinDecision,
    metricas: agregar(porReunion),
    tiempoPromedioMs: prom('duracion_ms'),
    costoPromedio: ok.some((r) => r.costo_usd == null) ? null : prom('costo_usd'),
    costoJuez
  };
}

const pct = (x) => (x === null ? '—' : `${Math.round(x * 100)}%`);
const ORDEN_MODELO = ['sin-modelo', 'claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'];

function tablaResultados(puntajes, { juez, correccionesAplicadas }) {
  const lineas = [
    '# Resultados de la evaluación',
    '',
    '> Generado por `node evals/puntuar.js`. No editar a mano. Datos 100% ficticios: ver `evals/REGLAS.md` para cómo se puntúa.',
    '',
    `Juez de emparejamiento: \`${juez}\`. Correcciones manuales aplicadas: ${correccionesAplicadas}.`,
    ''
  ];
  for (const conjunto of ['desarrollo', 'prueba']) {
    const filas = puntajes
      .filter((p) => p.conjunto === conjunto)
      .sort((a, b) => (a.motor === b.motor ? 0 : a.motor === 'reglas' ? -1 : 1)
        || ORDEN_MODELO.indexOf(a.modelo || 'sin-modelo') - ORDEN_MODELO.indexOf(b.modelo || 'sin-modelo')
        || String(a.version).localeCompare(String(b.version)));
    if (!filas.length) continue;
    lineas.push(`## Conjunto de ${conjunto}`, '');
    lineas.push('| Motor | Modelo | Prompt | Recall | Precisión | Invención | Responsable | Fecha | Tiempo prom. | Costo prom. | Notas |');
    lineas.push('|---|---|---|---|---|---|---|---|---|---|---|');
    for (const p of filas) {
      const m = p.metricas;
      const notas = [];
      if (p.errores) notas.push(`${p.errores} con error`);
      if (p.respaldos) notas.push(`${p.respaldos} con modelo de respaldo`);
      if (p.sinDecision) notas.push(`${p.sinDecision} sin emparejar`);
      lineas.push(`| ${p.motor} | ${p.motor === 'reglas' ? '—' : `\`${p.modelo}\``} | ${p.motor === 'reglas' ? '—' : p.version} | ${pct(m.recall)} | ${pct(m.precision)} | ${pct(m.invencion)} | ${pct(m.exactitudResponsable)} | ${pct(m.exactitudFecha)} | ${p.tiempoPromedioMs === null ? '—' : `${(p.tiempoPromedioMs / 1000).toFixed(1)} s`} | ${p.costoPromedio === null ? '—' : `US$ ${p.costoPromedio.toFixed(4)}`} | ${notas.join('; ') || ''} |`);
    }
    lineas.push('', `Compromisos en la referencia: ${filas[0].metricas.referencia} en ${filas[0].reuniones} reuniones.`, '');
  }
  lineas.push(
    '**Cómo leer la tabla.** Recall = correctos / compromisos de la referencia. Precisión = correctos / extraídos. ',
    'Invención = inventados (incluye duplicados y divisiones) / extraídos. Responsable y Fecha se miden sobre los correctos. ',
    'Tiempo y costo son promedios por reunión del motor evaluado, sin contar el juez.',
    ''
  );
  return lineas.join('\n');
}

async function main() {
  const args = leerArgs(process.argv.slice(2));
  const respuestas = leerJSON(path.join(DIR_EVALS, 'respuestas.json'));
  const correcciones = Object.fromEntries(Object.entries(leerJSON(path.join(DIR_EVALS, 'correcciones.json'), {})).filter(([k]) => !k.startsWith('_')));
  const bases = listarResultados(args.resultados);
  if (!bases.length) throw new Error('No hay resultados en evals/resultados/. Corre primero evals/ejecutar.js.');

  if (!args.sinJuez) cargarEnv();
  const juzgar = (o) => emparejar({ ...o, apiKey: process.env.ANTHROPIC_API_KEY });

  const puntajes = [];
  for (const base of bases) {
    const p = await puntuarResultado(base, { respuestas, correcciones, args, juzgar });
    puntajes.push(p);
    const m = p.metricas;
    console.error(`${base}: recall ${pct(m.recall)} · precisión ${pct(m.precision)} · invención ${pct(m.invencion)} · responsable ${pct(m.exactitudResponsable)} · fecha ${pct(m.exactitudFecha)}${p.costoJuez ? ` · juez US$ ${p.costoJuez.toFixed(4)}` : ''}${p.sinDecision ? ` · ${p.sinDecision} sin emparejar` : ''}`);
  }

  const correccionesAplicadas = Object.values(correcciones).reduce((s, porReunion) => s + Object.values(porReunion).reduce((t, x) => t + Object.keys(x).length, 0), 0);
  fs.writeFileSync(path.join(DIR_EVALS, 'RESULTADOS.md'), tablaResultados(puntajes, { juez: args.juez, correccionesAplicadas }), 'utf8');
  console.error('Tabla escrita en evals/RESULTADOS.md. Revisa los CSV de emparejamientos en evals/resultados/.');
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`Error: ${e.message}`);
    process.exit(1);
  });
}

module.exports = { puntuarResultado, tablaResultados, listarResultados, leerArgs, DIR_RESULTADOS };
