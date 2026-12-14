import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CacheProfes, notaDeCurso, parsearResenas } from '../src/profes.ts';
import type { ProfeMP, Resena } from '../src/profes.ts';

const leer = (f: string) => readFile(new URL(`./fixtures/${f}`, import.meta.url), 'utf8');
const p1 = await leer('mp-profe-p1.html');
const p2 = await leer('mp-profe-p2.html');
const vacia = await leer('mp-profe-vacia.html');

const r = (curso: string, calidad: number, anio = 2026): Resena => ({ curso, calidad, facilidad: 5, anio });
const profe: ProfeMP = { ids: ['35318'], nombre: 'Diego Mora Rojas', resenas: 112, calidad: 8.8 };
const bd1 = { codigo: 'CE3101', nombre: 'Bases de datos I', alias: ['bd i'] };

test('parsea curso, calidad, facilidad y año', () =>
  assert.deepEqual(parsearResenas(p1)[0], { curso: 'BD I', calidad: 10, facilidad: 10, anio: 2026 }));

test('parsea las 5 reseñas de la página', () =>
  assert.deepEqual(parsearResenas(p1).map((x) => x.curso), ['BD I', 'Intro/Taller', 'Bd1', 'Elementos de Computación', 'POO']));

test('parsea reseñas antiguas con su año', () => assert.deepEqual(parsearResenas(p2).map((x) => x.anio), [2014, 2014]));
test('página vacía => []', () => assert.deepEqual(parsearResenas(vacia), []));

test('notaDeCurso usa la nota del curso con ≥ minCurso reseñas (nombre, alias y mayúsculas)', () =>
  assert.deepEqual(notaDeCurso(profe, [r('BD I', 10), r('bd i', 8), r('Bases de Datos I', 6), r('POO', 1)], bd1, 3), { nota: 8, resenas: 3 }));

test('si no alcanza usa la nota general', () =>
  assert.deepEqual(notaDeCurso(profe, [r('BD I', 10), r('bd i', 8), r('POO', 1)], bd1, 3), { nota: 8.8, resenas: 112 }));

test('solo cuentan las reseñas desde el año indicado', () => {
  const viejas = [r('BD I', 2, 2014), r('bd i', 2, 2014), r('Bases de Datos I', 2, 2014), r('BD I', 10, 2026)];
  assert.deepEqual(notaDeCurso(profe, viejas, bd1, 3, 2021), { nota: 8.8, resenas: 112 });
  assert.deepEqual(notaDeCurso(profe, viejas, bd1, 3, 0), { nota: 4, resenas: 4 });
});

test('sin reseñas descargadas (null) usa la general', () => assert.deepEqual(notaDeCurso(profe, null, bd1, 3), { nota: 8.8, resenas: 112 }));

test('profe sin calidad => nota null', () =>
  assert.deepEqual(notaDeCurso({ ids: ['1'], nombre: 'X Y', resenas: 0, calidad: null }, null, bd1, 3), { nota: null, resenas: 0 }));

async function conCache(fn: (c: { ruta: string; llamadas: string[]; ahora: { v: number } }) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'cache-'));
  try {
    await fn({ ruta: join(dir, 'profes.json'), llamadas: [], ahora: { v: 1_000_000 } });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('la caché pagina hasta una página vacía, persiste y respeta el TTL', () =>
  conCache(async ({ ruta, llamadas, ahora }) => {
    const fetchTexto = async (url: string) => {
      llamadas.push(url);
      const pag = Number(new URL(url).searchParams.get('pag'));
      return pag === 1 ? p1 : pag === 2 ? p2 : vacia;
    };
    const mk = () => new CacheProfes(ruta, fetchTexto, { esperaMs: 0, ahora: () => ahora.v });
    const c = mk();
    assert.equal(c.obtener(profe), null);
    c.encolar(profe);
    await c.inactivo();
    assert.equal(llamadas.length, 3);
    assert.match(llamadas[0]!, /profesores\/x_35318\?pag=1$/);
    assert.equal(c.obtener(profe)!.length, 7);

    c.encolar(profe);
    await c.inactivo();
    assert.equal(llamadas.length, 3); // dentro del TTL no vuelve a descargar

    const c2 = mk(); // lee lo guardado en disco
    assert.equal(c2.obtener(profe)!.length, 7);
    ahora.v += 15 * 24 * 3600 * 1000;
    assert.equal(c2.obtener(profe), null); // vencida
    c2.encolar(profe);
    await c2.inactivo();
    assert.equal(llamadas.length, 6);
  }));

test('un perfil fusionado junta las reseñas de todos sus ids y espera a tenerlos todos', () =>
  conCache(async ({ ruta, llamadas, ahora }) => {
    const fetchTexto = async (url: string) => {
      llamadas.push(url);
      return new URL(url).searchParams.get('pag') === '1' ? p1 : vacia;
    };
    const c = new CacheProfes(ruta, fetchTexto, { esperaMs: 0, ahora: () => ahora.v });
    const fusionado: ProfeMP = { ids: ['1', '2'], nombre: 'Fusionado', resenas: 10, calidad: 7 };
    c.encolar(fusionado);
    assert.equal(c.obtener(fusionado), null);
    await c.inactivo();
    assert.equal(c.obtener(fusionado)!.length, 10);
  }));

test('un error de red no tumba la cola ni guarda datos a medias', () =>
  conCache(async ({ ruta, ahora }) => {
    const fetchTexto = async (url: string) => {
      if (url.includes('x_1?')) throw new Error('red caída');
      return new URL(url).searchParams.get('pag') === '1' ? p1 : vacia;
    };
    const c = new CacheProfes(ruta, fetchTexto, { esperaMs: 0, ahora: () => ahora.v });
    const malo: ProfeMP = { ids: ['1'], nombre: 'A B', resenas: 1, calidad: 5 };
    const bueno: ProfeMP = { ids: ['2'], nombre: 'C D', resenas: 1, calidad: 5 };
    c.encolar(malo);
    c.encolar(bueno);
    await c.inactivo();
    assert.equal(c.obtener(malo), null);
    assert.equal(c.obtener(bueno)!.length, 5);
  }));
