import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { crearIndice, normalizar, parsearEscuela } from '../src/profes.ts';

const leer = (f: string) => readFile(new URL(`./fixtures/${f}`, import.meta.url), 'utf8');
const html = await leer('mp-escuela.html');
const html2 = await leer('mp-escuela-2.html');
const buscar = crearIndice([parsearEscuela(html), parsearEscuela(html2)]);

test('normaliza tildes, ñ, signos y espacios', () => assert.equal(normalizar(' Acuña  Prado, Luis '), 'ACUNA PRADO LUIS'));

test('parsea la escuela: nombre = nombre + apellidos', () => {
  const l = parsearEscuela(html);
  assert.equal(l.length, 9);
  assert.deepEqual(l.find((p) => p.ids[0] === '49177'), { ids: ['49177'], nombre: 'Luis Acuña Prado', resenas: 43, calidad: 8.3721 });
});

test('profe sin calificaciones => calidad null', () =>
  assert.equal(parsearEscuela(html).find((p) => p.resenas === 0)!.calidad, null));

test('una página sin dataSet falla claro (la página cambió)', () =>
  assert.throws(() => parsearEscuela('<html></html>'), /dataSet/));

test('calza aunque cambie el orden y las tildes', () => assert.equal(buscar('ACUÑA PRADO LUIS')?.nombre, 'Luis Acuña Prado'));

test('prefiere la entrada más específica y no la mezcla con "Luis Acuña"', () =>
  assert.deepEqual(buscar('ACUÑA PRADO LUIS')?.ids, ['49177']));

test('con un nombre corto calza la entrada corta', () => assert.deepEqual(buscar('ACUÑA LUIS')?.ids, ['13248']));

test('fusiona repetidos entre escuelas ponderando por reseñas', () => {
  const p = buscar('BINNS HERNANDEZ HENRY')!;
  assert.deepEqual([...p.ids].sort(), ['36735', '49123']);
  assert.equal(p.resenas, 17);
  assert.ok(Math.abs(p.calidad! - (14 * 7.1429 + 3 * 7) / 17) < 1e-9);
});

test('entre duplicados de distinta especificidad usa solo el nivel más específico', () => {
  const p = buscar('MASIS FLORES DAVID')!;
  assert.deepEqual([...p.ids].sort(), ['51153', '54099']); // no incluye las "David Masis" (13305, 49074)
  assert.equal(p.resenas, 46);
});

test('no calza si a la matrícula le falta un token', () => assert.equal(buscar('PRADO LUIS'), null));
test('no calza si falta el apellido', () => assert.equal(buscar('MORA DIEGO'), null));
test('un solo token no basta', () => assert.equal(buscar('MORA'), null));
test('nombre vacío => null', () => assert.equal(buscar('  '), null));
