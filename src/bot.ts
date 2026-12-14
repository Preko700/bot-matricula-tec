import { aplicarAgregar, decidir, evaluar, planRafaga } from './decision.ts';
import type { Accion, Config, CursoMat, Evaluado, Grupo } from './decision.ts';
import { crearCliente, SesionExpirada } from './matricula.ts';
import type { ClienteMatricula, Post } from './matricula.ts';
import { fechaTEC } from './fecha.ts';
import type { Nota } from './profes.ts';

export type Fase = 'detenido' | 'fuera de periodo' | 'esperando cita' | 'vigilando' | 'pausado';
export type Evento = { t: string; tipo: string; texto: string };
export type Estado = {
  activo: boolean;
  fase: Fase;
  simulacionForzada: boolean;
  cita?: object;
  citaHora?: string; // inicio de la cita (ISO), ya interpretado
  citaMinutos?: number; // cuánto dura la cita
  cursos: CursoMat[];
  grupos: Record<string, Evaluado[]>;
  eventos: Evento[];
  ultimoCiclo?: string;
};
type Deps = {
  abrirSesion: () => Promise<{ post: Post; cerrar(): Promise<void> }>;
  cfg: () => Config;
  notaDe: (g: Grupo) => Nota;
  avisar: (titulo: string, texto: string) => void;
  mantenerDespierto: () => () => void;
  ahora?: () => Date;
  aleatorio?: () => number;
  pausaMs?: number; // entre consultas de horarios (1 s por defecto)
};
type Sesion = { cli: ClienteMatricula; cerrar(): Promise<void>; desde: number };
type Contexto = { cli: ClienteMatricula; conv: { id: number; periodo: number }; cursos: CursoMat[]; grupos: Map<string, Grupo[]>; cfg: Config };

const MIN = 60_000;
const EXCLUSION_MS = 10 * MIN;
const SNAPSHOT_MAX_MS = 30_000; // lo precalentado vale para la ráfaga si tiene menos de esto
type Agregar = Extract<Accion, { tipo: 'agregar' }>;
const mensaje = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const grupoDe = (cursos: CursoMat[], materia: string): number => cursos.find((c) => c.materia === materia)?.grupoActual ?? 0;

