import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crearBot } from '../src/bot.ts';
import type { Config, Grupo } from '../src/decision.ts';
import type { Post } from '../src/matricula.ts';
import type { Nota } from '../src/profes.ts';

const SEDE = 'CAMPUS TECNOLOGICO CENTRAL CARTAGO';
const resp = (d: unknown): string => JSON.stringify({ d: typeof d === 'string' ? d : JSON.stringify(d) });
const SIN_SESION = resp('Error Object reference not set to an instance of an object.');

type Itin = { Dia: string; Inicio: string; Fin: string };
type Raw = { IdGrupo: number; Sede: string; CupoDisponible: number; ListaProfesores: string[]; Itinerario: Itin[] };
const raw = (IdGrupo: number, CupoDisponible: number, Itinerario: Itin[] = [], Sede = SEDE): Raw => ({ IdGrupo, Sede, CupoDisponible, ListaProfesores: ['Prof Uno'], Itinerario });
const it = (Dia: string, Inicio: string, Fin: string): Itin => ({ Dia, Inicio, Fin });

// Imita los PageMethods del Sistema de Matrícula con estado mutable.
class Servidor {
  convocatorias: object[] = [{ ID_CONVOCATORIA: 1, ID_PERIODO: 1, DENTRO_FECHA: true, ESTADO: true, TIPOMATRICULA: 'Ordinaria' }];
  cita: unknown = 'True';
  bloqueado = false;
  expirada = false;
  materias: Record<string, string> = { MA1103: 'Cálculo y álgebra lineal' };
  grupos: Record<string, Raw[]> = { MA1103: [raw(1, 0), raw(2, 5)] };
  matriculado = new Map<string, number>();
  fallaHorarios = new Set<string>();
  llamadas: string[] = [];
  agregar = (materia: string, grupo: number): { Estado: boolean; ErrorString: string | null } => {
    this.matriculado.set(materia, grupo);
    return { Estado: true, ErrorString: null };
  };
  agregarCoreq = (materia: string, grupo: number): { Estado: boolean; ErrorString: string | null } => {
    this.matriculado.set(materia, grupo);
    return { Estado: true, ErrorString: null };
  };
  post: Post = async (metodo, body) => {
    const b = body as Record<string, string>;
    this.llamadas.push(['AgregarMatricula', 'AgregarMatricularCorequisito', 'ConsultaHorarios'].includes(metodo) ? `${metodo}:${b.idMateria}${b.idGrupo ? ':' + b.idGrupo : ''}` : metodo);
    if (this.expirada) return SIN_SESION;
    switch (metodo) {
      case 'ConsultaConvocatorias': return resp(this.convocatorias);
      case 'ObtieneCursos':
        return resp({
          Cursos: Object.entries(this.materias).map(([id, nombre]) => ({ ID_MATERIA: id, DESCRIPCION_MATERIA: nombre, CANT_CREDITOS: 3, ID_GRUPO: this.matriculado.get(id) ?? 0 })),
          EsBloqueado: this.bloqueado, EstadoCita: true,
        });
      case 'ConsultaCitaMatriculaEstudiante': return resp(this.cita);
      case 'ConsultaHorarios':
        if (this.fallaHorarios.has(b.idMateria!)) return SIN_SESION;
        return resp({ EstadoCita: true, EsBloqueado: false, Horario: this.grupos[b.idMateria!] ?? [] });
      case 'AgregarMatricula': return resp(this.agregar(b.idMateria!, Number(b.idGrupo)));
      case 'AgregarMatricularCorequisito': return resp(this.agregarCoreq(b.idMateria!, Number(b.idGrupo)));
      default: throw new Error(`método no simulado: ${metodo}`);
    }
  };
}

