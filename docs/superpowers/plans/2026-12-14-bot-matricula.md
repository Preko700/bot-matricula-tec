# Bot de matrícula TEC: plan de implementación

> **Para agentes:** usar superpowers:executing-plans (ejecución nativa en esta sesión, recomendada) tarea por tarea.
> Los pasos usan casillas (`- [ ]`).

**Goal:** Bot local que vigila cupos del Sistema de Matrícula del TEC y matricula o mejora grupos según profesores y horario.
**Architecture:** Un proceso Node: un servidor HTTP local (UI + API) y un ciclo de bot. Lógica pura (`horario`, `profes`, `decision`)
separada de la E/S (`matricula`, `credenciales`, `notificar`); la E/S se inyecta para probar con fixtures.
**Tech Stack:** Node 24 (TS por type-stripping), node:test, node:http, playwright-core (Chrome del sistema), PowerShell (DPAPI, toast).
**Spec:** `docs/superpowers/specs/2026-12-14-bot-matricula-design.md`

## Global Constraints
- Sede permitida exacta: `CAMPUS TECNOLOGICO CENTRAL CARTAGO`.
- `intervaloSeg` ≥ 60; variación aleatoria de 0–20 %; 1 s entre `ConsultaHorarios`; 1 req/s a MisProfesores.
- Nunca existe código que llame `EliminarMatricula*`.
- `simulacion` por defecto `true`; el servidor escucha solo en `127.0.0.1:4317`.
- Imports con extensión `.ts`; solo sintaxis TS borrable (sin `enum`, sin `namespace`, sin parameter properties).
- Contraseña: solo en memoria durante el login; nunca en logs, eventos ni respuestas de la API.
- El login de TEC Digital lo hace siempre el usuario a mano (tiene reCAPTCHA); ningún código llena ni envía ese formulario.
- UI: WCAG 2.2 AA según la sección de Accesibilidad de la Parte A; texto en español.
- Commits locales; nada de push a GitHub sin preguntar. Antes del primer commit, preguntar si incluir `Co-Authored-By` (en Tecflix no lo quiso).

## Review Focus
1. La sesión expira a mitad de ciclo (`Horario === false` o HTML en vez de JSON): debe volver a iniciar sesión sin actuar. Test en la Tarea 7.
2. Grupo sin profesor (`ListaProfesores: []`, `TieneProfe:false`) o con 2 profesores: nota `null` o promedio, sin romperse. Test en la Tarea 5.
3. Nombres con tildes o ñ, orden distinto, o el mismo profesor en 2 escuelas de MisProfesores: deben calzar y fusionarse. Test en la Tarea 3.
4. Sesiones contiguas (`07:30–10:20` y `10:20–12:00`): no es choque. Test en la Tarea 2.
5. Después de un cambio, `ObtieneCursos` muestra `ID_GRUPO` 0 o el grupo viejo: alerta y recuperación, nunca seguir en silencio. Test en la Tarea 7.

---

### Tarea 1: Proyecto base, planes y documentos
**Files:** Create `package.json`, `.gitignore` (`node_modules/`, `data/`), `planes/2103.json`, `planes/710.json`,
`src/planes.ts`, `test/planes.test.ts`, `docs/superpowers/specs/2026-12-14-bot-matricula-design.md` (Parte A),
`docs/superpowers/plans/2026-12-14-bot-matricula.md` (Parte B), `README.md` (uso: credenciales, iniciar, simulación, suspensión).
**Interfaces — Produces:**
`type CursoPlan = { codigo: string; nombre: string; semestre: number; creditos: number; requisitos: string[]; correquisitos: string[] }`
`type Plan = { codigo: string; nombre: string; cursos: CursoPlan[] }`
`cargarPlanes(dir: string): Promise<Plan[]>`
- [ ] `git init`. `package.json`: `"type":"module"`, scripts `start: node src/main.ts`, `test: node --test "test/**/*.test.ts"`,
  `check: tsc --noEmit`, `credenciales: node src/credenciales.ts`; deps `playwright-core`, devDeps `typescript`, `@types/node`; `npm i`.
