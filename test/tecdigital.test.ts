import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { descargarGuia, listarCarreras, listarPeriodos, parsearGuia, SesionTecDigital } from '../src/tecdigital.ts';

const leer = (f: string) => readFile(new URL(`./fixtures/${f}`, import.meta.url), 'utf8');
const SEDE = 'CAMPUS TECNOLOGICO CENTRAL CARTAGO';
const guia = await leer('guia-ma.html');
const vacia = await leer('guia-vacia.html');
const carreras = await leer('td-carreras.html');
const grupo = (m: string, n: number) => parsearGuia(guia, SEDE).find((g) => g.materia === m && g.grupo === n)!;

test('parsea un grupo: sesiones con horas sin cero, profesor y capacidad', () => {
  assert.deepEqual(grupo('MA1103', 4), {
    materia: 'MA1103', grupo: 4, sede: SEDE, cupo: 40, profesores: ['Oviedo Ugalde Norberto'],
    sesiones: [{ dia: 'K', inicio: '13:00', fin: '14:50' }, { dia: 'J', inicio: '13:00', fin: '14:50' }],
  });
});

test('agrupa las filas por grupo y no duplica sesiones', () => {
  const g = parsearGuia(guia, SEDE).filter((x) => x.materia === 'MA1103');
  assert.deepEqual(g.map((x) => x.grupo), [1, 2, 3, 4]);
  assert.equal(grupo('MA1103', 1).sesiones.length, 2);
  assert.deepEqual(grupo('MA0101', 1).sesiones.map((s) => `${s.dia} ${s.inicio}-${s.fin}`), ['K 07:30-09:20', 'J 07:30-10:20']);
});

test('entiende "Miércoles" con tilde y junta a los dos profesores de un grupo', () => {
  const g = grupo('MA2105', 1);
  assert.deepEqual(g.profesores, ['Profe Primero Ana', 'Profe Segundo Beto']);
  assert.deepEqual(g.sesiones, [{ dia: 'L', inicio: '13:30', fin: '15:20' }, { dia: 'M', inicio: '13:30', fin: '16:20' }]);
});

test('un grupo con un día desconocido se descarta (no se podrían verificar choques)', () =>
  assert.equal(parsearGuia(guia, SEDE).some((g) => g.materia === 'MA9999'), false));

test('un grupo sin horario se conserva, sin sesiones', () => assert.deepEqual(grupo('MA3000', 1).sesiones, []));

test('la tabla vacía da []', () => assert.deepEqual(parsearGuia(vacia, SEDE), []));

test('si llega otra cosa que la tabla (sesión vencida) lanza SesionTecDigital', () => {
  assert.throws(() => parsearGuia('<html><form action="/register/">Iniciar sesión</form></html>', SEDE), SesionTecDigital);
});

test('lista carreras y periodos', () => {
  assert.deepEqual(listarCarreras(carreras), [
    { valor: 'MA', nombre: 'Escuela De Matematica' },
    { valor: 'CES', nombre: 'Escuela De Ingenieria En Computadores' },
    { valor: 'AI', nombre: 'Auditoria Interna' },
  ]);
  assert.deepEqual(listarPeriodos('[{"key":"2027_S_1","data":"2027 - Semestre 1"},{"key":"2026_V_1","data":"2026 - Verano 1"}]'), [
    { key: '2027_S_1', nombre: '2027 - Semestre 1' },
    { key: '2026_V_1', nombre: '2026 - Verano 1' },
  ]);
  assert.throws(() => listarPeriodos('<html>login</html>'), SesionTecDigital);
});

test('descargarGuia recorre todas las carreras con los parámetros correctos, sin duplicar grupos', async () => {
  const pedidas: { ruta: string; form: Record<string, string> }[] = [];
  const pedir = async (ruta: string, form: Record<string, string> = {}) => {
    pedidas.push({ ruta, form });
    if (ruta.endsWith('carga_carreras_tds_lib')) return carreras;
    return form.carrera === 'AI' ? vacia : guia; // MA y CES devuelven la misma tabla: los duplicados se descartan
  };
  const avance: [number, number][] = [];
  const g = await descargarGuia(pedir, '2027_S_1', { sedeCodigo: 'CA', sede: SEDE, esperaMs: 0, progreso: (h, t) => avance.push([h, t]) });
  assert.equal(pedidas[0]!.ruta, 'ajax/combos/carga_carreras_tds_lib');
  assert.deepEqual(pedidas[0]!.form, { id_sede: 'CA' });
  assert.deepEqual(pedidas.slice(1).map((p) => p.form), [
    { sede: 'CA', carrera: 'MA', periodo: '2027_S_1' },
    { sede: 'CA', carrera: 'CES', periodo: '2027_S_1' },
    { sede: 'CA', carrera: 'AI', periodo: '2027_S_1' },
  ]);
  assert.equal(pedidas[1]!.ruta, 'ajax/tabla_guia_horario');
  assert.equal(g.length, parsearGuia(guia, SEDE).length);
  assert.deepEqual(avance.at(-1), [3, 3]);
});

test('si una carrera falla se sigue con las demás y se informa cuántas fallaron', async () => {
  const pedir = async (ruta: string, form: Record<string, string> = {}) => {
    if (ruta.endsWith('carga_carreras_tds_lib')) return carreras;
    if (form.carrera === 'CES') throw new Error('HTTP 500');
    return guia;
  };
  const fallidas: string[] = [];
  const g = await descargarGuia(pedir, '2027_S_1', { sedeCodigo: 'CA', sede: SEDE, esperaMs: 0, alFallar: (c) => fallidas.push(c) });
  assert.ok(g.length > 0);
  assert.deepEqual(fallidas, ['CES']);
});

test('una sesión vencida a mitad de la descarga aborta (no sigue pidiendo)', async () => {
  let n = 0;
  const pedir = async (ruta: string) => {
    if (ruta.endsWith('carga_carreras_tds_lib')) return carreras;
    n++;
    return '<html>/register/</html>';
  };
  await assert.rejects(descargarGuia(pedir, '2027_S_1', { sedeCodigo: 'CA', sede: SEDE, esperaMs: 0 }), SesionTecDigital);
  assert.equal(n, 1);
});

test('aPlan convierte lo leído del expediente: semestre numérico, mayúscula inicial y romanos', async () => {
  const { aPlan } = await import('../src/tecdigital.ts');
  const p = aPlan('1320', 'bachillerato en ingenieria electromecanica', [
    { id: 'EE0303', nombre: 'análisis de circuitos i', nivel: 'Semestre 3', creditos: 3, req: ['FI1102'], co: [] },
    { id: 'EE0304', nombre: 'laboratorio de circuitos i', nivel: 'Semestre 3', creditos: 1, req: [], co: ['EE0303'] },
    { id: 'CI0205', nombre: 'prueba avanzada inglés', nivel: 'Semestre 0', creditos: 0, req: [], co: [] },
  ]);
  assert.equal(p.nombre, 'Bachillerato en ingenieria electromecanica');
  assert.deepEqual(p.cursos[0], { codigo: 'EE0303', nombre: 'Análisis de circuitos I', semestre: 3, creditos: 3, requisitos: ['FI1102'], correquisitos: [] });
  assert.deepEqual([p.cursos[1]!.correquisitos, p.cursos[2]!.semestre], [['EE0303'], 0]);
});
