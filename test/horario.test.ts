import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chocan, violaBloqueo, fraccionPreferida } from '../src/horario.ts';
import type { Dia, Sesion } from '../src/horario.ts';

const s = (dia: Dia, inicio: string, fin: string): Sesion => ({ dia, inicio, fin });

test('contiguas no chocan', () => assert.equal(chocan([s('K', '07:30', '10:20')], [s('K', '10:20', '12:00')]), false));
test('solape choca', () => assert.equal(chocan([s('K', '07:30', '10:20')], [s('K', '10:00', '11:00')]), true));
test('otro día no choca', () => assert.equal(chocan([s('K', '07:30', '10:20')], [s('M', '07:30', '10:20')]), false));
test('choca si cualquier par de sesiones se solapa', () =>
  assert.equal(chocan([s('K', '07:30', '09:00'), s('J', '13:00', '15:00')], [s('J', '14:00', '16:00')]), true));
test('listas vacías no chocan', () => assert.equal(chocan([], [s('K', '07:30', '10:20')]), false));

test('bloqueo por hora tocada', () => assert.equal(violaBloqueo([s('V', '16:30', '17:10')], { V: { '17': 'bloq' } }), true));
test('fin exacto en hora bloqueada no viola', () => assert.equal(violaBloqueo([s('V', '16:00', '17:00')], { V: { '17': 'bloq' } }), false));
test('bloqueo de otro día no viola', () => assert.equal(violaBloqueo([s('M', '17:00', '18:00')], { V: { '17': 'bloq' } }), false));
test('una hora "pref" no bloquea', () => assert.equal(violaBloqueo([s('L', '08:00', '09:00')], { L: { '08': 'pref' } }), false));

test('fracción preferida', () => assert.equal(fraccionPreferida([s('L', '08:00', '10:00')], { L: { '08': 'pref' } }), 0.5));
test('fracción preferida suma varias sesiones', () =>
  assert.equal(fraccionPreferida([s('L', '08:00', '09:00'), s('M', '08:00', '09:00')], { L: { '08': 'pref' } }), 0.5));
test('sin preferencias la fracción es 0', () => assert.equal(fraccionPreferida([s('L', '08:00', '10:00')], {}), 0));
test('sin sesiones la fracción es 0', () => assert.equal(fraccionPreferida([], { L: { '08': 'pref' } }), 0));
