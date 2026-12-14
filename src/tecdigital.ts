import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import type { BrowserContext, Page } from 'playwright-core';
import type { Grupo } from './decision.ts';
import type { Dia, Sesion } from './horario.ts';
import type { Plan } from './planes.ts';
import { decodificar } from './profes.ts';
import { DATA } from './rutas.ts';

const BASE_TD = 'https://tecdigital.tec.ac.cr';
const EXPEDIENTE = `${BASE_TD}/tda-expediente-estudiantil/`;
export const SEDE_CARTAGO = 'CA'; // código de "Campus Tecnologico Central Cartago" en TEC Digital

// El HTML recibido no es lo que se esperaba: casi siempre la sesión de TEC Digital venció.
export class SesionTecDigital extends Error {}

// POST a una ruta de /tda-expediente-estudiantil/ con la sesión iniciada; devuelve el texto crudo.
export type Pedir = (ruta: string, form?: Record<string, string>) => Promise<string>;

const DIA: Record<string, Dia> = { lunes: 'L', martes: 'K', miercoles: 'M', jueves: 'J', viernes: 'V', sabado: 'S' };
const sinTildes = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const texto = (celda: string) => decodificar(celda.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
const hhmm = (h: string, m: string) => `${h.padStart(2, '0')}:${m.padStart(2, '0')}`;

// La Guía de Horario trae una fila por sesión: código, materia, grupo, créditos, horario ("Martes - 13:0:14:50"),
// aula, profesor, cupo (capacidad), tipo de materia, tipo de grupo, reservados.
export function parsearGuia(html: string, sede: string): Grupo[] {
  if (!html.includes('tguiaHorario')) throw new SesionTecDigital('La respuesta de TEC Digital no trae la tabla de la guía (¿venció la sesión?)');
  const grupos = new Map<string, Grupo | null>(); // null = descartado
  for (const fila of html.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) ?? []) {
    const c = [...fila.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => texto(m[1]!));
    if (c.length < 8 || !/^[A-Za-z0-9]{3,10}$/.test(c[0]!)) continue;
    const [materia, , numero, , horario, , profesor, cupo] = c as [string, string, string, string, string, string, string, string];
    const grupo = Number(numero);
    if (!Number.isInteger(grupo)) continue;
    const clave = `${materia}#${grupo}`;
    if (grupos.get(clave) === null) continue;
    const g = grupos.get(clave) ?? { materia, grupo, sede, cupo: Number(cupo) || 0, profesores: [], sesiones: [] };
    if (profesor && !g.profesores.includes(profesor)) g.profesores.push(profesor);
    if (horario) {
      const m = /^(\S+)\s*-\s*(\d{1,2}):(\d{1,2}):(\d{1,2}):(\d{1,2})$/.exec(horario);
      const dia = m ? DIA[sinTildes(m[1]!)] : undefined;
      if (!m || !dia) {
        grupos.set(clave, null); // no se pueden verificar choques de un horario que no se entiende
        continue;
      }
      const s: Sesion = { dia, inicio: hhmm(m[2]!, m[3]!), fin: hhmm(m[4]!, m[5]!) };
      if (!g.sesiones.some((x) => x.dia === s.dia && x.inicio === s.inicio && x.fin === s.fin)) g.sesiones.push(s);
    }
    grupos.set(clave, g);
  }
  return [...grupos.values()].filter((g): g is Grupo => g !== null);
}

export function listarCarreras(html: string): { valor: string; nombre: string }[] {
  return [...html.matchAll(/<span value='([^']*)'>([^<]*)<\/span>/g)].map((m) => ({ valor: m[1]!, nombre: decodificar(m[2]!).trim() })).filter((x) => x.valor && x.nombre);
}

export function listarPeriodos(json: string): { key: string; nombre: string }[] {
  try {
    return (JSON.parse(json) as { key: string; data: string }[]).map((p) => ({ key: p.key, nombre: p.data }));
  } catch {
    throw new SesionTecDigital('TEC Digital no devolvió la lista de periodos (¿venció la sesión?)');
  }
}