- [ ] Generar `planes/2103.json` y `planes/710.json` a partir de `RAW` en `C:\Users\adrim\Downloads\mapa-planes-tec.html`
  (líneas `codigo|nombre|sem|cr|reqs|coreqs`) con un comando de un solo uso que no queda en el repo. Nombres con la primera letra en mayúscula.
- [ ] Generar `planes/1320.json` desde el expediente con Claude in Chrome y la sesión ya iniciada del usuario, solo lectura,
  con el método de la Parte A. Así se hizo la recon; la Tarea 8b deja ese método dentro del bot.
- [ ] Test que falla:
```ts
test('carga planes 2103, 710 y 1320', async () => {
  const p = await cargarPlanes('planes'); const by = (n: string) => p.find(x => x.codigo === n)!;
  assert.deepEqual([by('2103').cursos.length, by('710').cursos.length, by('1320').cursos.length], [58, 61, 62]);
  assert.equal(by('2103').cursos.find(x => x.codigo === 'CE5601')!.requisitos.length, 7);
  assert.deepEqual(by('2103').cursos.find(x => x.codigo === 'CE1117')!.correquisitos, ['CE1114']);
  assert.deepEqual(by('710').cursos.find(x => x.codigo === 'ID2107')!.correquisitos, ['ID2108', 'ID2302']);
  assert.deepEqual(by('1320').cursos.find(x => x.codigo === 'EE0304')!.correquisitos, ['EE0303']);
  assert.equal(by('1320').cursos.reduce((a, c) => a + c.creditos, 0), 135);
});
```
- [ ] Implementar `cargarPlanes` (lee `*.json` del directorio). Correr `npm test` (PASS) y `npm run check` (sin errores).
- [ ] Commit `chore: proyecto base, planes 2103/710 y documentos`.

### Tarea 2: Horario (sesiones, choques, bloqueos, bonus)
**Files:** Create `src/horario.ts`, `test/horario.test.ts`.
**Interfaces — Produces:**
`type Dia = 'L'|'K'|'M'|'J'|'V'|'S'`; `type Sesion = { dia: Dia; inicio: string; fin: string }`;
`type Horario = Partial<Record<Dia, Record<string, 'pref'|'bloq'>>>`
`chocan(a: Sesion[], b: Sesion[]): boolean`; `violaBloqueo(s: Sesion[], h: Horario): boolean`; `fraccionPreferida(s: Sesion[], h: Horario): number /*0..1 por minutos*/`
- [ ] Tests que fallan:
```ts
const s = (dia, inicio, fin) => ({ dia, inicio, fin });
test('contiguas no chocan', () => assert.equal(chocan([s('K','07:30','10:20')],[s('K','10:20','12:00')]), false));
test('solape choca', () => assert.equal(chocan([s('K','07:30','10:20')],[s('K','10:00','11:00')]), true));
test('otro día no choca', () => assert.equal(chocan([s('K','07:30','10:20')],[s('M','07:30','10:20')]), false));
test('bloqueo por hora tocada', () => assert.equal(violaBloqueo([s('V','16:30','17:10')], { V: { '17': 'bloq' } }), true));
test('fin exacto en hora bloqueada no viola', () => assert.equal(violaBloqueo([s('V','16:00','17:00')], { V: { '17': 'bloq' } }), false));
test('fracción preferida', () => assert.equal(fraccionPreferida([s('L','08:00','10:00')], { L: { '08': 'pref' } }), 0.5));
```
- [ ] Implementar con minutos desde medianoche e intervalos semiabiertos `[inicio, fin)`. Correr los tests: PASS.
- [ ] Commit `feat: reglas de horario`.

