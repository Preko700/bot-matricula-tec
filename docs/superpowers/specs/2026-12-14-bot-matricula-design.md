# Bot de matrícula TEC: diseño

## Contexto
Adrián (TEC, Ing. en Computadores, plan 2103) quiere un bot reutilizable en cada matrícula que vigile
los cupos de los cursos que elija y lo matricule solo. Debe preferir grupos con mejores profesores según
MisProfesores.com, cambiarlo de grupo cuando aparezca uno claramente mejor y respetar sus preferencias de horario.
Hoy los cupos se mueven en minutos (el grupo 1 de MA1103 bajó de 11 a 5 durante la recon) y hacerlo a mano
implica refrescar sin parar.

## Objetivos
- Elegir planes de estudio (varios: 2103, 710 Diseño Industrial énfasis Comunicación Visual, 1320 Bachillerato en
  Electromecánica y los que se importen) y, de ellos, los cursos a vigilar en orden de prioridad, con un tope de cursos.
- Una interfaz accesible (WCAG 2.2 AA).
- Vigilar cupos de forma periódica durante la cita y la matrícula extraordinaria, y matricular solo.
- Base de profesores de MisProfesores con nota general y por curso.
- **Asegurar y mejorar** (lo eligió el usuario): toma cualquier grupo válido y después lo cambia solo si el nuevo
  es claramente mejor.
- Preferencias de horario: bloqueos duros y preferencias suaves.
- Solo grupos de **CAMPUS TECNOLOGICO CENTRAL CARTAGO** (lo pidió el usuario).

## No objetivos (fase 1)
Gestor de Inclusiones (otro sistema; cerrado hasta el periodo de inclusiones), avisos al celular (Telegram),
iniciar sesión solo en TEC Digital (tiene reCAPTCHA), correr con la PC apagada o en la nube, eliminar matrículas.

## Anti-objetivos (sería un fracaso aunque "funcione")
- Que un cambio de grupo deje al usuario sin el curso, o sin ninguna materia ("pierde su cupo en el TEC").
- Que la cuenta se bloquee por exceso de consultas.
- Que la contraseña quede en texto plano, en logs o en git.
- Que el bot se salte un CAPTCHA o un control. Si aparece algo inesperado en el login, se detiene y avisa.

## Restricciones
- Node 24 + TypeScript ejecutado directo por Node (sintaxis borrable) y `node --test`.
  Dependencias: `playwright-core` (con `channel:'chrome'`, usa el Chrome ya instalado); dev: `typescript` (solo `tsc --noEmit`),
  `@types/node` y `@axe-core/playwright` (pruebas de accesibilidad).
- Intervalo mínimo de 60 s, con 0–20 % de variación aleatoria; por defecto 90 s.
- El cliente **no implementa** `EliminarMatricula` ni `EliminarMatriculaCoRequisito`.
- `simulacion: true` por defecto: el bot decide y avisa "haría X", pero no matricula.
- Servidor HTTP solo en `127.0.0.1:4317`.
- Contraseña cifrada con DPAPI de Windows (atada al usuario de Windows) en `data/cred.json`; `data/` está en `.gitignore`.
- Antes de usarlo, el usuario revisa que el reglamento del TEC no prohíba la automatización (es su responsabilidad).

## Enfoques considerados
1. **Node + Playwright (elegido).** Login con navegador invisible (aguanta cualquier JS del login) y después llamadas
   JSON livianas con las cookies de esa sesión. Usa lo que ya está instalado (Node 24, Chrome).
2. Extensión de Chrome: no guarda contraseña, pero exige Chrome y la pestaña abiertos, y se cae al expirar la sesión.
3. Python sin navegador: imitar el login WebForms a mano es frágil y Python no tiene paquetes instalados.