// Descarga la guía de todas las unidades (escuelas, áreas...) de la sede, de a una por segundo.
export async function descargarGuia(
  pedir: Pedir,
  periodo: string,
  o: { sedeCodigo?: string; sede: string; esperaMs?: number; progreso?: (hecho: number, total: number) => void; alFallar?: (carrera: string) => void },
): Promise<Grupo[]> {
  const sedeCodigo = o.sedeCodigo ?? SEDE_CARTAGO;
  const carreras = listarCarreras(await pedir('ajax/combos/carga_carreras_tds_lib', { id_sede: sedeCodigo }));
  const todos = new Map<string, Grupo>();
  let hecho = 0;
  for (const c of carreras) {
    if (hecho && (o.esperaMs ?? 1000)) await new Promise((r) => setTimeout(r, o.esperaMs ?? 1000));
    try {
      for (const g of parsearGuia(await pedir('ajax/tabla_guia_horario', { sede: sedeCodigo, carrera: c.valor, periodo }), o.sede)) todos.set(`${g.materia}#${g.grupo}`, g);
    } catch (e) {
      if (e instanceof SesionTecDigital) throw e; // sin sesión no tiene sentido seguir
      o.alFallar?.(c.valor);
    }
    o.progreso?.(++hecho, carreras.length);
  }
  return [...todos.values()];
}

// ---------- plan de estudios (se lee del expediente) ----------
export type CursoCrudo = { id: string; nombre: string; nivel: string; creditos: number; req: string[]; co: string[] };
const ROMANO = /\b(i{1,3}|iv|vi{0,3})$/i;

export function aPlan(codigo: string, nombre: string, cursos: CursoCrudo[]): Plan {
  const cap = (s: string) => (s.charAt(0).toUpperCase() + s.slice(1)).replace(ROMANO, (m) => m.toUpperCase());
  return {
    codigo,
    nombre: cap(nombre),
    cursos: cursos.map((c) => ({
      codigo: c.id, nombre: cap(c.nombre), semestre: Number(c.nivel.replace(/\D/g, '')) || 0, creditos: Number(c.creditos) || 0,
      requisitos: c.req, correquisitos: c.co,
    })),
  };
}

export async function guardarPlan(dir: string, plan: Plan): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, `${plan.codigo}.json`), JSON.stringify(plan, null, 1));
}

// ---------- ventana de Chrome con la sesión de TEC Digital ----------
export type TecDigital = {
  listo(): Promise<boolean>;
  pedir: Pedir;
  escuelas(): Promise<{ valor: string; nombre: string }[]>;
  planesDe(escuela: string): Promise<{ codigo: string; nombre: string }[]>;
  importarPlan(escuela: string, codigo: string): Promise<Plan>;
  cerrar(): Promise<void>;
};

