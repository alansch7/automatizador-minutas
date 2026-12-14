# Automatizador de minutas

Convierte la **transcripción de una reunión** en un **acta estructurada**: asistentes, temas, decisiones, compromisos (con responsable y fecha), riesgos y pendientes que quedaron sin dueño.

Tiene **dos motores** que entregan la misma estructura: uno de **reglas** (corre en el navegador) y uno de **IA** con Claude. Los dos se comparan con un **set de evaluación** de 10 reuniones ficticias con respuestas de referencia.

**[Ver demo en vivo](https://alansch7.github.io/automatizador-minutas/)**

> Las transcripciones de `ejemplos/` y `evals/` son **ficticias**. Personas, empresas y proyectos fueron inventados para la demo.

![Transcripción y acta generada](docs/acta.jpg)

## El problema

Escribir el acta después de cada reunión toma tiempo y se posterga. Cuando por fin se envía, muchos compromisos no tienen responsable ni fecha clara. Las herramientas de videollamada ya entregan la transcripción. Lo que falta es convertirla en algo accionable: **quién hace qué y para cuándo**.

## Ejemplo

Entrada (`ejemplos/seguimiento-semanal.txt`):

```text
Reunión: Seguimiento semanal - Proyecto Atlas (migración de intranet)
Fecha: 2026-10-19

[09:03] Valentina Soto: Matías, ¿puedes preparar un escaneo de rutas largas de todas las bibliotecas para el jueves?
[09:04] Ignacio Morales: Yo me encargo de actualizar el checklist de validación con ese caso antes del miércoles.
[09:07] Rodrigo Vidal: Además, la aprobación del comunicado queda a cargo de Rodrigo para mañana.
[09:11] Ignacio Morales: Hay que confirmar con compras el cupo de licencias para externos.
```

Salida (extracto de [`ejemplos/acta-seguimiento-semanal.md`](ejemplos/acta-seguimiento-semanal.md)):

| # | Compromiso | Responsable | Fecha |
|---|---|---|---|
| 1 | Preparar un escaneo de rutas largas de todas las bibliotecas | Matías Herrera | 22-10-2026 |
| 2 | Actualizar el checklist de validación con ese caso | Ignacio Morales | 21-10-2026 |
| 3 | La aprobación del comunicado | Rodrigo Vidal | 20-10-2026 |

y en **Pendientes sin responsable**: *"Hay que confirmar con compras el cupo de licencias para externos"*.

## Cómo usarlo

**En el navegador:** abre `index.html` (o la versión de GitHub Pages), carga un ejemplo o pega tu transcripción y presiona *Generar acta*. Puedes copiar el acta en Markdown o descargar los compromisos en CSV. El selector *IA (resultado precalculado)* muestra lo que generó el motor de IA para los ejemplos: la clave de la API nunca llega al navegador.

**Por línea de comandos** (Node 18+, sin dependencias):

```bash
node src/cli.js ejemplos/seguimiento-semanal.txt                 # acta en Markdown a la consola
node src/cli.js ejemplos/comite-cambios.txt --json               # estructura en JSON
node src/cli.js reunion.txt --salida acta.md --fecha 2026-10-19  # a un archivo
npm test                                                         # no necesita clave ni llama a la API
```

**Con el motor de IA:** copia `.env.example` como `.env` y pega tu clave en `ANTHROPIC_API_KEY` (el `.env` está en `.gitignore`).

```bash
node src/cli.js ejemplos/comite-cambios.txt --motor ia                            # Claude Opus 5.5 por defecto
node src/cli.js ejemplos/comite-cambios.txt --motor ia --modelo claude-haiku-5-5
node src/cli.js ejemplos/comite-cambios.txt --motor ia --json -o ejemplos/ia/comite-cambios.json   # resultado que muestra la web
```

Cada ejecución informa el modelo, los tokens de entrada y salida, la duración y el costo en USD.

## Qué reconoce el motor de reglas

| Elemento | Ejemplos de frases |
|---|---|
| Compromiso en primera persona | "me encargo de…", "me comprometo a…", "quedo con…", "yo preparo…" |
| Compromiso asignado a otro | "Fernanda se encarga de…", "…queda a cargo de Rodrigo", "Matías, ¿puedes…?" |
| Fechas | hoy, mañana, pasado mañana, el jueves, el próximo lunes, la próxima semana, 28 de octubre, 15/11, fin de mes, en dos semanas |
| Decisiones | "acordamos", "se decide", "se aprueba", "quedamos de acuerdo" |
| Riesgos | "riesgo", "me preocupa", "bloqueo", "dependemos de", "se atrasa" |
| Pendientes sin dueño | "hay que…", "falta…", "tenemos que…" |
| Temas | "pasemos a…", "siguiente tema:…", "revisemos…" |

Los nombres cortos se resuelven contra la lista de asistentes: "Matías" pasa a ser "Matías Herrera".

## Decisiones de diseño

- **Dos motores, una sola estructura de acta.** El de **reglas** es determinista: cada compromiso se explica por la frase que lo generó, no cuesta nada y la transcripción no sale del equipo. El de **IA** cubre lo que las reglas no ven (tareas reasignadas, fechas renegociadas, hablantes sin nombre), a cambio de costo por uso y de enviar el texto a la API. Como los dos devuelven el mismo objeto, la web, la CLI y las evaluaciones los tratan igual, y la decisión de cuál usar se toma con números (ver *Motor de IA y evaluación*).
- **Las fechas relativas se resuelven contra la fecha de la reunión**, no contra el día en que se genera el acta. "El jueves" significa el jueves siguiente a la reunión.
- **Lo que no tiene dueño también se reporta.** Muchas veces el problema de una reunión no es lo que se asignó, sino lo que quedó en "hay que…".
- **Cada ítem conserva quién lo dijo y a qué hora**, para poder verificarlo contra la grabación.
- **Un solo módulo de reglas para web y CLI** (`src/minutas.js`), testeado con `node:test`.
- **Sin dependencias.** El motor de IA llama a la API con el `fetch` nativo de Node 18+.
- **El acta es un borrador.** El pie del acta pide revisarla antes de enviarla, con cualquiera de los dos motores.

## Motor de IA y evaluación

### Cómo funciona el motor de IA

`src/motor-ia.js` envía la transcripción a la API de Mensajes de Anthropic con una herramienta `registrar_acta` en modo estricto (`strict: true`). El modelo "llama" a la herramienta y sus argumentos son el acta, validados contra un JSON Schema. Así la salida siempre es JSON válido con la misma forma que la del motor de reglas. Si el modelo no llama a la herramienta, se reintenta una vez. Un rechazo del modelo o un corte por `max_tokens` se informan como error, nunca como un acta vacía.

El prompt está en `src/prompts/v1.md` y define, entre otras cosas:

- fechas relativas calculadas contra la fecha de la reunión ("esta semana" = viernes, "la próxima semana" = lunes siguiente);
- solo cuenta la versión final de una tarea reasignada o renegociada, y las canceladas no se registran;
- no se inventan fechas: si no hay plazo, la fecha queda vacía;
- si los hablantes no tienen nombre ("Hablante 1"), el responsable se deduce por el contexto.

Los precios por modelo están en `src/precios.js`, con la fecha en que se consultaron.

### Cómo correr las evaluaciones

```bash
# 1. Ejecutar un motor sobre el conjunto de desarrollo (R01 a R07)
node evals/ejecutar.js --conjunto desarrollo --motor reglas
node evals/ejecutar.js --conjunto desarrollo --motor ia --modelo claude-haiku-5-5 --version v1

# 2. Puntuar todo lo que hay en evals/resultados/ y regenerar evals/RESULTADOS.md
node evals/puntuar.js

# 3. Al final, una sola vez: la versión elegida sobre el conjunto de prueba (R08 a R10)
node evals/ejecutar.js --conjunto prueba --motor ia --modelo <modelo> --version <vN> --confirmo-prueba
```

Cada ejecución queda en `evals/resultados/<version>-<motor>-<modelo>-<conjunto>.json`, con el acta, los tokens, el tiempo y el costo de cada reunión.

### Qué mide cada métrica

Las reglas completas están en [`evals/REGLAS.md`](evals/REGLAS.md).

| Métrica | Qué mide | Cálculo |
|---|---|---|
| Recall | Cuántos compromisos reales encontró | correctos / compromisos de la referencia |
| Precisión | Cuánto de lo que extrajo es real | correctos / extraídos |
| Tasa de invención | Cuánto de lo que extrajo no existe (incluye duplicados y divisiones de una misma tarea) | inventados / extraídos |
| Exactitud de responsable | Si acertó a quién le toca | sobre los correctos; vale el nombre corto o el completo |
| Exactitud de fecha | Si acertó el plazo | sobre los correctos; la fecha debe caer en el rango de la referencia |
| Tiempo y costo | Lo que cuesta cada acta | promedio por reunión |

### Decisiones de la evaluación

- **Prompt versionado.** Cada resultado guarda la versión del prompt y un hash de su texto. Un cambio en el prompt es una versión nueva (`v2.md`), no una edición silenciosa.
- **Conjunto de desarrollo y conjunto de prueba.** El prompt se ajusta mirando solo R01 a R07. R08 a R10 se corren una sola vez, al final, con la versión elegida: así el número final no está inflado por haber ajustado el prompt a esas reuniones. El script exige `--confirmo-prueba` y no sobrescribe un resultado de prueba que ya existe.
- **Juez LLM acotado y revisión humana.** Un modelo barato (`claude-haiku-5-5` por defecto, configurable con `--juez`) solo decide qué compromiso extraído corresponde a cuál de la referencia. El responsable, la fecha, los duplicados y las métricas se calculan con código (`evals/puntaje.js`). Cada emparejamiento queda en un CSV revisable (`evals/resultados/*.emparejamientos.csv`) y se puede corregir a mano en `evals/correcciones.json`, que tiene prioridad sobre el juez. Las decisiones del juez se guardan en caché: volver a puntuar no vuelve a llamar a la API.

### Resultados

> Datos 100% ficticios: 7 reuniones de desarrollo (35 compromisos) y 3 de prueba (13 compromisos). Tabla generada por `node evals/puntuar.js`; el detalle está en [`evals/RESULTADOS.md`](evals/RESULTADOS.md) y en los CSV de [`evals/resultados/`](evals/resultados/).

| Motor | Conjunto | Qué es | Recall | Precisión | Invención | Responsable | Fecha | Tiempo prom. | Costo prom. |
|---|---|---|---|---|---|---|---|---|---|
| Reglas | desarrollo | Patrones regex escritos a mano: gratis e instantáneo, pero solo detecta frases que calzan con un patrón | 17% | 100% | 0% | 67% | 67% | 0,0 s | US$ 0 |
| IA · `claude-haiku-5-5` | desarrollo | El modelo más chico y barato de Anthropic (en esta prueba fue más lento que Sonnet) | 97% | 100% | 0% | 100% | 91% | 11,2 s | US$ 0,0015 |
| IA · `claude-sonnet-5-5` | desarrollo | Modelo intermedio que equilibra calidad, velocidad y costo: el más rápido y el elegido | 97% | 100% | 0% | 100% | 97% | 5,4 s | US$ 0,0120 |
| IA · `claude-opus-5-5` | desarrollo | El modelo más capaz y caro: el único que resolvió todas las fechas difíciles | 100% | 100% | 0% | 100% | 100% | 12,7 s | US$ 0,0347 |
| IA · `claude-sonnet-5-5` | **prueba** | El modelo elegido, corrido una sola vez sobre reuniones que no se usaron para ajustar el prompt | 92% | 100% | 0% | 100% | 91% | 5,5 s | US$ 0,0131 |

**Cómo leerla.**
- Las reglas solo encuentran el 17% de los compromisos: lo que detectan es correcto, pero la gente se compromete de muchas formas que no calzan con un patrón.
- Los tres modelos quedan sobre 90% en este set. El set es chico y la transcripción viene bien diarizada (cada línea tiene su hablante), así que estas cifras son optimistas frente a reuniones reales.
- El modelo elegido es **Sonnet**, por velocidad y costo: casi la misma calidad que Opus en menos de la mitad del tiempo y a un tercio del costo. Su único error en el conjunto de prueba fue juntar en uno dos compromisos encadenados de la misma persona, lo que cuenta como un compromiso omitido y una fecha errada.

El juez se revisó a mano: de las ~150 filas de emparejamiento, se corrigieron 2 (ver [`evals/correcciones.json`](evals/correcciones.json), con el motivo de cada una).

## Resultado (con datos de ejemplo)

> Las cifras de esta sección salen de la **transcripción ficticia incluida en el repo**, no de una reunión real. Sirven para mostrar cómo se comporta la herramienta.

Con la transcripción de ejemplo, una reunión ficticia de 14 minutos con 5 personas, el acta sale en menos de un segundo. Trae 2 temas, 2 decisiones, 6 compromisos (todos con responsable y fecha resueltos), 2 riesgos y 1 pendiente que quedó sin dueño. En el ejemplo, la gente se compromete de distintas formas: en primera persona, en tercera persona, en voz pasiva y con una pregunta directa ("Matías, ¿puedes…?"). Todas quedan cubiertas por tests automatizados.

## Limitaciones conocidas

- Supone que la transcripción ya identifica al hablante en cada línea (el motor de IA tolera hablantes sin nombre).
- Motor de reglas: un "¿puedes…?" se toma como compromiso aceptado aunque la otra persona diga que no, y las frases fuera de los patrones no se detectan.
- Motor de IA: tiene costo por uso, envía la transcripción a la API y su salida puede variar entre ejecuciones.
- El set de evaluación tiene 10 reuniones: sirve para comparar motores, no para afirmar una exactitud general.

## Estructura

```
index.html          interfaz web
src/minutas.js      motor de reglas (puro, sin dependencias)
src/motor-ia.js     motor de IA (API de Anthropic con salida estructurada)
src/prompts/        prompts versionados del motor de IA
src/precios.js      precios por modelo para calcular el costo
src/cli.js          línea de comandos (--motor reglas|ia, --modelo)
ejemplos/           transcripciones ficticias, acta generada y resultados de IA (ejemplos/ia/)
evals/              set de evaluación, scripts para ejecutar y puntuar, resultados
tests/              tests con node:test (no llaman a la API)
```

## Licencia

MIT