## Contrato del Sistema de Matrícula (verificado en vivo el 14/12/2026)
Base `https://tec-appsext.itcr.ac.cr/Matricula/`. Login en `frmAutenticacion.aspx`: inputs con placeholder
"Correo @estudiantec.cr" y "Contraseña", botón "Ingresar"; sin CAPTCHA. Tras entrar llega a `frmMatricula.aspx`.
PageMethods: `POST frmMatricula.aspx/<Método>`, `Content-Type: application/json; charset=utf-8`;
la respuesta es `{"d": "<json en string>"}` y hay que hacer `JSON.parse(r.d)`.

| Método | Body | Respuesta (campos usados) |
|---|---|---|
| ConsultaConvocatorias | `{}` | `[{ID_CONVOCATORIA, ID_PERIODO, DENTRO_FECHA, ESTADO, TIPOMATRICULA, MODALIDAD, FECHA_INICIO, FECHA_FINAL}]` |
| ObtieneCursos | `{idConvocatoria:"<n>", idPeriodo:"<n>"}` | `{Cursos:[{ID_MATERIA, DESCRIPCION_MATERIA, CANT_CREDITOS, ID_GRUPO /*0 = no matriculado*/}], EstadoCita, EsBloqueado, FechaCita}`. Además deja el periodo en la sesión del servidor |
| ConsultaCitaMatriculaEstudiante | `{}` | string `"True"` = cita activa; `"M"` = morosidad; si no, JSON `{ID_CITA, FECHA, FECHA_INICIOCONVOCATORIA, FECHA_FINCONVOCATORIA, VALIDA_CITADIA, TIEMPO_USO, VALIDA_TIEMPOUSO}` |
| ConsultaHorarios | `{idMateria:"<cod>"}` | `{EstadoCita, EsBloqueado, Horario:[{IdGrupo, Sede, CupoDisponible, Capacidad, CanMatriculados, EstadoGrupo, EstadoReservado, ListaProfesores:string[], TieneProfe, Itinerario:[{Dia, Inicio:"HH:MM", Fin:"HH:MM", Edificio, Aula}]}]}`. **`Horario === false` ⇒ sesión cerrada por inactividad** |
| AgregarMatricula | `{idMateria, idGrupo}` | `{Estado:boolean, ErrorString:string\|null}`. `ErrorString` puede ser `"ErrCoRequisito_<materia>"` o `"ErrCoRequisito2mas_<a>_<b>"`. **Con el curso ya matriculado, la página usa este mismo método para cambiar de grupo** (comentario `//cambio de grupo` en `ObtieneGrupo`) |
| AgregarMatricularCorequisito | `{idMateria, idGrupo}` | igual que AgregarMatricula; la página lo llama para el correquisito después de `ErrCoRequisito_<materia>` |

Días en `Dia`: L K M J V S (K = martes, M = miércoles). Profesores en formato `"APELLIDO APELLIDO NOMBRE"`.

## Comportamiento del bot
**Ciclo** (cada `intervaloSeg` más la variación aleatoria):
1. Sin sesión, inicia sesión. Si el login no llega a `frmMatricula.aspx`, avisa y pausa 15 min. Después de 3 fallos seguidos, se detiene.
2. `ConsultaConvocatorias` → toma la primera con `DENTRO_FECHA && ESTADO`. Si no hay ninguna, el estado es "fuera de periodo" y revisa de nuevo en 10 min.
3. `ObtieneCursos`. Si `EsBloqueado`, avisa y se detiene.
4. `ConsultaCitaMatriculaEstudiante` distinto de `"True"`: el estado es "esperando cita (FECHA)", revisa cada 5 min y registra `TIEMPO_USO`.
5. `ConsultaHorarios` para cada curso vigilado y cada curso ya matriculado, en secuencia con 1 s entre llamadas.
   Si alguna respuesta trae `Horario === false` o no es JSON, la sesión expiró: vuelve a iniciar sesión y no actúa en ese ciclo.
6. `decidir()` devuelve como máximo **una** acción. La ejecuta, o solo la registra si está en simulación, y luego verifica.

