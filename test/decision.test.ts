import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aplicarAgregar, decidir, evaluar, mejorCombinacion, notaDeGrupo, planRafaga } from '../src/decision.ts';
import type { Accion, Config, CursoMat, Grupo } from '../src/decision.ts';
import type { Nota } from '../src/profes.ts';
import type { Dia, Sesion } from '../src/horario.ts';

const SEDE = 'CAMPUS TECNOLOGICO CENTRAL CARTAGO';
const s = (dia: Dia, inicio: string, fin: string): Sesion => ({ dia, inicio, fin });
const g = (materia: string, grupo: number, o: Partial<Grupo> = {}): Grupo => ({
  materia, grupo, sede: SEDE, cupo: 5, profesores: ['Prof Uno'], sesiones: [], ...o,
});
const mapa = (...gs: Grupo[]): Map<string, Grupo[]> => {
  const m = new Map<string, Grupo[]>();
  for (const x of gs) m.set(x.materia, [...(m.get(x.materia) ?? []), x]);
  return m;
};
const cur = (materia: string, grupoActual = 0): CursoMat => ({ materia, nombre: materia, creditos: 3, grupoActual });
const cfgDe = (vigilar: string[], o: Partial<Config> = {}): Config => ({
  simulacion: true, intervaloSeg: 90, intervaloCitaSeg: 10, maxCursos: 3, sede: SEDE, umbralCambio: 1.5, minResenas: 5, minResenasCurso: 3,
  aniosResenas: 5, pesoHorario: 1, planes: ['2103'], cursos: vigilar.map((materia) => ({ materia, alias: [] })), horario: {}, ...o,
});
// notas por "MATERIA#grupo": número (con 20 reseñas), [nota, reseñas] o null (sin dato).
const notas = (o: Record<string, number | null | [number, number]>) => (x: Grupo): Nota => {
  const v = o[`${x.materia}#${x.grupo}`];
  if (v == null) return { nota: null, resenas: 0 };
  return Array.isArray(v) ? { nota: v[0], resenas: v[1] } : { nota: v, resenas: 20 };
};
const sinMotivo = (a: Accion | null) => {
  if (!a) return null;
  const { motivo: _, ...resto } = a;
  return resto;
};

test('agrega el mejor grupo válido del curso de mayor prioridad', () => {
  const gr = mapa(g('MA1103', 1, { sesiones: [s('K', '07:30', '09:20')] }), g('MA1103', 4, { sesiones: [s('M', '13:00', '14:50')] }), g('FI1102', 1, { sesiones: [s('J', '07:30', '09:20')] }));
  const a = decidir([cur('MA1103'), cur('FI1102')], gr, cfgDe(['MA1103', 'FI1102']), notas({ 'MA1103#1': 6, 'MA1103#4': 8.2, 'FI1102#1': 9 }));
  assert.deepEqual(sinMotivo(a), { tipo: 'agregar', materia: 'MA1103', grupo: 4 });
  assert.match(a!.motivo, /MA1103 grupo 4/);
});

test('ignora otra sede', () =>
  assert.equal(decidir([cur('MA1103')], mapa(g('MA1103', 40, { sede: 'CAMPUS TECNOLOGICO LOCAL SAN JOSE' })), cfgDe(['MA1103']), notas({})), null));

test('ignora cupo 0', () => assert.equal(decidir([cur('MA1103')], mapa(g('MA1103', 3, { cupo: 0 })), cfgDe(['MA1103']), notas({})), null));

test('ignora un grupo que choca con otro curso ya matriculado', () => {
  const gr = mapa(g('FI1102', 1, { sesiones: [s('K', '07:30', '10:20')] }), g('MA1103', 1, { sesiones: [s('K', '08:00', '09:00')] }), g('MA1103', 2, { sesiones: [s('M', '08:00', '09:00')] }));
  const a = decidir([cur('FI1102', 1), cur('MA1103')], gr, cfgDe(['MA1103']), notas({ 'MA1103#1': 9, 'MA1103#2': 5 }));
  assert.deepEqual(sinMotivo(a), { tipo: 'agregar', materia: 'MA1103', grupo: 2 });
});

test('respeta los bloqueos de horario', () => {
  const gr = mapa(g('MA1103', 1, { sesiones: [s('K', '07:30', '09:20')] }), g('MA1103', 2, { sesiones: [s('M', '13:00', '14:50')] }));
  const a = decidir([cur('MA1103')], gr, cfgDe(['MA1103'], { horario: { K: { '07': 'bloq' } } }), notas({ 'MA1103#1': 9, 'MA1103#2': 5 }));
  assert.deepEqual(sinMotivo(a), { tipo: 'agregar', materia: 'MA1103', grupo: 2 });
});

