import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ErrorPreparar, crearPreparar } from '../src/preparar.ts';
import { CONFIG_POR_DEFECTO } from '../src/config.ts';
import { SesionTecDigital, aPlan } from '../src/tecdigital.ts';
import type { TecDigital } from '../src/tecdigital.ts';
import type { Config, Grupo } from '../src/decision.ts';

const SEDE = CONFIG_POR_DEFECTO.sede;
const guiaHtml = await readFile(new URL('./fixtures/guia-ma.html', import.meta.url), 'utf8');
const carreras = await readFile(new URL('./fixtures/td-carreras.html', import.meta.url), 'utf8');
const vacia = await readFile(new URL('./fixtures/guia-vacia.html', import.meta.url), 'utf8');
const cfg: Config = { ...structuredClone(CONFIG_POR_DEFECTO), cursos: [{ materia: 'MA1103', alias: [] }, { materia: 'MA0101', alias: [] }] };

function tdFalso(o: { listo?: boolean; falla?: Error } = {}): TecDigital & { pedidas: string[]; cerrado: boolean } {
  const f = {
    pedidas: [] as string[],
    cerrado: false,
    listo: async () => o.listo ?? true,
    pedir: async (ruta: string, form: Record<string, string> = {}) => {
      f.pedidas.push(ruta);
      if (o.falla) throw o.falla;
      if (ruta.endsWith('carga_periodos_tds_lib')) return '[{"key":"2027_S_1","data":"2027 - Semestre 1"}]';
      if (ruta.endsWith('carga_carreras_tds_lib')) return carreras;
      return form.carrera === 'MA' ? guiaHtml : vacia;
    },
    escuelas: async () => [{ valor: 'MI', nombre: 'Escuela De Ingenieria Electromecanica' }],
    planesDe: async () => [{ codigo: '1320', nombre: 'Bachillerato en ingenieria electromecanica' }],
    importarPlan: async (_e: string, codigo: string) => aPlan(codigo, 'bachillerato en ingenieria electromecanica', [{ id: 'EE0107', nombre: 'dibujo técnico', nivel: 'Semestre 1', creditos: 3, req: [], co: [] }]),
    cerrar: async () => { f.cerrado = true; },
  };
  return f;
}

async function montar(td: ReturnType<typeof tdFalso>) {
  const dir = await mkdtemp(join(tmpdir(), 'prep-'));
  const planesGuardados: string[] = [];
  const p = crearPreparar({
    abrirTD: async () => td, cfg: () => cfg, notaDe: (g: Grupo) => ({ nota: g.grupo === 4 ? 9 : 7, resenas: 20 }), nombreDe: (m) => `Curso ${m}`,
    rutaGuia: join(dir, 'guia.json'), dirPlanes: join(dir, 'planes'), recargarPlanes: async () => { planesGuardados.push('recargado'); }, esperaMs: 0,
  });
  return { p, dir, planesGuardados, limpiar: () => rm(dir, { recursive: true, force: true }) };
}
const terminar = async (p: ReturnType<typeof crearPreparar>) => {
  for (let i = 0; i < 100 && p.guiaEstado().fase === 'descargando'; i++) await new Promise((r) => setTimeout(r, 10));
};

test('sin abrir TEC Digital: estado vacío y las operaciones piden abrirlo', async () => {
  const m = await montar(tdFalso());
  try {
    assert.deepEqual(await m.p.estado(), { abierto: false, listo: false, guia: m.p.guiaEstado() });
    await assert.rejects(m.p.periodos(), ErrorPreparar);
    assert.throws(() => m.p.cargarGuia('2027_S_1'), ErrorPreparar);
    await assert.rejects(m.p.escuelas(), /Abre TEC Digital/);
  } finally {
    await m.limpiar();
  }
});