**Grupo válido:** `Sede === cfg.sede`, `CupoDisponible > 0`, ninguna sesión cae en una hora marcada `bloq` y no choca
con las sesiones de los otros cursos matriculados. Un choque es un solape estricto: `07:30–10:20` y `10:20–12:00` no chocan.

**Puntaje:** `total = nota + pesoHorario × fracción de minutos del grupo en horas 'pref'`.
- `nota`: para cada profesor del grupo se busca su nota en MisProfesores.
  - Si tiene al menos `minResenasCurso` (3) reseñas que calzan con el curso, se usa el promedio de "Calidad General" de esas reseñas.
  - Si no, se usa su calidad general (`c`), con `m` reseñas.
  - La nota del grupo es el promedio de los profesores con dato. Si ningún profesor tiene dato, `nota = null`.
- Orden de candidatos: primero los que tienen nota, por `total` de mayor a menor; después los que no, por bonus de horario.

**Agregar:** si hay menos de `maxCursos` matriculados en total, recorre los cursos vigilados en orden de prioridad.
Al primero sin matricular que tenga algún grupo válido, lo agrega (asegurar). *Mejora:* no toma el grupo que puntúa más
por sí solo, sino el que pertenece a la **mejor combinación factible** con los demás cursos vigilados pendientes.
- La combinación se evalúa con todos los grupos conocidos de esos cursos (Guía o `ConsultaHorarios`), tengan cupo o no.
- Así no ocupa un horario que bloquearía la única buena opción de un curso de mayor prioridad.
- Se compara por: 1) cantidad de cursos que caben y 2) suma de `total`.
- Basta con fuerza bruta: son ≤ 5 cursos × ~10 grupos.

**Cambiar:** para un curso vigilado ya matriculado en el grupo g0 se elige el mejor candidato g1 ≠ g0. Se cambia solo si:
- g0 y g1 tienen nota con al menos `minResenas` (5) reseñas, y
- `total(g1) − total(g0) ≥ umbralCambio` (1,5).

Para cambiar se llama `AgregarMatricula(materia, g1)`, sin eliminar g0.

**Correquisitos:** si llega `ErrCoRequisito_X`, el bot consulta los grupos de X, elige el mejor grupo válido que no choque
con el grupo recién elegido y llama `AgregarMatricularCorequisito(X, gx)`. Si llega `ErrCoRequisito2mas`, avisa
"requiere 2 correquisitos: hazlo manual" y deja de vigilar ese curso.

**Verificación:** después de cada acción real se llama `ObtieneCursos` de nuevo.
- Si es un cambio y el curso quedó con `ID_GRUPO === 0`: alerta crítica, intenta `AgregarMatricula(materia, g0)` una vez y pasa a simulación.
- Si quedó en g0: el cambio no se aplicó y se marca g1 como fallido durante 10 min.

**PC despierta (mejora):** mientras el bot está activo mantiene un proceso `powershell.exe` hijo que llama
`SetThreadExecutionState(ES_CONTINUOUS|ES_SYSTEM_REQUIRED)`. Así Windows no se suspende. Al detener el bot, ese proceso se cierra.

**Avisos:** notificación de Windows (toast por `powershell.exe`, con el AUMID de PowerShell), una línea en `data/eventos.log`
y el estado en la página. Se avisa en: matrícula, cambio, alerta, sesión fallida, fuera de periodo a dentro de periodo, y "haría X" (en simulación).

## Planes de estudio (verificados contra el expediente el 14/12/2026)
| Plan | Nombre | Cursos | Semestres | Fuente para `planes/<n>.json` |
|---|---|---|---|---|
| 2103 | Ingeniería en Computadores (Lic.) | 58 | 0–10 | `RAW["2103"]` de `mapa-planes-tec.html` (coincide con el expediente) |
| 710 | Ing. en Diseño Industrial, énfasis Comunicación Visual | 61 | 0–10 | `RAW["710"]` del mapa (coincide 61/61 con el expediente, incluidos requisitos y correquisitos) |
| 1320 | Bachillerato en Ingeniería Electromecánica | 62 | 0–8 (135 cr) | se extrae del expediente: Escuela de Ingeniería Electromecánica → 1320 |