### Tarea 3: Índice de MisProfesores y coincidencia de nombres
**Files:** Create `src/profes.ts`, `test/profes-indice.test.ts`, `test/fixtures/mp-escuela.html` (recorte real de la escuela 1135
con unos 6 registros; incluir un profesor repetido en otro fixture `mp-escuela-2.html`).
**Interfaces — Produces:**
`type ProfeMP = { ids: string[]; nombre: string; resenas: number; calidad: number | null }`
`parsearEscuela(html: string): ProfeMP[]`; `normalizar(s: string): string`;
`crearIndice(listas: ProfeMP[][]): (nombreMatricula: string) => ProfeMP | null`
- [ ] Tests que fallan (los valores salen de los fixtures):
```ts
test('normaliza tildes y ñ', () => assert.equal(normalizar(' Acuña  Prado, Luis '), 'ACUNA PRADO LUIS'));
test('calza aunque cambie el orden', () => assert.equal(buscar('ACUÑA PRADO LUIS')?.nombre, 'Luis Acuña Prado'));
test('fusiona repetidos entre escuelas', () => { const p = buscar('MORA ROJAS DIEGO')!; assert.deepEqual(p.ids.length, 2); assert.equal(p.resenas, 112 + 3); });
test('no calza con un token de menos en la matrícula', () => assert.equal(buscar('PRADO LUIS'), null));
test('profe sin calificaciones => calidad null', () => assert.equal(parsearEscuela(html).find(p => p.resenas === 0)!.calidad, null));
```
- [ ] Implementar: regex `var dataSet = (\[.*?\]);` con `JSON.parse`; `normalizar` con NFD, quitar diacríticos, mayúsculas y quitar signos.
  La fusión de `calidad` se pondera por `resenas`. Correr los tests: PASS.
- [ ] Commit `feat: índice de MisProfesores`.

### Tarea 4: Reseñas por profesor, nota por curso y caché
**Files:** Modify `src/profes.ts`; Create `test/profes-resenas.test.ts`, `test/fixtures/mp-profe-p1.html`, `mp-profe-vacia.html`.
**Interfaces — Consumes:** `ProfeMP`, `normalizar`. **Produces:**
`type Resena = { curso: string; calidad: number }`; `parsearResenas(html: string): Resena[]`;
`notaDeCurso(p: ProfeMP, resenas: Resena[], curso: { codigo: string; nombre: string; alias: string[] }, minCurso: number): { nota: number | null; resenas: number }`;
`class CacheProfes { constructor(ruta: string, fetchTexto: (url: string) => Promise<string>, ttlDias = 14); obtener(p: ProfeMP): Resena[] | null; encolar(p: ProfeMP): void }`
(la cola descarga en segundo plano a 1 req/s, pagina con `?pag=N` hasta que una página no traiga reseñas y guarda en disco).
- [ ] Tests que fallan:
```ts
test('parsea curso y calidad', () => assert.deepEqual(parsearResenas(p1)[0], { curso: 'BD I', calidad: 10 }));
test('página vacía => []', () => assert.deepEqual(parsearResenas(vacia), []));
test('usa nota por curso con ≥3 reseñas del curso', () => assert.deepEqual(notaDeCurso(p, tresDeBD1MasOtras, cursoBD1, 3), { nota: 8, resenas: 3 }));
test('si no, usa la general', () => assert.deepEqual(notaDeCurso(p /*calidad 8.8, 112*/, dosDeBD1, cursoBD1, 3), { nota: 8.8, resenas: 112 }));
test('alias calza', () => assert.equal(notaDeCurso(p, [{curso:'bd 1',calidad:6},{curso:'BD1',calidad:6},{curso:'BD I',calidad:6}], {...cursoBD1, alias:['bd 1','bd1','bd i']}, 3).nota, 6));
test('cache pagina hasta vacía y respeta TTL', async () => { /* fetch falso que cuenta llamadas: p1, p2, vacía => 3 llamadas; segunda obtención dentro del TTL => 0 llamadas */ });
```
- [ ] Implementar. Correr los tests: PASS. Commit `feat: reseñas y nota por curso`.