// Abre una ventana VISIBLE: TEC Digital pide verificación (reCAPTCHA) al iniciar sesión, y eso lo hace la persona.
// Nunca se escribe ni se envía nada en el formulario de acceso; el perfil queda guardado y la sesión se reutiliza.
export async function abrirTecDigital(): Promise<TecDigital> {
  const contexto: BrowserContext = await chromium.launchPersistentContext(join(DATA, 'perfil-tecdigital'), { channel: 'chrome', headless: false });
  const inicial = contexto.pages()[0] ?? (await contexto.newPage());
  await inicial.goto(`${BASE_TD}/dotlrn/index`).catch(() => {});

  const enExpediente = async <T>(fn: (p: Page) => Promise<T>): Promise<T> => {
    const p = await contexto.newPage();
    try {
      await p.goto(EXPEDIENTE);
      if (p.url().includes('/register/')) throw new SesionTecDigital('Inicia sesión en la ventana de TEC Digital');
      await p.waitForSelector('select[ng-model="carrera"] option', { state: 'attached', timeout: 30_000 });
      return await fn(p);
    } finally {
      await p.close().catch(() => {});
    }
  };
  // Elige la carrera en el expediente (AngularJS + select2) y devuelve las opciones de plan que aparecen.
  const elegirCarrera = (p: Page, valor: string) =>
    p.evaluate(async (v) => {
      const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
      const sel = document.querySelector('select[ng-model="carrera"]') as HTMLSelectElement;
      if (![...sel.options].some((o) => o.value === v)) throw new Error('No encontré esa escuela en el expediente');
      sel.value = v;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      for (let i = 0; i < 40; i++) {
        await sleep(250);
        const planes = [...(document.querySelector('select[ng-model="plan"]') as HTMLSelectElement).options];
        if (i >= 8 && planes.length) return planes.map((o) => ({ codigo: o.value, texto: (o.textContent ?? '').replace(/\s+/g, ' ').trim() }));
      }
      throw new Error('La lista de planes no apareció a tiempo');
    }, valor);

  return {
    async listo() {
      return contexto.pages().some((p) => !p.isClosed() && p.url().startsWith(BASE_TD) && !p.url().includes('/register/'));
    },
    async pedir(ruta, form = {}) {
      const r = await contexto.request.post(`${EXPEDIENTE}${ruta}`, { form, headers: { 'X-Requested-With': 'XMLHttpRequest' } });
      if (r.url().includes('/register/')) throw new SesionTecDigital('La sesión de TEC Digital venció');
      if (!r.ok()) throw new Error(`TEC Digital respondió ${r.status()} en ${ruta}`);
      return r.text();
    },
    escuelas: () =>
      enExpediente((p) =>
        p.evaluate(() =>
          [...(document.querySelector('select[ng-model="carrera"]') as HTMLSelectElement).options]
            .map((o) => ({ valor: o.value, nombre: (o.textContent ?? '').replace(/\s+/g, ' ').trim() }))
            .filter((o) => o.valor && o.nombre),
        ),
      ),
    planesDe: (escuela) =>
      enExpediente(async (p) =>
        (await elegirCarrera(p, escuela)).map((o) => ({ codigo: o.codigo, nombre: o.texto.replace(/^\d+\./, '').trim() })).filter((o) => o.codigo),
      ),
    importarPlan: (escuela, codigo) =>
      enExpediente(async (p) => {
        const planes = await elegirCarrera(p, escuela);
        const elegido = planes.find((o) => o.codigo === codigo);
        if (!elegido) throw new Error(`El plan ${codigo} no está entre los de esa escuela`);
        const cursos = await p.evaluate(async (cod) => {
          const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
          const w = window as unknown as { jQuery: (s: string) => { val(v: string): { trigger(e: string): void } }; angular: { element(e: Element | null): { scope(): { $apply(s: string): void } } } };
          (document.querySelector('a[href="#PlanEstudio"]') as HTMLElement | null)?.click(); // sin esta pestaña visible no hay encabezado que leer
          await sleep(800);
          w.jQuery('#select_plan').val(cod).trigger('change');
          await sleep(1000);
          w.angular.element(document.querySelector('[ng-click="actualizarDatos()"]')).scope().$apply('actualizarDatos()');
          const ids = (a: unknown) => (Array.isArray(a) ? (a as { id: string }[]) : []).map((x) => x.id).filter((x) => x && !/^No hay/.test(x));
          for (let i = 0; i < 40; i++) {
            await sleep(500);
            const niveles = [...document.querySelectorAll('[ng-repeat="level in Courses.levels"]')].map((el) => (w.angular.element(el).scope() as unknown as { level: { id: string; courses: Record<string, unknown>[] } }).level);
            // el encabezado de la página ("1320 BACHILLERATO EN …") confirma que ya cargó el plan pedido y no el anterior
            const titulo = (document.body.innerText.match(/\n(\d{3,4}) [^\n]+\n/) ?? [])[1];
            if (i >= 4 && niveles.length && titulo === cod) {
              return niveles.flatMap((l) =>
                l.courses.map((c) => ({ id: c.id_course as string, nombre: c.name as string, nivel: l.id, creditos: c.credits as number, req: ids(c.requirements), co: ids(c.co_requirements) })),
              );
            }
          }
          throw new Error('El plan no cargó a tiempo');
        }, codigo);
        if (!cursos.length) throw new Error('El plan vino vacío');
        return aPlan(codigo, elegido.texto.replace(/^\d+\./, '').trim(), cursos);
      }),
    cerrar: () => contexto.close(),
  };
}