Extracción desde el expediente (`tecdigital.tec.ac.cr/tda-expediente-estudiantil/`, pestaña "Plan de Estudios"): elegir el plan en los
select2 (`#select_plan`) y llamar `actualizarDatos()` (botón de lupa). Después se lee
`angular.element('[ng-repeat="level in Courses.levels"]').scope().level` → `{id:"Semestre N", courses:[{id_course, name, credits,
requirements:[{id}], co_requirements:[{id}]}]}`. El texto "No hay…" en `id` se descarta.
El plan 1320 tiene muchos laboratorios como correquisitos (EE0303+EE0304, EE0702+EE0703, EE0804+EE0805).

## Guía de Horario (mejora propuesta: preparar la matrícula con anticipación)
- El expediente → "Info. de Matrícula" → "Guía de Horario" (Sede / Carrera / Periodo) ya publica **2027 - Semestre 1**.
  Columnas: Código, Materia, Grupo ("001"), Créditos, Horario ("Martes - 13:0:14:50", una fila por sesión), Aula, Profesor
  ("Masis Flores David"), Cupo (capacidad), Tipo Materia, Tipo Grupo (Regular/Asistida), Reservados.
  Endpoint: `tda-expediente-estudiantil/ajax/tabla_guia_horario`. Los parámetros se toman del JS de la página en la Tarea 8b.
- **TEC Digital pide reCAPTCHA en el login** (`/register/`). El bot nunca lo resuelve. Abre una ventana visible de Chrome con un
  perfil propio (`data/perfil-tecdigital/`), el usuario inicia sesión a mano y el bot reutiliza esa sesión hasta que expira.
- Con la guía, la página "Preparar" hace tres cosas antes de la cita:
  - muestra todos los grupos de Cartago de los cursos elegidos, con profesor y nota;
  - descarga de antemano las reseñas de esos profesores;
  - calcula el **horario ideal**: la mejor combinación sin choques que respeta los bloqueos, en un calendario semanal.
- Esa misma sesión sirve para **Importar plan**: elegir escuela y plan, y guardar `planes/<n>.json` con el método de arriba.

## MisProfesores
- Índice: escuelas TEC 1135, 1354, 1365 y 1150 en `https://costarica.misprofesores.com/escuelas/<slug>_<id>`.
  Cada página trae `var dataSet = [...]` con `{i, n:nombre, a:apellidos, d, m:#calif, c:calidad}`.
- Coincidencia de nombres: se normaliza (mayúsculas, sin tildes, ñ a N, espacios colapsados) y se exige que **todos** los
  tokens de `n + a` estén en los tokens del nombre de la matrícula. Las entradas repetidas entre escuelas se fusionan
  (se suman las `m` y `c` se promedia ponderando por `m`).
- Reseñas: `https://costarica.misprofesores.com/profesores/<slug>_<id>?pag=N`, 5 por página.
  - De cada `<td class="class">` se toma el curso (`span.response`).
  - La "Calidad General" sale de `td.rating .score`.
  - Se pagina hasta encontrar una página sin reseñas.
- Coincidencia de curso: la reseña calza si su texto normalizado es igual al código, al nombre del curso o a un alias de `cfg.cursos[].alias`.
  *Mejora:* para la nota por curso solo cuentan las reseñas de los últimos `aniosResenas` (5) años, porque los profesores cambian.
  La "Facilidad" se muestra en la página, pero no entra en el puntaje.
- Caché en `data/profes.json` (TTL de 14 días). Las descargas van en segundo plano, a 1 petición por segundo, solo para
  profesores que aparecen en grupos vigilados. Mientras tanto se usa la nota del índice.

