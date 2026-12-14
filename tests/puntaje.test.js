const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const P = require('../evals/puntaje.js');
const { puntuarResultado, tablaResultados } = require('../evals/puntuar.js');

test('responsable: acepta nombre corto, completo, grupos y listas', () => {
  assert.equal(P.responsableCorrecto('Tomás', ['Tomás Riquelme']), true);
  assert.equal(P.responsableCorrecto('tomas riquelme', ['Tomás Riquelme']), true);
  assert.equal(P.responsableCorrecto('Tomás Riquelme', ['Tomás']), true);
  assert.equal(P.responsableCorrecto('Equipo NubeSur', ['Equipo NubeSur', 'Felipe Soto']), true);
  assert.equal(P.responsableCorrecto('Tomás o Benjamín', ['Benjamín Ortiz']), true);
  assert.equal(P.responsableCorrecto('Camila Rojas', ['Ricardo Paz']), false);
  assert.equal(P.responsableCorrecto('Hablante 2', ['Camila Rojas']), false);
  assert.equal(P.responsableCorrecto('', ['Camila Rojas']), false);
});

test('fecha: dentro del rango (inclusive), sin fecha es incorrecta, y se omite si evaluar_fecha es false', () => {
  const ref = { fecha_min: '2026-11-09', fecha_max: '2026-11-13' };
  assert.equal(P.fechaCorrecta('2026-11-09', ref), true);
  assert.equal(P.fechaCorrecta('2026-11-13', ref), true);
  assert.equal(P.fechaCorrecta('2026-11-14', ref), false);
  assert.equal(P.fechaCorrecta(null, ref), false);
  assert.equal(P.fechaCorrecta('viernes', ref), false);
  assert.equal(P.fechaCorrecta(null, { ...ref, evaluar_fecha: false }), null);
});

const REFS = [
  { id: 'R-01', tarea: 'Enviar propuesta', responsables: ['Camila Rojas'], fecha_min: '2026-11-04', fecha_max: '2026-11-04' },
  { id: 'R-02', tarea: 'Validar conector', responsables: ['Ricardo Paz'], fecha_min: '2026-11-10', fecha_max: '2026-11-10' },
  { id: 'R-03', tarea: 'Publicar FAQ', responsables: ['Josefina Lagos'], fecha_min: '2026-11-13', fecha_max: '2026-11-13', evaluar_fecha: false }
];

test('duplicados y divisiones cuentan como INVENTADO; lo no encontrado como omitido', () => {
  const extraidos = [
    { tarea: 'Enviar la propuesta', responsable: 'Camila', fecha: '2026-11-04' },
    { tarea: 'Enviar propuesta (parte 2)', responsable: 'Camila', fecha: '2026-11-04' },
    { tarea: 'Validar el conector', responsable: 'Camila Rojas', fecha: '2026-11-09' },
    { tarea: 'Algo que no se dijo', responsable: 'Sofía', fecha: null }
  ];
  const emp = { c1: { ref: 'R-01' }, c2: { ref: 'R-01' }, c3: { ref: 'R-02' }, c4: { ref: null } };
  const r = P.puntuarReunion(extraidos, REFS, emp);
  assert.deepEqual(r.filas.map((f) => f.resultado), ['CORRECTO', 'INVENTADO', 'CORRECTO', 'INVENTADO', 'OMITIDO']);
  assert.match(r.filas[1].motivo, /duplicado o división de R-01/);
  assert.equal(r.correctos, 2);
  assert.equal(r.inventados, 2);
  assert.equal(r.omitidos, 1);
  assert.equal(r.responsableOk, 1); // c3 tiene responsable equivocado
  assert.equal(r.fechaOk, 1); // c3 tiene fecha equivocada

  const m = P.agregar([r]);
  assert.equal(m.recall, 2 / 3);
  assert.equal(m.precision, 0.5);
  assert.equal(m.invencion, 0.5);
  assert.equal(m.exactitudResponsable, 0.5);
  assert.equal(m.exactitudFecha, 0.5);
});

test('las fechas con evaluar_fecha false no cuentan para la exactitud de fecha', () => {
  const r = P.puntuarReunion([{ tarea: 'FAQ', responsable: 'Josefina', fecha: null }], REFS, { c1: { ref: 'R-03' } });
  assert.equal(r.fechasEvaluadas, 0);
  assert.equal(P.agregar([r]).exactitudFecha, null);
});

test('puntuarResultado: usa la caché del juez y las correcciones manuales tienen prioridad', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minutas-evals-'));
  const base = 'v1-ia-modelo-falso-desarrollo';
  const resultado = {
    version: 'v1', motor: 'ia', modelo: 'modelo-falso', conjunto: 'desarrollo',
    reuniones: [
      { id: 'R1', acta: { compromisos: [{ tarea: 'Enviar propuesta', responsable: 'Camila', fecha: '2026-11-04' }, { tarea: 'Validar conector', responsable: 'Ricardo', fecha: '2026-11-10' }] }, duracion_ms: 2000, costo_usd: 0.01 },
      { id: 'R2', error: 'La API respondió 500' }
    ]
  };
  fs.writeFileSync(path.join(dir, `${base}.json`), JSON.stringify(resultado));
  const respuestas = { reuniones: { R1: { compromisos: REFS.slice(0, 2) }, R2: { compromisos: [REFS[2]] } } };
  let llamadas = 0;
  const juzgar = async () => { llamadas++; return { mapa: { c1: { ref: 'R-01', motivo: '' }, c2: { ref: null, motivo: 'no coincide' } }, costo_usd: 0.001 }; };
  const args = { juez: 'juez-falso', sinJuez: false, rejuzgar: false };

  const p1 = await puntuarResultado(base, { respuestas, correcciones: {}, args, juzgar, dir });
  assert.equal(llamadas, 1); // solo R1: R2 tuvo error y no hay nada que juzgar
  assert.equal(p1.metricas.correctos, 1);
  assert.equal(p1.errores, 1);
  assert.equal(p1.tiempoPromedioMs, 2000);
  assert.ok(fs.existsSync(path.join(dir, `${base}.emparejamientos.csv`)));

  // Segunda vez: la caché evita llamar al juez, y la corrección manual cambia c2.
  const correcciones = { [base]: { R1: { c2: 'R-02' } } };
  const p2 = await puntuarResultado(base, { respuestas, correcciones, args, juzgar, dir });
  assert.equal(llamadas, 1);
  assert.equal(p2.metricas.correctos, 2);
  assert.equal(p2.metricas.recall, 2 / 3); // R-03 de la reunión con error queda omitido
  const csv = fs.readFileSync(path.join(dir, `${base}.emparejamientos.csv`), 'utf8');
  assert.match(csv, /R1,c2,CORRECTO,.*correccion/);
  assert.match(csv, /R2,.*ERROR/);

  const md = tablaResultados([p2], { juez: 'juez-falso', correccionesAplicadas: 1 });
  assert.match(md, /\| ia \| `modelo-falso` \| v1 \| 67% \| 100% \| 0% \|/);
  assert.match(md, /1 con error/);
  fs.rmSync(dir, { recursive: true, force: true });
});