test('respeta maxCursos (cuenta todos los matriculados)', () => {
  const gr = mapa(g('FI1102', 1), g('MA1103', 1));
  assert.equal(decidir([cur('FI1102', 1), cur('MA1103')], gr, cfgDe(['MA1103'], { maxCursos: 1 }), notas({})), null);
});

test('asegura el curso aunque el profe sea malo', () =>
  assert.deepEqual(sinMotivo(decidir([cur('MA1103')], mapa(g('MA1103', 1)), cfgDe(['MA1103']), notas({ 'MA1103#1': 3 }))), { tipo: 'agregar', materia: 'MA1103', grupo: 1 }));

test('un grupo sin profesor ni nota se puede agregar y no rompe', () =>
  assert.deepEqual(sinMotivo(decidir([cur('MA1103')], mapa(g('MA1103', 1, { profesores: [] })), cfgDe(['MA1103']), notas({}))), { tipo: 'agregar', materia: 'MA1103', grupo: 1 }));

test('con nota conocida va antes que sin nota', () =>
  assert.deepEqual(sinMotivo(decidir([cur('MA1103')], mapa(g('MA1103', 1), g('MA1103', 2)), cfgDe(['MA1103']), notas({ 'MA1103#2': 3 }))), { tipo: 'agregar', materia: 'MA1103', grupo: 2 }));

test('el horario preferido desempata', () => {
  const gr = mapa(g('MA1103', 1, { sesiones: [s('K', '07:30', '09:20')] }), g('MA1103', 2, { sesiones: [s('M', '13:00', '14:50')] }));
  const a = decidir([cur('MA1103')], gr, cfgDe(['MA1103'], { horario: { M: { '13': 'pref', '14': 'pref' } } }), notas({ 'MA1103#1': 7, 'MA1103#2': 7 }));
  assert.deepEqual(sinMotivo(a), { tipo: 'agregar', materia: 'MA1103', grupo: 2 });
});

test('no toma grupos excluidos por un intento fallido', () => {
  const a = decidir([cur('MA1103')], mapa(g('MA1103', 1), g('MA1103', 2)), cfgDe(['MA1103']), notas({ 'MA1103#1': 5, 'MA1103#2': 9 }), new Set(['MA1103#2']));
  assert.deepEqual(sinMotivo(a), { tipo: 'agregar', materia: 'MA1103', grupo: 1 });
});

test('no agrega cursos que no están vigilados', () =>
  assert.equal(decidir([cur('FI1102')], mapa(g('FI1102', 1)), cfgDe(['MA1103']), notas({})), null));

// --- cambiar ---
const cambio = (n1: number | [number, number], extra: Partial<Grupo> = {}, cfg: Partial<Config> = {}) =>
  decidir([cur('MA1103', 1)], mapa(g('MA1103', 1, { cupo: 0 }), g('MA1103', 2, { cupo: 3, ...extra })), cfgDe(['MA1103'], cfg), notas({ 'MA1103#1': 6, 'MA1103#2': n1 }));

test('cambia si mejora ≥ umbral y ambos tienen reseñas suficientes', () =>
  assert.deepEqual(sinMotivo(cambio(7.6)), { tipo: 'cambiar', materia: 'MA1103', de: 1, a: 2 }));

test('no cambia si la mejora es menor al umbral', () => assert.equal(cambio(7.4), null));
test('un umbral exacto sí cambia', () => assert.deepEqual(sinMotivo(cambio(7.5)), { tipo: 'cambiar', materia: 'MA1103', de: 1, a: 2 }));
test('no cambia con pocas reseñas en el grupo nuevo', () => assert.equal(cambio([9, 2]), null));
test('no cambia si el grupo nuevo no tiene nota', () =>
  assert.equal(decidir([cur('MA1103', 1)], mapa(g('MA1103', 1, { cupo: 0 }), g('MA1103', 2)), cfgDe(['MA1103']), notas({ 'MA1103#1': 6 })), null));
test('no cambia si el grupo actual no tiene nota', () =>
  assert.equal(decidir([cur('MA1103', 1)], mapa(g('MA1103', 1, { cupo: 0 }), g('MA1103', 2)), cfgDe(['MA1103']), notas({ 'MA1103#2': 9 })), null));