## Configuración (`data/config.json`, con valores por defecto)
```json
{ "simulacion": true, "intervaloSeg": 90, "maxCursos": 3, "sede": "CAMPUS TECNOLOGICO CENTRAL CARTAGO",
  "umbralCambio": 1.5, "minResenas": 5, "minResenasCurso": 3, "aniosResenas": 5, "pesoHorario": 1.0,
  "planes": ["2103"], "cursos": [{ "materia": "MA1103", "alias": [] }],
  "horario": { "V": { "07": "bloq" }, "L": { "08": "pref" } } }
```
`cursos` va en orden de prioridad. `horario[dia][hora "07".."21"]` vale `"pref"` o `"bloq"`; una celda sin valor es neutral.

## Interfaz local (`http://127.0.0.1:4317`, una sola página, estilo de `mapa-planes-tec.html` con la paleta corregida)
1. **Planes y cursos:**
   - Elegir el plan con un selector (2103, 710, 1320 y los importados) y ver sus cursos por semestre con créditos, requisitos y correquisitos.
   - Marcar los cursos a vigilar, ordenarlos (subir y bajar) y escribir alias. Se muestra la suma de créditos.
   - *Mejora:* al marcar un curso con correquisito, la página ofrece agregar el par, porque se matriculan juntos.
   - Los cursos que no aparecen en `ObtieneCursos` se marcan como "no disponible en esta matrícula".
2. **Preparar** (*mejora*): botón "Iniciar sesión en TEC Digital", que abre una ventana visible, más "Cargar guía de horarios" e
   "Importar plan". Muestra los grupos de Cartago de los cursos marcados (profesor, nota, facilidad, cupo) y el horario ideal en un calendario.
3. **Reglas:**
   - `maxCursos`, intervalo, umbral, mínimos de reseñas, años de reseñas y peso del horario.
   - Cuadrícula semanal L–S × 07–21: cada celda cicla neutral → preferido → bloqueado.
   - La sede se muestra fija.
4. **Estado:**
   - Fase (fuera de periodo, esperando cita, vigilando) y la cita.
   - Los grupos de cada curso con cupo, profesores, nota, puntaje y motivo si son inválidos.
   - Los últimos 50 eventos, el interruptor de simulación e Iniciar/Detener.
   - *Mejora:* apagar la simulación pide confirmación en un `<dialog>` que explica que a partir de ahí el bot matricula de verdad.

## Accesibilidad (WCAG 2.2 AA; revisada con la skill accessibility-review)
- **Estructura:**
  - `lang="es"`, landmarks (`header`, `nav`, `main`), un `h1` y un `h2` por sección, y un enlace "Saltar al contenido".
  - Las 4 secciones son un `tablist` con flechas izquierda/derecha, Inicio y Fin.
- **Formularios:** todo input tiene `<label>`. Los errores del servidor se muestran en texto junto al campo con `aria-describedby`
  y `aria-invalid`, y el foco va al primer error.
- **Cuadrícula de horario:**
  - Es una `<table>` con `<caption>` y `<th scope>` para días y horas, y cada celda es un `<button>`.
  - Nombre accesible por celda, por ejemplo "Lunes 08:00 a 09:00: preferido".
  - El estado se ve con texto o ícono (✓ Pref / ✕ Bloq) y no solo con color.
  - Tabindex móvil: Tab entra a la cuadrícula, las flechas se mueven y Espacio/Enter cicla el estado.
  - Botones para marcar una fila o una columna completa.
- **Prioridades:** los botones dicen "Subir prioridad de MA1103". Después de mover, una región `aria-live="polite"` anuncia
  "MA1103 ahora en posición 2" y el foco se queda en el botón.
- **Tablas de grupos:**
  - `<table>` con `<caption>` y encabezados con `scope`.
  - "Sin datos" en texto cuando no hay nota.
  - El motivo de invalidez en texto ("choca con CE2103", "otra sede", "sin cupo").
- **Avisos:**
  - El estado va en `aria-live="polite"` y solo se anuncia cuando cambia la fase o hay un evento nuevo, no en cada sondeo de 5 s.
  - Matrículas y alertas van con `role="alert"`.
  - El sondeo nunca mueve el foco.
