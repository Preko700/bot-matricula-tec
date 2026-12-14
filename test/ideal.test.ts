import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcularIdeal } from '../src/ideal.ts';
import type { Config, Grupo } from '../src/decision.ts';
import type { Dia, Sesion } from '../src/horario.ts';
import type { Nota } from '../src/profes.ts';

const SEDE = 'CAMPUS TECNOLOGICO CENTRAL CARTAGO';
const s = (dia: Dia, inicio: string, fin: string): Sesion => ({ dia, inicio, fin });
const g = (materia: string, grupo: number, sesiones: Sesion[], o: Partial<Grupo> = {}): Grupo => ({ materia, grupo, sede: SEDE, cupo: 40, profesores: ['Prof Uno'], sesiones, ...o });
const cfgDe = (vigilar: string[], o: Partial<Config> = {}): Config => ({
  simulacion: true, intervaloSeg: 90, intervaloCitaSeg: 10, maxCursos: 3, sede: SEDE, umbralCambio: 1.5, minResenas: 5, minResenasCurso: 3, aniosResenas: 5,
  pesoHorario: 1, planes: ['2103'], cursos: vigilar.map((materia) => ({ materia, alias: [] })), horario: {}, ...o,
});
const notas = (o: Record<string, number>) => (x: Grupo): Nota => (`${x.materia}#${x.grupo}` in o ? { nota: o[`${x.materia}#${x.grupo}`]!, resenas: 30 } : { nota: null, resenas: 0 });
const nombre = (m: string) => `Curso ${m}`;
const idDe = (r: ReturnType<typeof calcularIdeal>) => r.ideal.map((x) => `${x.materia}${x.grupo}`).sort();
const estadoDe = (r: ReturnType<typeof calcularIdeal>, m: string) => r.cursos.find((c) => c.materia === m)!.estado;

test('arma la mejor combinación sin choques', () => {
  const guia = [
    g('A', 1, [s('K', '07:30', '09:20')]), g('A', 2, [s('M', '13:00', '14:50')]),
    g('B', 1, [s('K', '08:00', '10:00')]), g('B', 2, [s('J', '13:00', '15:00')]),
  ];
  const r = calcularIdeal(guia, cfgDe(['A', 'B']), nombre, notas({ 'A#1': 9, 'A#2': 6, 'B#1': 9, 'B#2': 7 }));
  assert.deepEqual(idDe(r), ['A1', 'B2']); // A1 (9) choca con B1 (9): gana la suma A1+B2 = 16 sobre A2+B1 = 15
  assert.equal(estadoDe(r, 'A'), 'en el horario ideal');
  assert.ok(r.cursos.find((c) => c.materia === 'A')!.grupos.find((x) => x.grupo === 1)!.enIdeal);
});

test('respeta los bloqueos de horario', () => {
  const guia = [g('A', 1, [s('V', '07:30', '09:20')]), g('A', 2, [s('M', '13:00', '14:50')])];
  const r = calcularIdeal(guia, cfgDe(['A'], { horario: { V: { '07': 'bloq' } } }), nombre, notas({ 'A#1': 10, 'A#2': 5 }));
  assert.deepEqual(idDe(r), ['A2']);
  assert.equal(r.cursos[0]!.grupos.find((x) => x.grupo === 1)!.razon, 'horario bloqueado');
});

test('solo cuenta los grupos de la sede permitida', () => {
  const guia = [g('A', 1, [s('K', '07:30', '09:20')], { sede: 'CAMPUS TECNOLOGICO LOCAL SAN JOSE' })];
  const r = calcularIdeal(guia, cfgDe(['A']), nombre, notas({}));
  assert.deepEqual(r.ideal, []);
  assert.equal(estadoDe(r, 'A'), 'sin grupos en la sede');
});

test('explica por qué un curso queda fuera', () => {
  const guia = [
    g('A', 1, [s('K', '07:30', '09:20')]),
    g('B', 1, [s('K', '08:00', '10:00')]), // choca con A (mayor prioridad)
    g('C', 1, [s('V', '07:30', '09:20')]), // bloqueado
    g('E', 1, [s('J', '07:30', '09:20')]),
  ];
  const r = calcularIdeal(guia, cfgDe(['A', 'B', 'C', 'D', 'E'], { maxCursos: 2, horario: { V: { '07': 'bloq' } } }), nombre, notas({}));
  assert.deepEqual(idDe(r), ['A1', 'E1'].sort());
  assert.equal(estadoDe(r, 'B'), 'fuera del máximo de cursos');
  assert.equal(estadoDe(r, 'C'), 'todos sus grupos caen en horas bloqueadas');
  assert.equal(estadoDe(r, 'D'), 'sin grupos en la sede');
  assert.equal(estadoDe(r, 'E'), 'en el horario ideal');
});

test('si dos cursos chocan y caben ambos por el máximo, queda el de mayor prioridad', () => {
  const guia = [g('A', 1, [s('K', '07:30', '09:20')]), g('B', 1, [s('K', '08:00', '10:00')])];
  const r = calcularIdeal(guia, cfgDe(['A', 'B']), nombre, notas({ 'A#1': 5, 'B#1': 10 }));
  assert.deepEqual(idDe(r), ['A1']);
  assert.equal(estadoDe(r, 'B'), 'choca con cursos de mayor prioridad');
});

test('ordena los grupos de cada curso por puntaje y trae el nombre y las notas', () => {
  const guia = [g('A', 1, [s('K', '07:30', '09:20')]), g('A', 2, [s('M', '07:30', '09:20')]), g('A', 3, [s('J', '07:30', '09:20')])];
  const r = calcularIdeal(guia, cfgDe(['A']), nombre, notas({ 'A#1': 5, 'A#3': 8 }));
  assert.deepEqual(r.cursos[0]!.grupos.map((x) => x.grupo), [3, 1, 2]); // con nota por puntaje; sin nota al final
  assert.equal(r.cursos[0]!.nombre, 'Curso A');
  assert.equal(r.cursos[0]!.grupos[0]!.nota.nota, 8);
});

test('sin cursos vigilados no hay horario', () => assert.deepEqual(calcularIdeal([g('A', 1, [])], cfgDe([]), nombre, notas({})), { cursos: [], ideal: [] }));
