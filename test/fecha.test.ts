import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fechaTEC } from '../src/fecha.ts';

const local = (y: number, mes: number, d: number, h: number, m = 0, s = 0) => new Date(y, mes - 1, d, h, m, s).getTime();

test('el sistema manda horas de 12 horas sin a. m./p. m.: en horario de matrícula 1–6 son de la tarde', () => {
  assert.equal(fechaTEC('12/14/2026 01:30:00'), local(2026, 12, 14, 13, 30));
  assert.equal(fechaTEC('12/14/2026 04:00:00'), local(2026, 12, 14, 16, 0));
  assert.equal(fechaTEC('12/14/2026 06:59:59'), local(2026, 12, 14, 18, 59, 59));
});

test('7 a 11 son de la mañana y 12 es mediodía', () => {
  assert.equal(fechaTEC('12/14/2026 08:00:00'), local(2026, 12, 14, 8, 0));
  assert.equal(fechaTEC('12/14/2026 11:45:00'), local(2026, 12, 14, 11, 45));
  assert.equal(fechaTEC('12/14/2026 12:15:00'), local(2026, 12, 14, 12, 15));
});

test('si trae a. m./p. m. se respeta', () => {
  assert.equal(fechaTEC('12/14/2026 01:30:00 PM'), local(2026, 12, 14, 13, 30));
  assert.equal(fechaTEC('12/14/2026 01:30:00 AM'), local(2026, 12, 14, 1, 30));
  assert.equal(fechaTEC('12/14/2026 12:05:00 AM'), local(2026, 12, 14, 0, 5));
  assert.equal(fechaTEC('12/14/2026 12:05:00 p. m.'), local(2026, 12, 14, 12, 5));
});

test('un formato ISO (24 h) se deja como viene', () => {
  assert.equal(fechaTEC('2026-12-14T08:02:00'), local(2026, 12, 14, 8, 2));
  assert.equal(fechaTEC('2026-12-14T13:30:00'), local(2026, 12, 14, 13, 30));
});

test('lo que no es una fecha da NaN', () => {
  assert.ok(Number.isNaN(fechaTEC('')));
  assert.ok(Number.isNaN(fechaTEC(undefined)));
  assert.ok(Number.isNaN(fechaTEC('mañana')));
});