test('no cambia a un grupo sin cupo', () => assert.equal(cambio(9, { cupo: 0 }), null));

test('cambia al mejor de varios', () => {
  const gr = mapa(g('MA1103', 1, { cupo: 0 }), g('MA1103', 2), g('MA1103', 3));
  const a = decidir([cur('MA1103', 1)], gr, cfgDe(['MA1103']), notas({ 'MA1103#1': 6, 'MA1103#2': 7.6, 'MA1103#3': 8.9 }));
  assert.deepEqual(sinMotivo(a), { tipo: 'cambiar', materia: 'MA1103', de: 1, a: 3 });
});

test('el cambio no toma un grupo que choca con otro curso matriculado', () => {
  const gr = mapa(g('FI1102', 1, { sesiones: [s('K', '07:30', '10:20')] }), g('MA1103', 1, { cupo: 0, sesiones: [s('M', '08:00', '09:00')] }), g('MA1103', 2, { sesiones: [s('K', '08:00', '09:00')] }));
  assert.equal(decidir([cur('FI1102', 1), cur('MA1103', 1)], gr, cfgDe(['MA1103']), notas({ 'MA1103#1': 6, 'MA1103#2': 9 })), null);
});

// --- combinación entre cursos pendientes ---
test('agrega pensando en la combinación: no ocupa el horario de un curso de mayor prioridad', () => {
  // B (prioridad 1) solo tiene b1, sin cupo hoy, que choca con a1 (la mejor nota de A).
  const gr = mapa(g('B', 1, { cupo: 0, sesiones: [s('K', '07:30', '10:20')] }), g('A', 1, { sesiones: [s('K', '08:00', '09:00')] }), g('A', 2, { sesiones: [s('M', '08:00', '09:00')] }));
  const a = decidir([cur('A'), cur('B')], gr, cfgDe(['B', 'A']), notas({ 'A#1': 9, 'A#2': 7, 'B#1': 8 }));
  assert.deepEqual(sinMotivo(a), { tipo: 'agregar', materia: 'A', grupo: 2 });
});

test('no sacrifica el mejor grupo si el curso pendiente tiene una alternativa sin choque', () => {
  const gr = mapa(
    g('B', 1, { cupo: 0, sesiones: [s('K', '07:30', '10:20')] }), g('B', 2, { cupo: 0, sesiones: [s('J', '13:00', '15:00')] }),
    g('A', 1, { sesiones: [s('K', '08:00', '09:00')] }), g('A', 2, { sesiones: [s('M', '08:00', '09:00')] }),
  );
  const a = decidir([cur('A'), cur('B')], gr, cfgDe(['B', 'A']), notas({ 'A#1': 9, 'A#2': 7, 'B#1': 8, 'B#2': 8 }));
  assert.deepEqual(sinMotivo(a), { tipo: 'agregar', materia: 'A', grupo: 1 });
});

test('si solo cabe uno de dos cursos que chocan, manda la prioridad (y no toma el de menor prioridad)', () => {
  const gr = mapa(g('B', 1, { cupo: 0, sesiones: [s('K', '07:30', '10:20')] }), g('A', 1, { sesiones: [s('K', '08:00', '09:00')] }));
  assert.equal(decidir([cur('A'), cur('B')], gr, cfgDe(['B', 'A']), notas({})), null);
});

test('mejorCombinacion respeta las sesiones fijas y usa grupos sin cupo', () => {
  const gr = mapa(g('A', 1, { cupo: 0, sesiones: [s('K', '07:30', '09:00')] }), g('A', 2, { cupo: 0, sesiones: [s('M', '07:30', '09:00')] }));
  const c = mejorCombinacion(['A'], gr, [s('K', '08:00', '09:00')], cfgDe(['A']), notas({ 'A#1': 9, 'A#2': 4 }));
  assert.equal(c.get('A')!.grupo, 2);
});

test('mejorCombinacion maximiza cuántos cursos caben antes que la nota', () => {
  const gr = mapa(g('A', 1, { sesiones: [s('K', '07:30', '09:00')] }), g('B', 1, { sesiones: [s('K', '08:00', '10:00')] }), g('B', 2, { sesiones: [s('M', '08:00', '10:00')] }));
  const c = mejorCombinacion(['A', 'B'], gr, [], cfgDe(['A', 'B']), notas({ 'A#1': 5, 'B#1': 10, 'B#2': 2 }));
  assert.deepEqual([...c.entries()].map(([m, x]) => `${m}${x.grupo}`).sort(), ['A1', 'B2']);
});