### Tarea 5: Decisión (pura)
**Files:** Create `src/decision.ts`, `test/decision.test.ts`.
**Interfaces — Consumes:** `Sesion`, `Horario`, `chocan`, `violaBloqueo`, `fraccionPreferida`. **Produces:**
`type Grupo = { materia: string; grupo: number; sede: string; cupo: number; profesores: string[]; sesiones: Sesion[] }`
`type CursoMat = { materia: string; nombre: string; creditos: number; grupoActual: number }`
`type Config = { simulacion: boolean; intervaloSeg: number; maxCursos: number; sede: string; umbralCambio: number; minResenas: number; minResenasCurso: number; pesoHorario: number; planes: string[]; cursos: { materia: string; alias: string[] }[]; horario: Horario }`
`type Nota = { nota: number | null; resenas: number }`
`type Accion = { tipo: 'agregar'; materia: string; grupo: number; motivo: string } | { tipo: 'cambiar'; materia: string; de: number; a: number; motivo: string }`
`type Evaluado = Grupo & { valido: boolean; razon?: string; nota: Nota; total: number | null }`
`evaluar(materia: string, grupos: Map<string, Grupo[]>, cursos: CursoMat[], cfg: Config, notaDe: (g: Grupo) => Nota): Evaluado[] /*ordenados*/`
`decidir(cursos: CursoMat[], grupos: Map<string, Grupo[]>, cfg: Config, notaDe: (g: Grupo) => Nota, excluir?: Set<string> /*"MAT#grupo" fallidos*/): Accion | null`
- [ ] Tests que fallan (escenarios armados con un helper `g(materia, grupo, {cupo, sede, profes, sesiones})`):
```ts
test('agrega el mejor válido del curso de mayor prioridad', () => assert.deepEqual(decidir(...), { tipo:'agregar', materia:'MA1103', grupo:4, motivo: m }));
test('ignora otra sede', ...);           // único grupo con cupo en SAN JOSE => null
test('ignora cupo 0', ...);
test('ignora choque con otro curso matriculado', ...);
test('respeta bloqueos', ...);
test('respeta maxCursos', ...);           // 3 matriculados, max 3 => no agrega
test('asegura aunque el profe sea malo', ...); // único válido con nota 3 => agrega
test('cambia si mejora ≥ umbral con reseñas suficientes', ...); // 6.0 -> 7.6 => cambiar
test('no cambia si mejora < umbral', ...);     // 6.0 -> 7.4 => null
test('no cambia con profe desconocido', ...);  // nota null en g0 o g1 => null
test('grupo sin profesor => nota null, no revienta', ...);
test('dos profesores => promedio', ...);
test('nunca devuelve otra cosa que agregar/cambiar', ...); // recorre todos los escenarios
test('agrega pensando en la combinación', ...); // A (prioridad 2) tiene g1 nota 9 que choca con el único grupo de B (prioridad 1, aún sin cupo) => agrega A g2 nota 7
test('combinación usa grupos sin cupo de los pendientes', ...); // B sin cupo hoy igual reserva su horario en la evaluación
```
**Produces además:** `mejorCombinacion(pendientes: string[], grupos: Map<string, Grupo[]>, fijos: Sesion[], cfg: Config, notaDe): Map<string, Grupo>`
(fuerza bruta; desempate por cantidad de cursos y después por la suma de `total`). La usa la Tarea 8b para el horario ideal.
- [ ] Implementar `decidir`: primero agregar (por prioridad, mientras `matriculados < maxCursos`, eligiendo el grupo de
  `mejorCombinacion`) y después cambiar. Ignora `excluir`.
  Correr los tests: PASS. Commit `feat: motor de decisión`.