function montar(o: { simulacion?: boolean; vigilar?: string[]; notas?: Record<string, number>; maxCursos?: number; intervaloSeg?: number } = {}) {
  const srv = new Servidor();
  const avisos: [string, string][] = [];
  const reloj = { t: Date.parse('2026-12-14T08:00:00') };
  const alea = { v: 0 };
  const estado = { aperturas: 0, cierres: 0, despierto: 0, liberado: 0, falloLogin: false };
  const cfg: Config = {
    simulacion: o.simulacion ?? true, intervaloSeg: o.intervaloSeg ?? 90, maxCursos: o.maxCursos ?? 3, sede: SEDE, umbralCambio: 1.5,
    minResenas: 5, minResenasCurso: 3, aniosResenas: 5, pesoHorario: 1, planes: ['2103'],
    cursos: (o.vigilar ?? ['MA1103']).map((materia) => ({ materia, alias: [] })), horario: {},
  };
  const notas = o.notas ?? { 'MA1103#1': 6, 'MA1103#2': 8.5 };
  const notaDe = (g: Grupo): Nota => (`${g.materia}#${g.grupo}` in notas ? { nota: notas[`${g.materia}#${g.grupo}`]!, resenas: 20 } : { nota: null, resenas: 0 });
  const bot = crearBot({
    abrirSesion: async () => {
      estado.aperturas++;
      if (estado.falloLogin) throw new Error('credenciales rechazadas');
      srv.expirada = false;
      return { post: srv.post, cerrar: async () => { estado.cierres++; } };
    },
    cfg: () => cfg,
    notaDe,
    avisar: (titulo, texto) => { avisos.push([titulo, texto]); },
    mantenerDespierto: () => { estado.despierto++; return () => { estado.liberado++; }; },
    ahora: () => new Date(reloj.t),
    aleatorio: () => alea.v,
    pausaMs: 0,
  });
  return { srv, bot, avisos, reloj, alea, estado, cfg };
}
const cuenta = (srv: Servidor, prefijo: string) => srv.llamadas.filter((l) => l.startsWith(prefijo)).length;

test('en simulación no matricula y avisa "haría" una sola vez', async () => {
  const { srv, bot, avisos } = montar({ simulacion: true });
  assert.equal(await bot.ciclo(), 90_000);
  assert.equal(cuenta(srv, 'AgregarMatricula'), 0);
  assert.equal(avisos.length, 1);
  assert.match(avisos[0]![0], /Haría/);
  assert.equal(bot.estado().fase, 'vigilando');
  await bot.ciclo(); // misma decisión: no repite el aviso
  assert.equal(avisos.length, 1);
});

test('agrega, verifica con ObtieneCursos y programa el siguiente ciclo pronto', async () => {
  const { srv, bot, avisos } = montar({ simulacion: false });
  assert.equal(await bot.ciclo(), 3_000);
  assert.equal(srv.matriculado.get('MA1103'), 2);
  const i = srv.llamadas.indexOf('AgregarMatricula:MA1103:2');
  assert.ok(i >= 0 && srv.llamadas.slice(i + 1).includes('ObtieneCursos'), 'verifica después de agregar');
  assert.ok(avisos.some(([t]) => /Matriculado/.test(t)));
});

test('solo hace una acción por ciclo', async () => {
  const { srv, bot } = montar({ simulacion: false, vigilar: ['MA1103', 'FI1102'] });
  srv.materias.FI1102 = 'Física general II';
  srv.grupos.FI1102 = [raw(1, 5)];
  await bot.ciclo();
  assert.equal(cuenta(srv, 'AgregarMatricula'), 1);
});

test('solo consulta los horarios de cursos vigilados o ya matriculados', async () => {
  const { srv, bot } = montar();
  Object.assign(srv.materias, { FI1102: 'Física general II', QU1902: 'Química' });
  srv.matriculado.set('FI1102', 1);
  srv.grupos.FI1102 = [raw(1, 0)];
  await bot.ciclo();
  assert.deepEqual(srv.llamadas.filter((l) => l.startsWith('ConsultaHorarios')).sort(), ['ConsultaHorarios:FI1102', 'ConsultaHorarios:MA1103']);
});