test('mejorCombinacion no se cuelga con muchos cursos y grupos que no chocan (tope de cómputo)', () => {
  const gs: Grupo[] = [];
  const materias = Array.from({ length: 8 }, (_, i) => `C${i}`);
  materias.forEach((m, i) => {
    for (let k = 0; k < 12; k++) gs.push(g(m, k + 1, { sesiones: [s('L', `${String(7 + i).padStart(2, '0')}:00`, `${String(8 + i).padStart(2, '0')}:00`)] }));
  });
  const t0 = Date.now();
  const c = mejorCombinacion(materias, mapa(...gs), [], cfgDe(materias), notas({}));
  assert.ok(Date.now() - t0 < 5000, 'debe terminar rápido');
  assert.equal(c.size, 8, 'aun con el tope encuentra una combinación con todos los cursos');
});

test('un curso que choca no consume el cupo de cursos: la combinación incluye al siguiente', () => {
  const gr = mapa(g('A', 1, { sesiones: [s('K', '07:30', '09:20')] }), g('B', 1, { sesiones: [s('K', '08:00', '10:00')] }), g('E', 1, { sesiones: [s('J', '07:30', '09:20')] }));
  const c = mejorCombinacion(['A', 'B', 'E'], gr, [], cfgDe(['A', 'B', 'E']), notas({}), 2);
  assert.deepEqual([...c.keys()].sort(), ['A', 'E']);
});

test('mejorCombinacion respeta el máximo de cursos y prefiere los de mayor prioridad', () => {
  const gr = mapa(g('A', 1, { sesiones: [s('L', '07:00', '08:00')] }), g('B', 1, { sesiones: [s('K', '07:00', '08:00')] }), g('E', 1, { sesiones: [s('M', '07:00', '08:00')] }));
  assert.deepEqual([...mejorCombinacion(['A', 'B', 'E'], gr, [], cfgDe(['A', 'B', 'E']), notas({}), 2).keys()].sort(), ['A', 'B']);
});

test('mejorCombinacion es rápida también con horarios apretados (casi todo choca): 10 cursos × 20 grupos', () => {
  const franjas: [Dia, string, string][] = [['L', '07:00', '09:00'], ['K', '07:00', '09:00'], ['M', '09:00', '11:00'], ['J', '09:00', '11:00'], ['L', '11:00', '13:00'], ['K', '13:00', '15:00']];
  const materias = Array.from({ length: 10 }, (_, i) => `C${i}`);
  const gs: Grupo[] = [];
  materias.forEach((m, c) => {
    for (let k = 0; k < 20; k++) {
      const [d1, i1, f1] = franjas[(c * 5 + k * 7) % franjas.length]!;
      const [d2, i2, f2] = franjas[(c + k * 3) % franjas.length]!;
      gs.push(g(m, k + 1, { sesiones: [s(d1, i1, f1), s(d2, i2, f2)] }));
    }
  });
  const t0 = Date.now();
  const c = mejorCombinacion(materias, mapa(...gs), [], cfgDe(materias, { maxCursos: 10 }), notas({}), 10);
  assert.ok(Date.now() - t0 < 1500, `tardó ${Date.now() - t0} ms`);
  assert.ok(c.size >= 3, 'encuentra una combinación razonable');
});

test('mejorCombinacion calcula el puntaje de cada grupo una sola vez (notaDe puede ser caro)', () => {
  let llamadas = 0;
  const gs = ['A', 'B', 'C', 'D'].flatMap((m, i) => [1, 2, 3, 4, 5].map((k) => g(m, k, { sesiones: [s('L', `${7 + i}:00`.padStart(5, '0'), `${8 + i}:00`.padStart(5, '0'))] })));
  const contada = (x: Grupo): Nota => (llamadas++, { nota: x.grupo, resenas: 20 });
  mejorCombinacion(['A', 'B', 'C', 'D'], mapa(...gs), [], cfgDe(['A', 'B', 'C', 'D']), contada);
  assert.equal(llamadas, gs.length);
});

// --- ráfaga: el orden en que se matricula al abrirse la cita ---
test('aplicarAgregar deja el curso en ese grupo y le baja un cupo, sin tocar lo original', () => {
  const gr = mapa(g('A', 1, { cupo: 3 }), g('A', 2, { cupo: 5 }), g('B', 1, { cupo: 1 }));
  const cursos = [cur('A'), cur('B')];
  const r = aplicarAgregar(cursos, gr, { tipo: 'agregar', materia: 'A', grupo: 2, motivo: '' });
  assert.deepEqual(r.cursos.map((c) => [c.materia, c.grupoActual]), [['A', 2], ['B', 0]]);
  assert.deepEqual(r.grupos.get('A')!.map((x) => x.cupo), [3, 4]);
  assert.equal(r.grupos.get('B'), gr.get('B'));
  assert.equal(cursos[0]!.grupoActual, 0);
  assert.equal(gr.get('A')![1]!.cupo, 5);
});

