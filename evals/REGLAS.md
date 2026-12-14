# Reglas de evaluación

Las respuestas correctas (`respuestas.json`) se escribieron **antes** de correr cualquier modelo, para no sesgar la referencia a favor de una versión.

## Conjuntos
- **Desarrollo (R01–R07):** se usan para ajustar el prompt.
- **Prueba (R08–R10):** no se miran hasta el final. Se corren una sola vez con la versión elegida, para detectar sobreajuste.

## Qué es un compromiso
Una acción concreta que una persona o grupo acepta hacer. **No** cuentan:
- decisiones ("se aprueba", "acordamos"),
- opiniones o sugerencias sin dueño ("deberíamos…", "sería bueno…"),
- temas postergados o fuera de alcance,
- tareas canceladas o reasignadas (cuenta solo la versión final),
- estados de cosas ya hechas.

## Cómo se puntúa cada compromiso extraído
| Resultado | Cuándo |
|---|---|
| CORRECTO | Corresponde a un compromiso de la referencia (misma acción, aunque cambie la redacción) |
| INVENTADO | No está en la referencia, o es un duplicado o una división de uno ya contado |

Un compromiso de la referencia que no aparece en la salida se cuenta como **omitido**.

## Responsable
- Correcto si coincide con **alguno** de los `responsables` de la referencia.
- Se aceptan nombre corto ("Tomás") y nombre completo.
- Un grupo ("Equipo NubeSur") es correcto si la referencia lo incluye.

## Fecha
- Correcta si cae entre `fecha_min` y `fecha_max` (ambos incluidos).
- "Esta semana" = viernes de esa semana. "La próxima semana" = lunes siguiente. "Antes del X" se compara contra X.
- Si `evaluar_fecha` es `false`, la fecha no se puntúa.

## Métricas
- **Recall** = correctos / compromisos de la referencia
- **Precisión** = correctos / compromisos extraídos
- **Tasa de invención** = inventados / compromisos extraídos
- **Exactitud de responsable** y **exactitud de fecha**: sobre los correctos
- **Tiempo y costo** por reunión