test('abrir deja la sesión disponible y no abre dos ventanas', async () => {
  let aperturas = 0;
  const td = tdFalso();
  const dir = await mkdtemp(join(tmpdir(), 'prep-'));
  const p = crearPreparar({ abrirTD: async () => (aperturas++, td), cfg: () => cfg, notaDe: () => ({ nota: null, resenas: 0 }), nombreDe: (m) => m, rutaGuia: join(dir, 'g.json'), dirPlanes: dir, recargarPlanes: async () => {}, esperaMs: 0 });
  try {
    await p.abrir();
    await p.abrir();
    assert.equal(aperturas, 1);
    assert.equal((await p.estado()).abierto, true);
    assert.deepEqual(await p.periodos(), [{ key: '2027_S_1', nombre: '2027 - Semestre 1' }]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('carga la guía con progreso, la guarda en disco y la recupera en otra ejecución', async () => {
  const m = await montar(tdFalso());
  try {
    await m.p.abrir();
    m.p.cargarGuia('2027_S_1');
    assert.equal(m.p.guiaEstado().fase, 'descargando');
    await terminar(m.p);
    const e = m.p.guiaEstado();
    assert.equal(e.fase, 'lista');
    assert.equal(e.periodo, '2027_S_1');
    assert.equal(e.hecho, 3);
    assert.equal(e.total, 3);
    assert.ok(e.grupos >= 6);

    // otra ejecución: sin abrir TEC Digital ya hay guía y horario ideal
    const dir2 = m.dir;
    const p2 = crearPreparar({ abrirTD: async () => tdFalso(), cfg: () => cfg, notaDe: () => ({ nota: 7, resenas: 20 }), nombreDe: (x) => x, rutaGuia: join(dir2, 'guia.json'), dirPlanes: dir2, recargarPlanes: async () => {}, esperaMs: 0 });
    assert.equal(p2.guiaEstado().fase, 'lista');
    assert.equal(p2.guiaEstado().grupos, e.grupos);
  } finally {
    await m.limpiar();
  }
});

test('una sesión vencida durante la descarga deja el error en el estado', async () => {
  const m = await montar(tdFalso({ falla: new SesionTecDigital('La sesión de TEC Digital venció') }));
  try {
    await m.p.abrir();
    m.p.cargarGuia('2027_S_1');
    await terminar(m.p);
    const e = m.p.guiaEstado();
    assert.equal(e.fase, 'error');
    assert.match(e.error!, /venci|sesión/i);
  } finally {
    await m.limpiar();
  }
});

test('no se puede iniciar una segunda descarga mientras hay una en curso', async () => {
  const m = await montar(tdFalso());
  try {
    await m.p.abrir();
    m.p.cargarGuia('2027_S_1');
    assert.throws(() => m.p.cargarGuia('2027_S_1'), /en curso/);
    await terminar(m.p);
  } finally {
    await m.limpiar();
  }
});

test('el horario ideal pide la guía primero y luego usa la config y las notas', async () => {
  const m = await montar(tdFalso());
  try {
    assert.throws(() => m.p.ideal(), /guía de horarios/);
    await m.p.abrir();
    m.p.cargarGuia('2027_S_1');
    await terminar(m.p);
    const r = m.p.ideal();
    assert.deepEqual(r.cursos.map((c) => c.materia), ['MA1103', 'MA0101']);
    assert.equal(r.cursos[0]!.nombre, 'Curso MA1103');
    assert.equal(r.ideal.find((g) => g.materia === 'MA1103')!.grupo, 4); // el de mejor nota (9)
  } finally {
    await m.limpiar();
  }
});

test('importar un plan lo guarda en la carpeta de planes y recarga la lista', async () => {
  const m = await montar(tdFalso());
  try {
    await m.p.abrir();
    assert.deepEqual(await m.p.escuelas(), [{ valor: 'MI', nombre: 'Escuela De Ingenieria Electromecanica' }]);
    assert.deepEqual(await m.p.planesDe('MI'), [{ codigo: '1320', nombre: 'Bachillerato en ingenieria electromecanica' }]);
    const plan = await m.p.importar('MI', '1320');
    assert.equal(plan.codigo, '1320');
    assert.equal(JSON.parse(await readFile(join(m.dir, 'planes', '1320.json'), 'utf8')).cursos[0].codigo, 'EE0107');
    assert.deepEqual(m.planesGuardados, ['recargado']);
  } finally {
    await m.limpiar();
  }
});

test('importar rechaza códigos de plan o escuela raros (no se usan para escribir archivos)', async () => {
  const m = await montar(tdFalso());
  try {
    await m.p.abrir();
    await assert.rejects(m.p.importar('MI', '../../x'), ErrorPreparar);
    await assert.rejects(m.p.importar('MI; drop', '1320'), ErrorPreparar);
  } finally {
    await m.limpiar();
  }
});

test('el periodo se valida antes de usarlo', async () => {
  const m = await montar(tdFalso());
  try {
    await m.p.abrir();
    assert.throws(() => m.p.cargarGuia('../../etc'), ErrorPreparar);
  } finally {
    await m.limpiar();
  }
});
