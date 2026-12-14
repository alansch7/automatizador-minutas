/**
 * Puntaje determinista de evals/REGLAS.md. El juez LLM solo decide qué compromiso
 * extraído corresponde a cuál de la referencia. Todo lo demás (responsable, fecha,
 * duplicados, métricas) se calcula aquí con código.
 */

function normalizar(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9ñ\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Un nombre coincide con otro si son iguales o si las palabras del más corto están todas en el más largo ("Tomás" ~ "Tomás Riquelme"). */
function mismoNombre(a, b) {
  const x = normalizar(a).split(' ').filter(Boolean);
  const y = normalizar(b).split(' ').filter(Boolean);
  if (!x.length || !y.length) return false;
  const [corto, largo] = x.length <= y.length ? [x, y] : [y, x];
  return corto.every((p) => largo.includes(p));
}

/**
 * Responsable correcto si coincide con alguno de la referencia.
 * Si el extraído nombra a varias personas ("Tomás o Benjamín"), basta con que una coincida.
 */
function responsableCorrecto(extraido, referencias) {
  const partes = String(extraido || '').split(/\s*(?:,|\/|\by\b|\bo\b|\be\b)\s*/i).filter(Boolean);
  return partes.some((p) => referencias.some((r) => mismoNombre(p, r)));
}

/** Fecha correcta si cae entre fecha_min y fecha_max (ambos incluidos). null si no se evalúa. */
function fechaCorrecta(fecha, ref) {
  if (ref.evaluar_fecha === false) return null;
  if (!fecha || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return false;
  return fecha >= ref.fecha_min && fecha <= ref.fecha_max;
}

/**
 * Puntúa una reunión.
 * @param {Array} extraidos compromisos del acta (con id 1..n)
 * @param {Array} referencias compromisos de respuestas.json
 * @param {Object<string, {ref: string|null, origen: string, motivo?: string}>} emparejamiento clave "c<n>"
 */
function puntuarReunion(extraidos, referencias, emparejamiento) {
  const porId = new Map(referencias.map((r) => [r.id, r]));
  const usados = new Set();
  const filas = [];
  const r = { referencia: referencias.length, extraidos: extraidos.length, correctos: 0, inventados: 0, omitidos: 0, responsableOk: 0, fechaOk: 0, fechasEvaluadas: 0 };

  extraidos.forEach((c, i) => {
    const clave = `c${i + 1}`;
    const e = emparejamiento[clave] || { ref: null, origen: 'sin_decision' };
    const ref = e.ref ? porId.get(e.ref) : null;
    const fila = { clave, tarea: c.tarea, responsable: c.responsable, fecha: c.fecha, ref: e.ref || '', tarea_ref: ref ? ref.tarea : '', origen: e.origen, motivo: e.motivo || '' };

    if (!ref) {
      fila.resultado = 'INVENTADO';
      if (e.ref) fila.motivo = `referencia desconocida: ${e.ref}`;
    } else if (usados.has(ref.id)) {
      fila.resultado = 'INVENTADO';
      fila.motivo = `duplicado o división de ${ref.id}`;
    } else {
      usados.add(ref.id);
      fila.resultado = 'CORRECTO';
      fila.responsable_ok = responsableCorrecto(c.responsable, ref.responsables);
      fila.fecha_ok = fechaCorrecta(c.fecha, ref);
      if (fila.responsable_ok) r.responsableOk++;
      if (fila.fecha_ok !== null) {
        r.fechasEvaluadas++;
        if (fila.fecha_ok) r.fechaOk++;
      }
    }
    if (fila.resultado === 'CORRECTO') r.correctos++;
    else r.inventados++;
    filas.push(fila);
  });

  for (const ref of referencias) {
    if (usados.has(ref.id)) continue;
    r.omitidos++;
    filas.push({ clave: '', tarea: '', responsable: '', fecha: '', ref: ref.id, tarea_ref: ref.tarea, origen: '', motivo: '', resultado: 'OMITIDO' });
  }
  return { ...r, filas };
}

const div = (a, b) => (b ? a / b : null);

/** Métricas agregadas sobre varias reuniones (se suman los conteos, no se promedian los porcentajes). */
function agregar(reuniones) {
  const s = { referencia: 0, extraidos: 0, correctos: 0, inventados: 0, omitidos: 0, responsableOk: 0, fechaOk: 0, fechasEvaluadas: 0 };
  for (const r of reuniones) for (const k of Object.keys(s)) s[k] += r[k];
  return {
    ...s,
    recall: div(s.correctos, s.referencia),
    precision: div(s.correctos, s.extraidos),
    invencion: div(s.inventados, s.extraidos),
    exactitudResponsable: div(s.responsableOk, s.correctos),
    exactitudFecha: div(s.fechaOk, s.fechasEvaluadas)
  };
}

module.exports = { normalizar, mismoNombre, responsableCorrecto, fechaCorrecta, puntuarReunion, agregar };