test('sesión expirada: cierra, reabre y no actúa ese ciclo', async () => {
  const m = montar({ simulacion: true });
  await m.bot.ciclo();
  m.cfg.simulacion = false;
  m.reloj.t += 10 * 60_000; // la sesión ya no es nueva
  m.srv.expirada = true;
  assert.equal(await m.bot.ciclo(), 5_000);
  assert.equal(cuenta(m.srv, 'AgregarMatricula'), 0);
  assert.equal(m.estado.cierres, 1);
  assert.equal(m.estado.aperturas, 1);
  await m.bot.ciclo(); // reabre y actúa
  assert.equal(m.estado.aperturas, 2);
  assert.equal(m.srv.matriculado.get('MA1103'), 2);
});

test('error del servidor en un curso con sesión recién abierta: no reabre sesión en bucle', async () => {
  const m = montar();
  m.srv.fallaHorarios.add('MA1103');
  await m.bot.ciclo();
  await m.bot.ciclo();
  assert.equal(m.estado.aperturas, 1);
  assert.ok(m.bot.estado().eventos.some((e) => e.tipo === 'error' && /MA1103/.test(e.texto)));
});

test('fuera de periodo espera 10 minutos', async () => {
  const { srv, bot } = montar();
  srv.convocatorias = [];
  assert.equal(await bot.ciclo(), 600_000);
  assert.equal(bot.estado().fase, 'fuera de periodo');
});

test('sin cita espera 5 minutos', async () => {
  const { srv, bot } = montar();
  srv.cita = { ID_CITA: 0, FECHA: '2026-12-20T08:00:00', TIEMPO_USO: 30 };
  assert.equal(await bot.ciclo(), 300_000);
  assert.equal(bot.estado().fase, 'esperando cita');
  assert.deepEqual(bot.estado().cita, srv.cita);
});

test('con la cita cerca espera justo hasta la cita (mínimo 30 s)', async () => {
  const { srv, bot } = montar(); // el reloj de la prueba marca 08:00:00 hora local
  srv.cita = { ID_CITA: 5, FECHA: '2026-12-14T08:02:00' };
  assert.equal(await bot.ciclo(), 120_000);
  srv.cita = { ID_CITA: 5, FECHA: '2026-12-14T08:00:10' };
  assert.equal(await bot.ciclo(), 30_000);
});

test('usuario bloqueado: avisa y se detiene', async () => {
  const { srv, bot, avisos, estado } = montar({ simulacion: false });
  srv.bloqueado = true;
  bot.iniciar();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(bot.estado().activo, false);
  assert.ok(avisos.some(([t]) => /bloquead/i.test(t)));
  assert.equal(cuenta(srv, 'AgregarMatricula'), 0);
  assert.equal(estado.liberado, 1);
});

test('3 inicios de sesión fallidos seguidos => detenido', async () => {
  const m = montar();
  m.estado.falloLogin = true;
  assert.equal(await m.bot.ciclo(), 900_000);
  assert.equal(m.bot.estado().fase, 'pausado');
  await m.bot.ciclo();
  await m.bot.ciclo();
  assert.equal(m.bot.estado().fase, 'detenido');
  assert.equal(m.bot.estado().activo, false);
  assert.ok(m.avisos.some(([t]) => /detenido|alerta/i.test(t)));
});

test('el intervalo nunca baja de 60 s y la variación es de 0 a 20 %', async () => {
  const m = montar({ intervaloSeg: 10 });
  assert.equal(await m.bot.ciclo(), 60_000);
  m.alea.v = 1;
  assert.equal(await m.bot.ciclo(), 72_000);
  m.cfg.intervaloSeg = 90;
  assert.equal(await m.bot.ciclo(), 108_000);
});

test('iniciar mantiene el PC despierto y detener lo libera', async () => {
  const { bot, estado } = montar();
  bot.iniciar();
  assert.equal(estado.despierto, 1);
  assert.equal(bot.estado().activo, true);
  bot.detener();
  assert.equal(estado.liberado, 1);
  assert.equal(bot.estado().activo, false);
  bot.detener(); // idempotente
  assert.equal(estado.liberado, 1);
});

// --- cambio de grupo ---
function conCambio(simulacion = false) {
  const m = montar({ simulacion, notas: { 'MA1103#1': 6, 'MA1103#2': 8.5 } });
  m.srv.matriculado.set('MA1103', 1);
  m.srv.grupos.MA1103 = [raw(1, 0), raw(2, 3)];
  return m;
}