export function crearBot(deps: Deps) {
  const ahora = deps.ahora ?? (() => new Date());
  const alea = deps.aleatorio ?? Math.random;
  const pausa = deps.pausaMs ?? 1000;
  const e: Estado = { activo: false, fase: 'detenido', simulacionForzada: false, cursos: [], grupos: {}, eventos: [] };
  let sesion: Sesion | null = null;
  let liberar: (() => void) | null = null;
  let despertar: (() => void) | null = null;
  let gen = 0; // cambia al detener: un ciclo en vuelo ve que ya no es suyo
  let fallosLogin = 0;
  let fallos = 0;
  let estabaFuera = false;
  let ultimaSim = '';
  let ultimaLista = '';
  let snapshot: { t: number; conv: number; grupos: Map<string, Grupo[]> } | null = null; // grupos leídos antes de la cita
  let rafagaConv: number | null = null; // convocatoria en la que ya se hizo la ráfaga real
  const excluidos = new Map<string, number>();
  const ignorados = new Set<string>();

  const evento = (tipo: string, texto: string) => {
    e.eventos.unshift({ t: ahora().toISOString(), tipo, texto });
    if (e.eventos.length > 50) e.eventos.length = 50;
  };
  const notificar = (tipo: string, titulo: string, texto: string) => {
    evento(tipo, `${titulo}: ${texto}`);
    deps.avisar(titulo, texto);
  };
  const excluir = (materia: string, grupo: number) => excluidos.set(`${materia}#${grupo}`, ahora().getTime() + EXCLUSION_MS);
  const activos = (): Set<string> => {
    for (const [k, hasta] of excluidos) if (hasta <= ahora().getTime()) excluidos.delete(k);
    return new Set(excluidos.keys());
  };
  const joven = () => !!sesion && ahora().getTime() - sesion.desde < MIN;

  async function cerrarSesion() {
    const s = sesion;
    sesion = null;
    await s?.cerrar().catch(() => {});
  }

  function detener() {
    gen++;
    rafagaConv = null;
    snapshot = null;
    e.activo = false;
    e.fase = 'detenido';
    despertar?.();
    if (liberar) {
      liberar();
      liberar = null;
    }
    void cerrarSesion();
  }

  // Cada cuánto mirar mientras llega la cita: lejos, de a poco; en los últimos 2 minutos cada 15 s, despertando justo después de la hora.
  function esperaCita(info?: object): number {
    const t = fechaTEC((info as { FECHA?: string } | undefined)?.FECHA);
    if (!Number.isFinite(t)) return 5 * MIN;
    const falta = t - ahora().getTime();
    if (falta > 15 * MIN) return 5 * MIN;
    if (falta > 2 * MIN) return MIN;
    if (falta < -2 * MIN) return 30_000; // la hora ya pasó hace rato y el sistema no la activa
    return Math.min(15_000, Math.max(3_000, falta + 300));
  }

  async function conCorequisito(a: Extract<Accion, { tipo: 'agregar' }>, y: string, x: Contexto): Promise<boolean> {
    const gy = await x.cli.grupos(y);
    const mapa = new Map(x.grupos).set(y, gy);
    const cursosSim = x.cursos.map((c) => (c.materia === a.materia ? { ...c, grupoActual: a.grupo } : c));
    const cand = evaluar(y, mapa, cursosSim, x.cfg, deps.notaDe, activos()).find((g) => g.valido);
    if (!cand) {
      notificar('alerta', `Alerta: sin grupo para ${y}`, `${a.materia} exige ${y} y no hay un grupo válido que no choque. Revísalo a mano.`);
      return false;
    }
    const r = await x.cli.agregarCoreq(y, cand.grupo);
    if (!r.ok) notificar('error', `No pude matricular ${y}`, r.error ?? 'sin detalle');
    return r.ok;
  }

  // `rapido`: si el sistema dice ok, no se verifica aquí (la ráfaga verifica una sola vez al final).
  async function agregar(a: Agregar, x: Contexto, rapido = false): Promise<false | 'verificado' | 'rapido'> {
    const r = await x.cli.agregar(a.materia, a.grupo);
    if (r.coreq2) {
      notificar('alerta', `Alerta: ${a.materia} pide 2 correquisitos`, `Matricúlalo a mano junto con ${r.coreq2.join(' y ')}; dejo de vigilarlo.`);
      ignorados.add(a.materia);
      return false;
    }
    if (r.coreq) {
      if (!(await conCorequisito(a, r.coreq, x))) {
        excluir(a.materia, a.grupo);
        return false;
      }
    } else if (!r.ok) {
      excluir(a.materia, a.grupo);
      notificar('error', `No pude matricular ${a.materia}`, r.error ?? 'sin detalle');
      return false;
    } else if (rapido) return 'rapido';
    e.cursos = x.cursos = (await x.cli.cursos(x.conv)).cursos;
    if (grupoDe(e.cursos, a.materia) !== a.grupo) {
      excluir(a.materia, a.grupo);
      notificar('alerta', `Alerta: ${a.materia} no quedó matriculado`, `Pedí el grupo ${a.grupo} y el sistema no lo muestra. Revisa tu matrícula.`);
      return false;
    }
    notificar('matricula', `Matriculado ${a.materia} grupo ${a.grupo}`, a.motivo);
    return 'verificado';
  }

  // Un cambio de grupo es AgregarMatricula sobre un curso ya matriculado. Después se verifica siempre.
  async function cambiar(a: Extract<Accion, { tipo: 'cambiar' }>, x: Contexto): Promise<boolean> {
    const r = await x.cli.agregar(a.materia, a.a);
    e.cursos = (await x.cli.cursos(x.conv)).cursos;
    const actual = grupoDe(e.cursos, a.materia);
    if (actual === a.a) {
      notificar('cambio', `Cambié ${a.materia}: grupo ${a.de} → ${a.a}`, a.motivo);
      return true;
    }
    excluir(a.materia, a.a);
    if (actual === a.de) {
      notificar('error', `No pude cambiar ${a.materia}`, r.error ?? `el grupo ${a.a} no se aplicó; sigues en el ${a.de}`);
      return false;
    }
    e.simulacionForzada = true;
    notificar('alerta', `Alerta: ${a.materia} quedó sin el grupo esperado`, `Estás en ${actual || 'ningún grupo'}. Intento volver al ${a.de} y el bot pasa a simulación.`);
    if (actual === 0) {
      await x.cli.agregar(a.materia, a.de);
      e.cursos = (await x.cli.cursos(x.conv)).cursos;
      notificar(grupoDe(e.cursos, a.materia) === a.de ? 'info' : 'alerta', `${a.materia}: reintento del grupo ${a.de}`, grupoDe(e.cursos, a.materia) === a.de ? 'Recuperado.' : 'No se pudo recuperar: matricúlalo a mano YA.');
    }
    return false;
  }

  async function ejecutar(a: Accion, x: Contexto, mia: number): Promise<boolean> {
    if (x.cfg.simulacion || e.simulacionForzada) {
      const clave = JSON.stringify({ ...a, motivo: undefined });
      if (clave !== ultimaSim) {
        ultimaSim = clave;
        notificar('simulacion', a.tipo === 'agregar' ? `Haría matricular ${a.materia}` : `Haría cambiar ${a.materia}`, a.motivo);
      }
      return false;
    }
    if (mia !== gen) return false; // lo detuvieron mientras tanto
    return a.tipo === 'agregar' ? !!(await agregar(a, x)) : cambiar(a, x);
  }

  // Lee los grupos de los cursos. En paralelo para lo urgente (precalentar y ráfaga); de a uno y con pausa en el ciclo normal.
  async function leerGrupos(cli: ClienteMatricula, materias: string[], paralelo: boolean): Promise<Map<string, Grupo[]>> {
    const leer = async (m: string): Promise<Grupo[] | null> => {
      try {
        return await cli.grupos(m);
      } catch (err) {
        // Con una sesión recién abierta, un "sesión cerrada" es un error de esa consulta, no de la sesión.
        if (err instanceof SesionExpirada && !joven()) throw err;
        evento('error', `${m}: ${mensaje(err)}`);
        return null;
      }
    };
    const grupos = new Map<string, Grupo[]>();
    if (paralelo) {
      const res = await Promise.all(materias.map(leer));
      materias.forEach((m, i) => res[i] && grupos.set(m, res[i]!));
    } else {
      for (const m of materias) {
        if (grupos.size && pausa) await new Promise((r) => setTimeout(r, pausa));
        const g = await leer(m);
        if (g) grupos.set(m, g);
      }
    }
    return grupos;
  }

  const evaluarTodo = (grupos: Map<string, Grupo[]>, cursos: CursoMat[], cfg: Config) =>
    Object.fromEntries([...grupos.keys()].map((m) => [m, evaluar(m, grupos, cursos, cfg, deps.notaDe, activos())]));

  // Antes de la cita: ya se leen los grupos y se arma la lista en el orden en que se matriculará, para disparar de inmediato.
  async function precalentar(cli: ClienteMatricula, conv: { id: number }, cursos: CursoMat[], materias: string[], cfg: Config): Promise<void> {
    const grupos = await leerGrupos(cli, materias, true);
    snapshot = { t: ahora().getTime(), conv: conv.id, grupos };
    e.grupos = evaluarTodo(grupos, cursos, cfg);
    const plan = planRafaga(cursos, grupos, cfg, deps.notaDe, activos());
    const texto = plan.length
      ? `Lista preparada para tu cita, en este orden: ${plan.map((a, i) => `${i + 1}. ${a.materia} grupo ${a.grupo}`).join(' · ')}.`
      : 'Lista preparada para tu cita: todavía no hay ningún grupo válido (sin cupo, de otra sede o con choques). Sigo mirando.';
    if (texto !== ultimaLista) {
      ultimaLista = texto;
      evento('info', texto);
    }
  }

  // Ráfaga: al abrirse la cita se prueba, en orden de prioridad, el mejor grupo de cada curso sin releer nada entre un intento y el
  // siguiente; si uno falla se pasa al siguiente candidato en el acto. Se verifica una sola vez al final.
  async function rafaga(x: Contexto, mia: number): Promise<boolean> {
    const rapidos: Agregar[] = [];
    let hubo = false;
    for (let i = 0; i < 50 && mia === gen; i++) {
      const cfgVivo: Config = { ...x.cfg, cursos: x.cfg.cursos.filter((c) => !ignorados.has(c.materia)) };
      const a = decidir(x.cursos, x.grupos, cfgVivo, deps.notaDe, activos());
      if (!a || a.tipo !== 'agregar') break; // un cambio de grupo se deja para el ciclo normal
      const res = await agregar(a, x, true);
      if (!res) continue; // falló: el grupo quedó excluido y se prueba el siguiente candidato
      hubo = true;
      const siguiente = aplicarAgregar(x.cursos, x.grupos, a);
      x.grupos = siguiente.grupos;
      if (res === 'rapido') {
        x.cursos = siguiente.cursos;
        rapidos.push(a);
      }
    }
    if (rapidos.length) {
      e.cursos = x.cursos = (await x.cli.cursos(x.conv)).cursos;
      for (const a of rapidos) {
        if (grupoDe(x.cursos, a.materia) === a.grupo) notificar('matricula', `Matriculado ${a.materia} grupo ${a.grupo}`, a.motivo);
        else {
          excluir(a.materia, a.grupo);
          notificar('alerta', `Alerta: ${a.materia} no quedó matriculado`, `Pedí el grupo ${a.grupo} y el sistema no lo muestra. Revisa tu matrícula.`);
        }
      }
    }
    return hubo;
  }

  async function ciclo(): Promise<number> {
    const mia = gen;
    const cfg = deps.cfg();
    // Durante la cita (conocida: hora de inicio + duración) se revisa mucho más seguido; fuera de ella, nunca menos de 60 s.
    const enCita = () => {
      if (!e.citaHora) return false;
      const ini = Date.parse(e.citaHora);
      const ahoraMs = ahora().getTime();
      return ahoraMs >= ini - 5_000 && ahoraMs <= ini + ((e.citaMinutos ?? 20) + 2) * MIN;
    };
    const espera = () => Math.round((enCita() ? Math.max(5, cfg.intervaloCitaSeg) : Math.max(60, cfg.intervaloSeg)) * 1000 * (1 + 0.2 * alea()));
    e.ultimoCiclo = ahora().toISOString();

    if (!sesion) {
      try {
        const s = await deps.abrirSesion();
        if (mia !== gen) {
          await s.cerrar().catch(() => {});
          return 0;
        }
        sesion = { cli: crearCliente(s.post), cerrar: s.cerrar, desde: ahora().getTime() };
        fallosLogin = 0;
        evento('sesion', 'Sesión iniciada en el Sistema de Matrícula');
      } catch (err) {
        fallosLogin++;
        notificar('error', 'No pude iniciar sesión', `${mensaje(err)} (intento ${fallosLogin} de 3)`);
        if (fallosLogin >= 3) {
          notificar('alerta', 'Bot detenido', 'Tres inicios de sesión fallidos seguidos. Revisa tus credenciales con: npm run credenciales');
          detener();
          return 0;
        }
        e.fase = 'pausado';
        return 15 * MIN;
      }
    }
    const { cli } = sesion;

    try {
      const conv = await cli.convocatoriaActiva();
      if (!conv) {
        e.fase = 'fuera de periodo';
        estabaFuera = true;
        fallos = 0;
        return 10 * MIN;
      }
      if (estabaFuera) {
        estabaFuera = false;
        notificar('info', 'Se abrió la matrícula', conv.tipo);
      }
      const { cursos, bloqueado } = await cli.cursos(conv);
      e.cursos = cursos;
      if (bloqueado) {
        notificar('alerta', 'Usuario bloqueado', 'El sistema indica que tu usuario está bloqueado (documentación pendiente). Detengo el bot.');
        detener();
        return 0;
      }
      const vivo = (): Config => ({ ...cfg, cursos: cfg.cursos.filter((c) => !ignorados.has(c.materia)) });
      let cfgVivo = vivo();
      const vigilados = cfgVivo.cursos;
      const materias = [...new Set([...vigilados.map((c) => c.materia), ...cursos.filter((c) => c.grupoActual > 0).map((c) => c.materia)])].filter((m) =>
        cursos.some((c) => c.materia === m),
      );
      const cita = await cli.citaActiva();
      e.cita = cita.info;
      const datos = cita.info as { FECHA?: string; TIEMPO_USO?: number } | undefined;
      if (datos?.FECHA && Number.isFinite(fechaTEC(datos.FECHA))) {
        e.citaHora = new Date(fechaTEC(datos.FECHA)).toISOString();
        e.citaMinutos = Number(datos.TIEMPO_USO) || undefined;
      }
      if (!cita.activa) {
        e.fase = 'esperando cita';
        fallos = 0;
        rafagaConv = null; // si la cita vuelve a abrirse, hay otra ráfaga
        await precalentar(cli, conv, cursos, materias, cfgVivo);
        return esperaCita(cita.info);
      }
      e.fase = 'vigilando';

      let grupos: Map<string, Grupo[]> | null = null;
      if (rafagaConv !== conv.id) {
        // Primer ciclo con la cita abierta: usa lo precalentado si es reciente; si no, lee todo de una vez (en paralelo).
        grupos = snapshot && snapshot.conv === conv.id && ahora().getTime() - snapshot.t <= SNAPSHOT_MAX_MS ? snapshot.grupos : await leerGrupos(cli, materias, true);
        snapshot = null;
        const x: Contexto = { cli, conv, cursos, grupos, cfg: cfgVivo };
        if (cfg.simulacion || e.simulacionForzada) {
          const plan = planRafaga(cursos, grupos, cfgVivo, deps.notaDe, activos());
          if (plan.length) {
            const clave = JSON.stringify(plan.map((a) => [a.materia, a.grupo]));
            if (clave !== ultimaSim) {
              ultimaSim = clave;
              notificar('simulacion', plan.length === 1 ? `Haría matricular ${plan[0]!.materia}` : `Haría matricular ${plan.length} cursos`, plan.map((a) => a.motivo).join(' | '));
            }
            e.grupos = evaluarTodo(grupos, cursos, cfgVivo);
            fallos = 0;
            return espera();
          }
        } else if (mia === gen) {
          rafagaConv = conv.id;
          if (await rafaga(x, mia)) {
            fallos = 0;
            return 3_000;
          }
          // no había nada que matricular ahora: sigue el ciclo normal con los mismos datos
          cfgVivo = vivo(); // la ráfaga pudo dejar de vigilar algún curso (p. ej. con dos correquisitos)
        }
      }
      grupos ??= await leerGrupos(cli, materias, false);
      e.grupos = evaluarTodo(grupos, cursos, cfgVivo);
      const accion = decidir(cursos, grupos, cfgVivo, deps.notaDe, activos());
      fallos = 0;
      if (!accion) {
        ultimaSim = '';
        return espera();
      }
      return (await ejecutar(accion, { cli, conv, cursos, grupos, cfg: cfgVivo }, mia)) ? 3_000 : espera();
    } catch (err) {
      if (err instanceof SesionExpirada && !joven()) {
        evento('sesion', 'La sesión se cerró; la reabro en el próximo ciclo');
        await cerrarSesion();
        return 5_000;
      }
      fallos++;
      evento('error', mensaje(err));
      if (fallos >= 10) {
        notificar('alerta', 'Bot detenido', `10 errores seguidos. Último: ${mensaje(err)}`);
        detener();
        return 0;
      }
      return MIN;
    }
  }

  const dormir = (ms: number) =>
    new Promise<void>((ok) => {
      const t = setTimeout(ok, ms);
      despertar = () => {
        clearTimeout(t);
        ok();
      };
    });

  async function bucle(mia: number) {
    while (e.activo && mia === gen) {
      let ms: number;
      try {
        ms = await ciclo();
      } catch (err) {
        evento('error', mensaje(err));
        ms = MIN;
      }
      if (!e.activo || mia !== gen) break;
      await dormir(ms);
    }
  }

  return {
    ciclo,
    detener,
    // El usuario confirmó (apagó la simulación): se levanta el bloqueo que dejó una alerta.
    permitirAcciones() {
      e.simulacionForzada = false;
      ultimaSim = '';
    },
    iniciar() {
      if (e.activo) return;
      e.activo = true;
      liberar = deps.mantenerDespierto();
      void bucle(gen);
    },
    estado: (): Estado => ({ ...e }),
  };
}
