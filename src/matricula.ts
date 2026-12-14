import { chromium } from 'playwright-core';
import type { CursoMat, Grupo } from './decision.ts';
import type { Dia, Sesion } from './horario.ts';

export const BASE = 'https://tec-appsext.itcr.ac.cr/Matricula/';

// Hace POST a `frmMatricula.aspx/<metodo>` con la sesión iniciada y devuelve el texto crudo de la respuesta.
export type Post = (metodo: string, body: object) => Promise<string>;
export class SesionExpirada extends Error {}

const DIAS = new Set<string>(['L', 'K', 'M', 'J', 'V', 'S']);

type Resultado = { ok: boolean; error: string | null };
type Fila = Record<string, any>;

// Cliente de los PageMethods del Sistema de Matrícula. A propósito NO tiene forma de eliminar matrículas.
export function crearCliente(post: Post) {
  // El servidor responde {"d": "<json en string>"}; si llega otra cosa (HTML del login) la sesión se cerró.
  async function llamar(metodo: string, body: object = {}): Promise<unknown> {
    const texto = await post(metodo, body);
    try {
      return (JSON.parse(texto) as { d?: unknown }).d;
    } catch {
      throw new SesionExpirada(`${metodo}: la respuesta no es JSON (la sesión se cerró)`);
    }
  }
  // JSON anidado; la cadena "false" es lo que el servidor devuelve cuando la sesión ya no es válida.
  async function datos(metodo: string, body: object = {}): Promise<any> {
    const d = await llamar(metodo, body);
    let v: unknown = d;
    if (typeof d === 'string') {
      try {
        v = JSON.parse(d);
      } catch {
        throw new SesionExpirada(`${metodo}: respuesta inesperada`);
      }
    }
    if (v === false) throw new SesionExpirada(`${metodo}: el servidor devolvió false`);
    return v;
  }
  async function resultado(metodo: string, materia: string, grupo: number) {
    const r = await datos(metodo, { idMateria: materia, idGrupo: String(grupo) });
    if (!r || typeof r !== 'object') throw new SesionExpirada(`${metodo}: respuesta inesperada`);
    return { ok: Boolean(r.Estado), error: (r.ErrorString ?? null) as string | null };
  }

  return {
    async convocatoriaActiva(): Promise<{ id: number; periodo: number; tipo: string } | null> {
      const lista = await datos('ConsultaConvocatorias');
      const c = Array.isArray(lista) ? (lista as Fila[]).find((x) => x.DENTRO_FECHA && x.ESTADO) : undefined;
      return c ? { id: c.ID_CONVOCATORIA, periodo: c.ID_PERIODO, tipo: c.TIPOMATRICULA } : null;
    },

    async cursos(conv: { id: number; periodo: number }): Promise<{ cursos: CursoMat[]; bloqueado: boolean }> {
      const r = await datos('ObtieneCursos', { idConvocatoria: String(conv.id), idPeriodo: String(conv.periodo) });
      return {
        cursos: ((r.Cursos ?? []) as Fila[]).map((c) => ({
          materia: c.ID_MATERIA, nombre: c.DESCRIPCION_MATERIA, creditos: c.CANT_CREDITOS, grupoActual: Number(c.ID_GRUPO) || 0,
        })),
        bloqueado: Boolean(r.EsBloqueado),
      };
    },

    // "True" = cita activa ahora; "M" = morosidad; un objeto = la cita aún no está activa.
    async citaActiva(): Promise<{ activa: boolean; info?: object }> {
      const d = await llamar('ConsultaCitaMatriculaEstudiante');
      if (d === 'True') return { activa: true };
      if (d === 'M') return { activa: false, info: { morosidad: true } };
      if (d === 'False') return { activa: false };
      try {
        const info = typeof d === 'string' ? JSON.parse(d) : d;
        if (info && typeof info === 'object') return { activa: false, info };
      } catch {
        // cae al error de abajo
      }
      throw new SesionExpirada('ConsultaCitaMatriculaEstudiante: respuesta inesperada');
    },

    async grupos(materia: string): Promise<Grupo[]> {
      const r = await datos('ConsultaHorarios', { idMateria: materia });
      if (!r || typeof r !== 'object' || r.Horario === false) throw new SesionExpirada('ConsultaHorarios: sesión cerrada por inactividad');
      const out: Grupo[] = [];
      for (const h of (r.Horario ?? []) as Fila[]) {
        const itin = (h.Itinerario ?? []) as Fila[];
        // Un día desconocido impediría detectar choques: ese grupo no se ofrece como candidato.
        if (itin.some((i) => !DIAS.has(i.Dia))) continue;
        out.push({
          materia, grupo: Number(h.IdGrupo), sede: String(h.Sede), cupo: Number(h.CupoDisponible),
          profesores: (h.ListaProfesores ?? []) as string[],
          sesiones: itin.map((i): Sesion => ({ dia: i.Dia as Dia, inicio: i.Inicio, fin: i.Fin })),
        });
      }
      return out;
    },

    // Con el curso ya matriculado, el mismo método cambia de grupo (así lo usa la página).
    async agregar(materia: string, grupo: number): Promise<Resultado & { coreq?: string; coreq2?: [string, string] }> {
      const r = await resultado('AgregarMatricula', materia, grupo);
      const partes = (r.error ?? '').split('_');
      if (partes.length === 2 && partes[0] === 'ErrCoRequisito') return { ...r, coreq: partes[1]! };
      if (partes.length === 3 && partes[0] === 'ErrCoRequisito2mas') return { ...r, coreq2: [partes[1]!, partes[2]!] };
      return r;
    },

    agregarCoreq: (materia: string, grupo: number): Promise<Resultado> => resultado('AgregarMatricularCorequisito', materia, grupo),
  };
}

export type ClienteMatricula = ReturnType<typeof crearCliente>;

// Inicia sesión con un Chrome sin ventana y devuelve `post` usando esas cookies. Las credenciales solo se usan aquí.
export async function iniciarSesion(cred: { correo: string; clave: string }): Promise<{ post: Post; cerrar(): Promise<void> }> {
  const navegador = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const contexto = await navegador.newContext();
    const pagina = await contexto.newPage();
    await pagina.goto(`${BASE}frmAutenticacion.aspx`);
    await pagina.getByPlaceholder('Correo @estudiantec.cr').fill(cred.correo);
    await pagina.getByPlaceholder('Contraseña').fill(cred.clave);
    await pagina.getByRole('button', { name: 'Ingresar' }).click();
    try {
      await pagina.waitForURL('**/frmMatricula.aspx*', { timeout: 30_000 });
    } catch {
      throw new Error('No pude iniciar sesión en el Sistema de Matrícula (¿cambió la clave o la página?)');
    }
    const post: Post = async (metodo, body) => {
      const r = await contexto.request.post(`${BASE}frmMatricula.aspx/${metodo}`, {
        data: body,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
      if (r.status() === 401 || r.status() === 403) throw new SesionExpirada(`${metodo}: HTTP ${r.status()}`);
      if (r.status() >= 500) throw new Error(`${metodo}: HTTP ${r.status()}`);
      return r.text();
    };
    return { post, cerrar: () => navegador.close() };
  } catch (e) {
    await navegador.close();
    throw e;
  }
}
