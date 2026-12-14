import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cargarListas } from '../src/profes.ts';

const escuela = await readFile(new URL('./fixtures/mp-escuela.html', import.meta.url), 'utf8');
const URLS = ['https://x/1', 'https://x/2', 'https://x/3', 'https://x/4'];

async function conCarpeta(fn: (ruta: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'listas-'));
  try {
    await fn(join(dir, 'mp-escuelas.json'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('descarga las escuelas una vez y reutiliza la caché dentro del TTL', () =>
  conCarpeta(async (ruta) => {
    const pedidas: string[] = [];
    const fetchTexto = async (u: string) => (pedidas.push(u), escuela);
    let t = 1_000;
    const o = { urls: URLS, esperaMs: 0, ahora: () => t };
    const a = await cargarListas(ruta, fetchTexto, o);
    assert.equal(a.length, 4);
    assert.equal(a[0]!.length, 9);
    assert.deepEqual(pedidas, URLS);
    await cargarListas(ruta, fetchTexto, o);
    assert.equal(pedidas.length, 4, 'dentro del TTL no vuelve a descargar');
    t += 8 * 24 * 3600 * 1000;
    await cargarListas(ruta, fetchTexto, o);
    assert.equal(pedidas.length, 8, 'vencida: descarga otra vez');
  }));

test('sin red usa la caché vencida; sin red y sin caché falla', () =>
  conCarpeta(async (ruta) => {
    let t = 1_000;
    const o = { urls: URLS, esperaMs: 0, ahora: () => t };
    const caida = async () => {
      throw new Error('sin red');
    };
    await assert.rejects(cargarListas(ruta, caida, o), /sin red/);
    await cargarListas(ruta, async () => escuela, o);
    t += 30 * 24 * 3600 * 1000;
    assert.equal((await cargarListas(ruta, caida, o)).length, 4);
  }));

test('una escuela que cambió de formato no deja una caché a medias', () =>
  conCarpeta(async (ruta) => {
    const o = { urls: URLS, esperaMs: 0 };
    await assert.rejects(cargarListas(ruta, async (u) => (u.endsWith('/3') ? '<html></html>' : escuela), o), /dataSet/);
    await assert.rejects(readFile(ruta, 'utf8'), /ENOENT/);
  }));