### Tarea 6: Cliente del Sistema de Matrícula y credenciales
**Files:** Create `src/matricula.ts`, `src/credenciales.ts`, `test/matricula.test.ts`, `test/fixtures/tec-*.json`
(convocatorias, cursos, cita "True" y cita-objeto, horarios MA1103, horarios-expirado `{Horario:false}`; armados con las formas de la Parte A y datos ficticios).
**Interfaces — Consumes:** `Grupo`, `CursoMat`, `Sesion`. **Produces:**
`type Post = (metodo: string, body: object) => Promise<string /*texto crudo*/>`
`class SesionExpirada extends Error {}`
`crearCliente(post: Post): { convocatoriaActiva(): Promise<{ id: number; periodo: number; tipo: string } | null>; cursos(conv): Promise<{ cursos: CursoMat[]; bloqueado: boolean }>; citaActiva(): Promise<{ activa: boolean; info?: object }>; grupos(materia: string): Promise<Grupo[]>; agregar(materia: string, grupo: number): Promise<{ ok: boolean; error: string | null; coreq?: string; coreq2?: [string, string] }>; agregarCoreq(materia: string, grupo: number): Promise<{ ok: boolean; error: string | null }> }`
`iniciarSesion(cred: { correo: string; clave: string }): Promise<{ post: Post; cerrar(): Promise<void> }>` (Playwright: `chromium.launch({ channel: 'chrome', headless: true })`,
completa los placeholders y espera `**/frmMatricula.aspx`; `post` usa `context.request.post(BASE + 'frmMatricula.aspx/' + metodo, { data: body })`).
`guardarCredenciales()` (CLI: pide el correo por readline y la clave con `Read-Host -AsSecureString` en `powershell.exe`, y guarda el blob DPAPI en `data/cred.json`); `leerCredenciales(): Promise<{ correo: string; clave: string }>`.
- [ ] Tests que fallan (`post` falso que devuelve los fixtures):
```ts
test('convocatoria activa', async () => assert.deepEqual(await cli.convocatoriaActiva(), { id: 101, periodo: 7, tipo: 'Ordinaria' }));
test('mapea grupos', async () => assert.deepEqual((await cli.grupos('MA1103'))[0], { materia:'MA1103', grupo:1, sede:'CAMPUS TECNOLOGICO CENTRAL CARTAGO', cupo:5, profesores:['ACUÑA PRADO LUIS'], sesiones:[{dia:'K',inicio:'13:00',fin:'16:50'},{dia:'M',inicio:'13:00',fin:'16:50'},{dia:'J',inicio:'13:00',fin:'15:50'}] }));
test('Horario false => SesionExpirada', async () => assert.rejects(cliExp.grupos('MA1103'), SesionExpirada));
test('HTML en vez de JSON => SesionExpirada', async () => assert.rejects(cliHtml.citaActiva(), SesionExpirada));
test('cita "True" => activa', ...); test('cita objeto => inactiva con info', ...);
test('ErrCoRequisito_FI1202 => coreq', async () => assert.equal((await cliCo.agregar('FI1102', 2)).coreq, 'FI1202'));
test('no existe eliminar', () => assert.equal(Object.keys(cli).some(k => /elimin/i.test(k)), false));
```
- [ ] Implementar. El login y DPAPI no tienen test automático; se verifican en la Tarea 9. Correr los tests: PASS.
- [ ] Commit `feat: cliente del sistema de matrícula y credenciales DPAPI`.

### Tarea 7: Ciclo del bot y avisos
**Files:** Create `src/bot.ts`, `src/notificar.ts`, `test/bot.test.ts`.
**Interfaces — Consumes:** cliente (Tarea 6), `decidir`/`evaluar` (Tarea 5), `CacheProfes` y el índice (Tareas 3–4). **Produces:**
`type Estado = { fase: 'detenido'|'fuera de periodo'|'esperando cita'|'vigilando'|'pausado'; cita?: object; cursos: CursoMat[]; grupos: Record<string, Evaluado[]>; eventos: { t: string; tipo: string; texto: string }[]; ultimoCiclo?: string }`
`crearBot(deps: { abrirSesion: () => Promise<{ post: Post; cerrar(): Promise<void> }>; cfg: () => Config; notaDe: (g: Grupo) => Nota; avisar: (titulo: string, texto: string) => void; mantenerDespierto: () => () => void; ahora?: () => Date }): { ciclo(): Promise<number /*ms hasta el próximo ciclo*/>; iniciar(): void; detener(): void; estado(): Estado }`
`avisar(titulo, texto)` en `notificar.ts`: toast con `powershell.exe` y una línea añadida a `data/eventos.log`.
`mantenerDespierto(): () => void` en `notificar.ts`: lanza el `powershell.exe` hijo con `SetThreadExecutionState` y devuelve la función
que lo cierra. `iniciar()` la llama y `detener()` la libera; también se libera al salir del proceso.
- [ ] Tests que fallan (cliente falso con guion de respuestas):
```ts
test('simulación no llama agregar y avisa "haría"', ...);
test('agrega y verifica con ObtieneCursos', ...);
test('sesión expirada => reabre sesión y no actúa ese ciclo', ...);
test('fuera de periodo => espera 10 min', async () => assert.equal(await bot.ciclo(), 600_000));
test('sin cita => espera 5 min', ...);
test('cambio que deja ID_GRUPO 0 => alerta, reintenta g0 y pasa a simulación', ...);
test('cambio que deja g0 => excluye g1 por 10 min', ...);
test('coreq: agrega el correquisito con grupo compatible', ...);
test('3 logins fallidos => fase detenido', ...);
test('intervalo nunca < 60 s y variación 0–20 %', ...);
test('iniciar mantiene despierto y detener lo libera', ...); // mantenerDespierto inyectado y espiado
```
- [ ] Implementar. Correr los tests: PASS. Commit `feat: ciclo del bot y avisos`.