- **Contraste:** se corrigen los tokens de la paleta (texto ≥ 4,5:1, controles y bordes ≥ 3:1):
  - Claro: `--mut #5c6868`, `--line #7b8a8a`, `--hi #c2410c`; `--op` solo como relleno con texto `--fg`.
  - Oscuro: `--re #ef7a75`; `--ap` y `--cu` en versiones claras (`#5fb3b8`, `#8fbf5f`) cuando son texto o borde.
- **Foco y tamaño:**
  - Foco visible con `outline: 3px solid` y desplazamiento de 2 px, nunca se quita.
  - Objetivos de al menos 24×24 px (celdas de 32 px).
  - Se puede usar al 200 % de zoom y en 320 px de ancho: una sola columna, y la cuadrícula se desplaza dentro de su contenedor.
- **Movimiento y tema:** se respetan `prefers-reduced-motion` (sin animaciones) y `prefers-color-scheme`, con el botón de tema del mapa.
- **Diálogos:** `<dialog>` nativo con `showModal()`. Escape cierra y el foco vuelve al botón que lo abrió.
- **Pruebas:**
  - `@axe-core/playwright` (dev) sin violaciones en las 4 secciones, en tema claro y oscuro.
  - Más una pasada manual solo con teclado y otra con Narrador de Windows.

## Decisiones mías (el usuario puede corregirlas)
Umbral de 1,5 puntos y 5 reseñas; 3 reseñas para la nota por curso; intervalo de 90 s; una acción por ciclo;
`maxCursos` cuenta el total de matriculados; con profesor desconocido no hay cambio; solo notificaciones de Windows;
planes como JSON (2103 y 710 del mapa, 1320 del expediente, otros con "Importar plan"); reseñas de los últimos 5 años;
y estas mejoras propuestas por mí: guía de horarios y horario ideal, agregar por combinación, sugerir el correquisito,
PC despierta, confirmación al salir de simulación y accesibilidad WCAG 2.2 AA. Repo en `C:\Users\adrim\Downloads\bot-matricula-tec`.

## Riesgos abiertos
- Que `AgregarMatricula` cambie de grupo de forma atómica se infiere del JS de la página; se confirma en la primera corrida supervisada (Tarea 9).
- No se sabe qué limita `TIEMPO_USO`/`VALIDA_TIEMPOUSO`. Se registra en cada ciclo para entenderlo.
- Si la PC se suspende o se apaga, el bot se detiene. Se mitiga con la mejora "PC despierta"; un apagado no se puede evitar.
- La sesión de TEC Digital expira. Cuando eso pasa, la página "Preparar" pide iniciar sesión de nuevo a mano.
  Lo crítico del día de la matrícula (el Sistema de Matrícula) no depende de TEC Digital.

## Cambios respecto al diseño inicial (14/12/2026, durante la construcción)
Cosas que salieron de datos reales o de pruebas y cambiaron lo planeado:
- **MisProfesores tiene muchísimas entradas repetidas** por profesor (p. ej. ~100 "David Masis"). La coincidencia de nombres exige que todos los
  tokens de la entrada estén en el nombre de la matrícula, pero ahora entre las que calzan se queda **solo con las de más tokens** (la más específica)
  y las fusiona ponderando por reseñas. Una entrada de un solo token no cuenta.
- `Resena` incluye `facilidad` y `anio`; `Nota` vive en `profes.ts`; `notaDeGrupo` promedia a los profesores de un grupo (reseñas = el mínimo).
  `CacheProfes` recibe un objeto de opciones (`ttlDias`, `esperaMs`, `ahora`).
- **Sin sesión, el Sistema de Matrícula no devuelve HTML**: responde 200 con `{"d":"Error Object reference not set…"}`. El cliente lo trata como
  `SesionExpirada`. Para no iniciar sesión en bucle por un error real del servidor, una `SesionExpirada` con una sesión abierta hace menos de 1 minuto
  se toma como error de esa consulta (se registra y se sigue).
