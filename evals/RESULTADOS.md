# Resultados de la evaluación

> Generado por `node evals/puntuar.js`. No editar a mano. Datos 100% ficticios: ver `evals/REGLAS.md` para cómo se puntúa.

Juez de emparejamiento: `claude-haiku-5-5`. Correcciones manuales aplicadas: 2.

## Conjunto de desarrollo

| Motor | Modelo | Prompt | Recall | Precisión | Invención | Responsable | Fecha | Tiempo prom. | Costo prom. | Notas |
|---|---|---|---|---|---|---|---|---|---|---|
| reglas | — | — | 17% | 100% | 0% | 67% | 67% | 0.0 s | US$ 0.0000 |  |
| ia | `claude-haiku-5-5` | v1 | 97% | 100% | 0% | 100% | 91% | 11.2 s | US$ 0.0015 |  |
| ia | `claude-sonnet-5-5` | v1 | 97% | 100% | 0% | 100% | 97% | 5.4 s | US$ 0.0120 |  |
| ia | `claude-opus-5-5` | v1 | 100% | 100% | 0% | 100% | 100% | 12.7 s | US$ 0.0347 |  |

Compromisos en la referencia: 35 en 7 reuniones.

## Conjunto de prueba

| Motor | Modelo | Prompt | Recall | Precisión | Invención | Responsable | Fecha | Tiempo prom. | Costo prom. | Notas |
|---|---|---|---|---|---|---|---|---|---|---|
| ia | `claude-sonnet-5-5` | v1 | 92% | 100% | 0% | 100% | 91% | 5.5 s | US$ 0.0131 |  |

Compromisos en la referencia: 13 en 3 reuniones.

**Cómo leer la tabla.** Recall = correctos / compromisos de la referencia. Precisión = correctos / extraídos. 
Invención = inventados (incluye duplicados y divisiones) / extraídos. Responsable y Fecha se miden sobre los correctos. 
Tiempo y costo son promedios por reunión del motor evaluado, sin contar el juez.