### Tarea 8: Servidor local, interfaz y arranque
**Files:** Create `src/servidor.ts`, `src/config.ts`, `src/main.ts`, `ui/index.html`, `test/servidor.test.ts`.
**Interfaces — Produces:** `leerConfig(ruta): Config` (crea los valores por defecto si no existe); `validarConfig(x: unknown): Config` (lanza un error si algo es inválido);
API: `GET /` (ui), `GET /api/planes`, `GET|PUT /api/config`, `GET /api/estado`, `POST /api/bot {activo:boolean}`, `POST /api/simulacion {activa:boolean}`.
- [ ] Tests que fallan:
```ts
test('rechaza intervalo < 60', () => assert.throws(() => validarConfig({ ...def, intervaloSeg: 30 })));
test('rechaza otra sede', () => assert.throws(() => validarConfig({ ...def, sede: 'CAMPUS TECNOLOGICO LOCAL SAN JOSE' })));
test('PUT /api/config persiste', async () => { /* levantar en puerto 0, PUT, GET => igual */ });
test('estado nunca incluye la clave', async () => assert.equal(JSON.stringify(await get('/api/estado')).includes('clave'), false));
test('escucha solo en 127.0.0.1', ...);
test('a11y: sin violaciones axe en las 4 secciones, tema claro y oscuro', async () => { /* playwright-core + @axe-core/playwright contra el servidor en puerto 0 */ });
test('a11y: cuadrícula operable con teclado', async () => { /* Tab entra, flechas mueven, Espacio cicla; aria-label refleja "preferido"/"bloqueado" */ });
test('a11y: subir prioridad anuncia la nueva posición y conserva el foco', ...);
test('a11y: apagar simulación abre un dialog modal; Escape lo cierra y el foco vuelve al interruptor', ...);
```
- [ ] Agregar la devDependency `@axe-core/playwright`.
- [ ] `ui/index.html`: las 4 secciones de la Parte A (Planes y cursos, Preparar, Reglas, Estado), en JS sin frameworks y
  cumpliendo cada punto de la sección de Accesibilidad (paleta corregida incluida).
  - Selector de plan, suma de créditos y sugerencia de correquisito.
  - Polling de `/api/estado` cada 5 s, que solo anuncia cambios.
- [ ] `main.ts`: lee la config, arma el índice de profes (descarga las 4 escuelas al iniciar, o usa la caché), crea el bot y el servidor e imprime la URL.
  `notaDe(g)`: para cada profesor, `buscar(nombre)` en el índice, luego `cache.obtener`; si es `null`, `cache.encolar` y usa la nota del índice.
  Después aplica `notaDeCurso` con el nombre y los alias del curso, y promedia entre los profesores con dato.
- [ ] Correr los tests (PASS) y `npm run check`. Revisión manual en el navegador: marcar cursos, ordenarlos, la cuadrícula de horario y guardar. Commit `feat: interfaz local`.

