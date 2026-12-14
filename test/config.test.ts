import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONFIG_POR_DEFECTO, ErrorConfig, guardarConfig, leerConfig, SEDE, validarConfig } from '../src/config.ts';

const def = CONFIG_POR_DEFECTO;
const campoDe = (x: unknown): string | undefined => {
  try {
    validarConfig(x);
  } catch (e) {
    return e instanceof ErrorConfig ? e.campo : `otro:${(e as Error).message}`;
  }
};

test('la configuración por defecto es válida y arranca en simulación', () => {
  assert.deepEqual(validarConfig(def), def);
  assert.equal(def.simulacion, true);
  assert.equal(def.sede, SEDE);
});

test('rechaza intervalo < 60 s', () => assert.equal(campoDe({ ...def, intervaloSeg: 30 }), 'intervaloSeg'));
test('rechaza otra sede', () => assert.equal(campoDe({ ...def, sede: 'CAMPUS TECNOLOGICO LOCAL SAN JOSE' }), 'sede'));
test('rechaza maxCursos fuera de rango o no entero', () => {
  assert.equal(campoDe({ ...def, maxCursos: 0 }), 'maxCursos');
  assert.equal(campoDe({ ...def, maxCursos: 2.5 }), 'maxCursos');
  assert.equal(campoDe({ ...def, maxCursos: 11 }), 'maxCursos');
});
test('rechaza números negativos o textos', () => {
  assert.equal(campoDe({ ...def, umbralCambio: -1 }), 'umbralCambio');
  assert.equal(campoDe({ ...def, pesoHorario: '1' }), 'pesoHorario');
  assert.equal(campoDe({ ...def, minResenas: -3 }), 'minResenas');
});
test('rechaza simulacion que no es booleano', () => assert.equal(campoDe({ ...def, simulacion: 'no' }), 'simulacion'));
test('rechaza cursos duplicados o con código raro', () => {
  assert.equal(campoDe({ ...def, cursos: [{ materia: 'MA1103', alias: [] }, { materia: 'ma1103', alias: [] }] }), 'cursos');
  assert.equal(campoDe({ ...def, cursos: [{ materia: 'MA 11;03', alias: [] }] }), 'cursos');
});
test('normaliza el código del curso a mayúsculas y limpia alias', () =>
  assert.deepEqual(validarConfig({ ...def, cursos: [{ materia: ' ma1103 ', alias: [' bd i ', ''] }] }).cursos, [{ materia: 'MA1103', alias: ['bd i'] }]));
test('rechaza horario con día, hora o valor inválido', () => {
  assert.equal(campoDe({ ...def, horario: { X: { '07': 'bloq' } } }), 'horario');
  assert.equal(campoDe({ ...def, horario: { L: { '25': 'bloq' } } }), 'horario');
  assert.equal(campoDe({ ...def, horario: { L: { '07': 'quizás' } } }), 'horario');
});
test('acepta un horario válido', () => assert.deepEqual(validarConfig({ ...def, horario: { L: { '07': 'pref' }, V: { '17': 'bloq' } } }).horario, { L: { '07': 'pref' }, V: { '17': 'bloq' } }));
test('rechaza algo que no es objeto', () => assert.equal(campoDe(null), 'config'));

test('leerConfig crea el archivo con los valores por defecto', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cfg-'));
  try {
    const ruta = join(dir, 'sub', 'config.json');
    assert.deepEqual(await leerConfig(ruta), def);
    assert.deepEqual(JSON.parse(await readFile(ruta, 'utf8')), def);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('guardarConfig y leerConfig dan lo mismo; un archivo roto explica dónde está', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cfg-'));
  try {
    const ruta = join(dir, 'config.json');
    const cfg = validarConfig({ ...def, maxCursos: 4, simulacion: false });
    await guardarConfig(ruta, cfg);
    assert.deepEqual(await leerConfig(ruta), cfg);
    await writeFile(ruta, '{roto');
    await assert.rejects(leerConfig(ruta), /config\.json/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('intervaloCitaSeg: por defecto 10, mínimo 5, y una config vieja sin ese campo sigue siendo válida', () => {
  assert.equal(def.intervaloCitaSeg, 10);
  assert.equal(campoDe({ ...def, intervaloCitaSeg: 2 }), 'intervaloCitaSeg');
  const { intervaloCitaSeg: _, ...vieja } = def;
  assert.equal(validarConfig(vieja).intervaloCitaSeg, 10);
});