test('planRafaga ordena los cursos por prioridad, sin choques y sin pasarse del máximo', () => {
  const gr = mapa(g('A', 1, { sesiones: [s('K', '07:30', '09:20')] }), g('B', 1, { sesiones: [s('K', '08:00', '10:00')] }), g('C', 1, { sesiones: [s('J', '07:30', '09:20')] }));
  const plan = planRafaga([cur('A'), cur('B'), cur('C')], gr, cfgDe(['A', 'B', 'C'], { maxCursos: 2 }), notas({}));
  assert.deepEqual(plan.map((a) => `${a.materia}${a.grupo}`), ['A1', 'C1']);
});

test('planRafaga elige en cada curso el mejor grupo con cupo', () => {
  const gr = mapa(g('A', 1, { cupo: 0 }), g('A', 2), g('A', 3), g('B', 1));
  const plan = planRafaga([cur('A'), cur('B')], gr, cfgDe(['A', 'B']), notas({ 'A#1': 10, 'A#2': 6, 'A#3': 8 }));
  assert.deepEqual(plan.map((a) => `${a.materia}${a.grupo}`), ['A3', 'B1']);
});

test('planRafaga no incluye cambios de grupo ni cursos ya matriculados', () => {
  const gr = mapa(g('A', 1, { cupo: 0 }), g('A', 2));
  assert.deepEqual(planRafaga([cur('A', 1)], gr, cfgDe(['A']), notas({ 'A#1': 5, 'A#2': 9 })), []);
});

test('planRafaga respeta los grupos excluidos', () => {
  const gr = mapa(g('A', 1), g('A', 2));
  assert.deepEqual(planRafaga([cur('A')], gr, cfgDe(['A']), notas({ 'A#1': 5, 'A#2': 9 }), new Set(['A#2'])).map((a) => a.grupo), [1]);
});

test('planRafaga sin nada que matricular da una lista vacía', () => assert.deepEqual(planRafaga([cur('A')], mapa(g('A', 1, { cupo: 0 })), cfgDe(['A']), notas({})), []));

// --- evaluar y nota del grupo ---
test('evaluar pone primero los válidos por total y explica los inválidos', () => {
  const gr = mapa(
    g('MA1103', 1, { cupo: 0 }), g('MA1103', 2, { sede: 'CAMPUS TECNOLOGICO LOCAL SAN JOSE' }),
    g('MA1103', 3), g('MA1103', 4), g('MA1103', 5, { sesiones: [s('K', '08:00', '09:00')] }),
    g('FI1102', 1, { sesiones: [s('K', '07:30', '10:20')] }),
  );
  const r = evaluar('MA1103', gr, [cur('MA1103'), cur('FI1102', 1)], cfgDe(['MA1103']), notas({ 'MA1103#3': 6, 'MA1103#4': 8 }));
  assert.deepEqual(r.map((x) => [x.grupo, x.valido, x.razon]), [[4, true, undefined], [3, true, undefined], [1, false, 'sin cupo'], [2, false, 'otra sede'], [5, false, 'choca con FI1102']]);
});

const np = (m: Record<string, Nota>) => (n: string): Nota => m[n] ?? { nota: null, resenas: 0 };
test('dos profesores => promedio de notas y mínimo de reseñas', () =>
  assert.deepEqual(notaDeGrupo(['A B', 'C D'], np({ 'A B': { nota: 8, resenas: 50 }, 'C D': { nota: 6, resenas: 10 } })), { nota: 7, resenas: 10 }));
test('el profesor sin dato se ignora en el promedio', () =>
  assert.deepEqual(notaDeGrupo(['A B', 'Z Z'], np({ 'A B': { nota: 8, resenas: 50 } })), { nota: 8, resenas: 50 }));
test('sin profesores => sin nota', () => assert.deepEqual(notaDeGrupo([], np({})), { nota: null, resenas: 0 }));
test('ningún profesor con dato => sin nota', () => assert.deepEqual(notaDeGrupo(['Z Z'], np({})), { nota: null, resenas: 0 }));