test('cambia de grupo con AgregarMatricula y verifica', async () => {
  const m = conCambio();
  await m.bot.ciclo();
  assert.equal(m.srv.matriculado.get('MA1103'), 2);
  assert.ok(m.avisos.some(([t]) => /Cambié|Cambio/.test(t)));
});

test('un cambio que deja el curso sin grupo: alerta, reintenta el grupo anterior y pasa a simulación', async () => {
  const m = conCambio();
  m.srv.agregar = (materia, grupo) => {
    if (grupo === 2) { m.srv.matriculado.delete(materia); return { Estado: false, ErrorString: 'ErrInesperado' }; }
    m.srv.matriculado.set(materia, grupo);
    return { Estado: true, ErrorString: null };
  };
  await m.bot.ciclo();
  assert.deepEqual(m.srv.llamadas.filter((l) => l.startsWith('AgregarMatricula:')), ['AgregarMatricula:MA1103:2', 'AgregarMatricula:MA1103:1']);
  assert.equal(m.srv.matriculado.get('MA1103'), 1);
  assert.ok(m.avisos.some(([t]) => /alerta/i.test(t)));
  assert.equal(m.bot.estado().simulacionForzada, true);
  await m.bot.ciclo(); // aunque la config diga simulacion=false, ya no actúa solo
  assert.equal(cuenta(m.srv, 'AgregarMatricula:'), 2);
});

test('un cambio que no se aplicó (sigue en el grupo viejo) excluye el grupo nuevo 10 minutos', async () => {
  const m = conCambio();
  m.srv.agregar = () => ({ Estado: false, ErrorString: 'ErrNoSePudo' });
  await m.bot.ciclo();
  await m.bot.ciclo();
  assert.equal(cuenta(m.srv, 'AgregarMatricula:'), 1);
  m.reloj.t += 11 * 60_000;
  await m.bot.ciclo();
  assert.equal(cuenta(m.srv, 'AgregarMatricula:'), 2);
  assert.equal(m.bot.estado().simulacionForzada, false);
});

// --- correquisitos ---
function conCorequisito() {
  const m = montar({ simulacion: false, vigilar: ['FI1102'], notas: {} });
  m.srv.materias = { FI1102: 'Física general II', FI1202: 'Laboratorio Física general II' };
  m.srv.grupos = {
    FI1102: [raw(1, 5, [it('K', '07:30', '09:20')])],
    FI1202: [raw(7, 5, [it('K', '08:00', '09:00')]), raw(8, 5, [it('M', '08:00', '09:00')])],
  };
  return m;
}

test('correquisito: agrega el laboratorio con un grupo que no choca', async () => {
  const m = conCorequisito();
  m.srv.agregar = (materia, grupo) => {
    if (materia === 'FI1102' && !m.srv.matriculado.has('FI1202')) return { Estado: false, ErrorString: 'ErrCoRequisito_FI1202' };
    m.srv.matriculado.set(materia, grupo);
    return { Estado: true, ErrorString: null };
  };
  m.srv.agregarCoreq = (materia, grupo) => {
    m.srv.matriculado.set(materia, grupo);
    m.srv.matriculado.set('FI1102', 1);
    return { Estado: true, ErrorString: null };
  };
  await m.bot.ciclo();
  assert.ok(m.srv.llamadas.includes('AgregarMatricularCorequisito:FI1202:8'), m.srv.llamadas.join(' | '));
  assert.equal(m.srv.matriculado.get('FI1102'), 1);
  assert.equal(m.srv.matriculado.get('FI1202'), 8);
});

test('dos correquisitos: avisa que se haga a mano y deja de vigilar ese curso', async () => {
  const m = conCorequisito();
  m.srv.agregar = () => ({ Estado: false, ErrorString: 'ErrCoRequisito2mas_FI1202_QU1902' });
  await m.bot.ciclo();
  assert.ok(m.avisos.some(([, x]) => /a mano|manual/i.test(x)));
  await m.bot.ciclo();
  assert.equal(cuenta(m.srv, 'AgregarMatricula:'), 1);
});
