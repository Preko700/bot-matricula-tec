import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cargarPlanes } from '../src/planes.ts';

test('carga planes 2103, 710 y 1320', async () => {
  const p = await cargarPlanes('planes');
  const by = (n: string) => p.find((x) => x.codigo === n)!;
  assert.deepEqual([by('2103').cursos.length, by('710').cursos.length, by('1320').cursos.length], [58, 61, 62]);
  assert.equal(by('2103').cursos.find((x) => x.codigo === 'CE5601')!.requisitos.length, 7);
  assert.deepEqual(by('2103').cursos.find((x) => x.codigo === 'CE1117')!.correquisitos, ['CE1114']);
  assert.deepEqual(by('710').cursos.find((x) => x.codigo === 'ID2107')!.correquisitos, ['ID2108', 'ID2302']);
  assert.deepEqual(by('1320').cursos.find((x) => x.codigo === 'EE0304')!.correquisitos, ['EE0303']);
  assert.equal(by('1320').cursos.reduce((a, c) => a + c.creditos, 0), 135);
});

test('cargarPlanes ignora archivos que no son .json y falla claro con JSON roto', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'planes-'));
  try {
    await writeFile(join(dir, 'LEEME.txt'), 'hola');
    assert.deepEqual(await cargarPlanes(dir), []);
    await writeFile(join(dir, '1.json'), '{roto');
    await assert.rejects(cargarPlanes(dir), /1\.json/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