### Tarea 8b: TEC Digital con sesión manual: guía de horarios, horario ideal e importar plan
**Files:** Create `src/tecdigital.ts`, `test/tecdigital.test.ts`, `test/fixtures/guia-ma.html` (recorte de la tabla de la Escuela de Matemática,
2027 - Semestre 1, con MA1103 grupos 001–004); Modify `src/servidor.ts`, `ui/index.html`.
**Interfaces — Consumes:** `Grupo`, `Sesion`, `mejorCombinacion` (Tarea 5), `CacheProfes.encolar` (Tarea 4), `Plan` (Tarea 1). **Produces:**
`abrirTecDigital(): Promise<{ listo(): Promise<boolean>; pedir(url: string, form?: Record<string,string>): Promise<string>; cerrar(): Promise<void> }>`
(Playwright `launchPersistentContext('data/perfil-tecdigital', { channel: 'chrome', headless: false })` abre `https://tecdigital.tec.ac.cr/dotlrn/index`.
El usuario inicia sesión. `listo()` vale `true` cuando la URL ya no está en `/register/`. Ningún código toca el formulario de login.)
`parsearGuia(html: string): Grupo[]` (agrupa las filas por materia y grupo; "001" → 1; "Martes - 13:0:14:50" → `{dia:'K', inicio:'13:00', fin:'14:50'}`;
nombres de profesor tal como vienen; `sede` = la sede consultada).
`descargarGuia(td, periodo: string, sede: string): Promise<Grupo[]>` (recorre todas las carreras del combo, 1 req/s, y guarda en caché `data/guia-<periodo>.json`).
`importarPlan(td, escuela: string, plan: string): Promise<Plan>` (método de la Parte A dentro de una página de ese contexto).
API: `POST /api/tecdigital/abrir`, `GET /api/tecdigital/estado`, `POST /api/guia {periodo}`, `GET /api/ideal`, `POST /api/planes/importar {escuela, plan}`.
- [ ] Primero, leer el JS de "Guía de Horario" con la sesión abierta y anotar en el README los parámetros exactos de
  `ajax/tabla_guia_horario` y `ajax/combos/carga_carreras_tds_lib`.
- [ ] Tests que fallan:
```ts
test('parsea la guía: horas raras y día', () => assert.deepEqual(parsearGuia(ma).find(g => g.materia === 'MA1103' && g.grupo === 4)!.sesiones,
  [{ dia: 'K', inicio: '13:00', fin: '14:50' }, { dia: 'J', inicio: '13:00', fin: '14:50' }]));
test('parsea la guía: profesor y grupo', () => assert.deepEqual(parsearGuia(ma).find(g => g.materia === 'MA1103' && g.grupo === 1)!.profesores, ['Masis Flores David']));
test('nombre de la guía y de la matrícula calzan con el mismo profe de MisProfesores', ...); // "Oviedo Ugalde Norberto" y "OVIEDO UGALDE NORBERTO"
test('horario ideal respeta bloqueos y no choca', ...);
```
- [ ] Implementar. Al cargar la guía, encolar en `CacheProfes` a los profesores de los cursos marcados.
  En la página "Preparar": lista de grupos y calendario semanal del ideal (una tabla accesible, con la misma regla de texto además del color).
- [ ] Revisión manual con el usuario: abrir TEC Digital, iniciar sesión y cargar la guía de 2027 - Semestre 1. Correr los tests: PASS.
  Commit `feat: guía de horarios, horario ideal e importar plan`.

### Tarea 9: Verificación en vivo (con el usuario)
- [ ] **Antes de la matrícula (ya posible):** cargar la guía 2027 - Semestre 1 y comprobar:
  - el horario ideal tiene sentido;
  - las notas de MisProfesores calzan con los nombres;
  - "Importar plan" reproduce el 1320.
- [ ] `npm run credenciales`: lo hace el usuario en su terminal (yo no veo la clave).
- [ ] Con una convocatoria abierta (la próxima disponible): `npm start` en **simulación**. Comprobar:
  - el login funciona;
  - se detecta la convocatoria y la cita;
  - los grupos aparecen con profesores y nota;
  - los eventos "haría X" son coherentes con las reglas;
  - `TIEMPO_USO` queda registrado.
- [ ] Primera acción real **supervisada** durante la cita del I Semestre 2027: desactivar la simulación con un solo curso vigilado.
  Confirmar en la página oficial el resultado de un agregar y, si se puede, de un cambio de grupo, y que el grupo viejo se liberó.
- [ ] Si el cambio no resultó atómico: dejar `umbralCambio` en un valor imposible (los cambios quedan desactivados) y documentarlo en el README.

## Verificación de punta a punta
`npm test` y `npm run check` en verde, más la Tarea 9: una corrida en simulación contra el sistema real y luego una acción real supervisada.