- Si no hay cita todavía, el bot espera hasta la hora de la cita (entre 30 s y 5 min) en vez de siempre 5 min. Tras una acción real el siguiente ciclo es a los 3 s.
- `mejorCombinacion` recibe un **máximo de cursos** (los cupos de matrícula que quedan) y explora primero los grupos de mejor puntaje; tiene un tope de
  400 000 nodos para que 8+ cursos no cuelguen la página. Así un curso que choca ya no ocupa el lugar de otro.
- **Guía de horarios (TEC Digital)**: `POST /tda-expediente-estudiantil/ajax/tabla_guia_horario` con `sede` (`CA` = Cartago), `carrera` y `periodo`
  (`2027_S_1`); las carreras salen de `ajax/combos/carga_carreras_tds_lib` (~105 unidades) y los periodos de `ajax/combos/carga_periodos_tds_lib`.
  Cada fila es una sesión (`Martes - 13:0:14:50`); `Cupo` es la capacidad, no los cupos libres.
- **Importar plan**: en el expediente hay que activar la pestaña "Plan de Estudios" antes de elegir el plan (si no, el encabezado no es visible).
- La interfaz se sirve como `index.html` + `app.css` + `app.js` con CSP estricta (`default-src 'self'`). El servidor local rechaza `Host` no local,
  `Origin` ajeno y escrituras que no sean `application/json`, para que otra página web abierta en tu navegador no pueda manejar el bot.
- Se agregó la pestaña **Preparar** (sesión de TEC Digital, guía, horario ideal, importar plan) como cuarta sección.

## Precalentado y ráfaga (añadido el 14/12/2026)
Objetivo del usuario: agarrar y asegurar los cupos lo más rápido posible. La evaluación (notas, combinación, horario) cuesta milisegundos; lo lento
era releer todo en cada ciclo y hacer una sola acción por ciclo (~5–8 s por curso). Ahora:
- **Antes de la cita** el bot ya lee los grupos de los cursos vigilados (el sistema los muestra antes de la cita) y deja en el Estado una
  **"Lista preparada para tu cita, en este orden: 1. … 2. …"** (calculada con `planRafaga`). Cadencia: cada 5 min si faltan más de 15 min, cada
  1 min hasta 2 min antes, y en los últimos 2 min cada 15 s, despertando justo después de la hora de la cita (`esperaCita`).
- **Ráfaga**: en el primer ciclo con la cita abierta usa esos grupos (si tienen ≤ 30 s; si no, los lee de una vez **en paralelo**) y dispara, en orden de
  prioridad, el mejor grupo de cada curso **sin releer ni pausar** entre intentos. Si uno falla (sin cupo, error), pasa al siguiente candidato en el acto
  (el grupo fallido queda excluido 10 min). Los correquisitos se resuelven igual que antes. Se **verifica una sola vez al final** con `ObtieneCursos`;
  si algo que el sistema dijo "ok" no aparece matriculado, alerta. Una ráfaga por convocatoria (se rearma si la cita se apaga y vuelve a abrirse).
- **Después** vuelve el ciclo normal (intervalo ≥ 60 s, una acción por ciclo, lectura secuencial con 1 s de pausa) para mejorar (cambios de grupo) y
  agarrar cupos que se liberen. El "1 s entre consultas" ya no aplica al precalentado ni a la ráfaga.
- **Simulación**: la ráfaga solo avisa el plan completo ("Haría matricular N cursos") y no consume la ráfaga real: al apagar la simulación con la cita abierta, dispara.
- `mejorCombinacion` se reescribió para ser rápida: calcula una sola vez el puntaje de cada grupo y la matriz de choques, y poda por cantidad. Medido:
  5 cursos × 12 grupos pasó de 165 ms a 7 ms; 8 × 12, de 3,2 s a 29 ms; peor caso (10 × 20 con horarios apretados) ~70 ms por decisión.
- No medido todavía contra el sistema real (el inicio de sesión del bot sigue pendiente de la clave correcta): la latencia de red por intento es la incógnita.
