import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export type ProfeMP = { ids: string[]; nombre: string; resenas: number; calidad: number | null };
export type Resena = { curso: string; calidad: number; facilidad: number | null; anio: number };
export type Nota = { nota: number | null; resenas: number };

const BASE = 'https://costarica.misprofesores.com';
// Las páginas de escuela del TEC en MisProfesores (cada una trae un `var dataSet = [...]`).
export const ESCUELAS_TEC = [
  'ITCR-Instituto-Tecnologico-de-Costa-Rica_1135',
  'Tecnologico-de-Costa-Rica-TEC_1354',
  'Tecnologico-de-Costa-Rica_1365',
  'Instituto-Tecnologico-de-Costa-Rica_1150',
].map((s) => `${BASE}/escuelas/${s}`);

export const normalizar = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export async function descargarTexto(url: string): Promise<string> {
  const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} en ${url}`);
  return r.text();
}

type Registro = { i: string | number; n: string; a: string; m: string | number | null; c: string | number | null };

// n = nombre(s), a = apellido(s); m = cantidad de calificaciones, c = calidad promedio (null si no hay).
export function parsearEscuela(html: string): ProfeMP[] {
  const m = /var dataSet = (\[.*?\]);/s.exec(html);
  if (!m) throw new Error('MisProfesores: no encontré dataSet en la página (¿cambió el sitio?)');
  return (JSON.parse(m[1]!) as Registro[]).map((x) => ({
    ids: [String(x.i)],
    nombre: `${x.n} ${x.a}`.trim(),
    resenas: Number(x.m) || 0,
    calidad: x.c == null ? null : Number(x.c),
  }));
}

function fusionar(grupo: ProfeMP[]): ProfeMP {
  const resenas = grupo.reduce((a, p) => a + p.resenas, 0);
  const conDato = grupo.filter((p) => p.calidad != null && p.resenas > 0);
  const peso = conDato.reduce((a, p) => a + p.resenas, 0);
  const principal = grupo.reduce((a, p) => (p.resenas > a.resenas ? p : a));
  return {
    ids: grupo.flatMap((p) => p.ids),
    nombre: principal.nombre,
    resenas,
    calidad: peso ? conDato.reduce((a, p) => a + p.calidad! * p.resenas, 0) / peso : null,
  };
}

// Un profesor aparece repetido (muchas veces) en MisProfesores. Calza una entrada si todos sus tokens
// están en el nombre de la matrícula (sin importar el orden); entre las que calzan se queda con las
// de más tokens (la coincidencia más específica) y las fusiona.
export function crearIndice(listas: ProfeMP[][]): (nombreMatricula: string) => ProfeMP | null {
  const todos = listas
    .flat()
    .map((p) => ({ p, tokens: normalizar(p.nombre).split(' ').filter(Boolean) }))
    .filter((x) => x.tokens.length >= 2);
  return (nombreMatricula) => {
    const matricula = new Set(normalizar(nombreMatricula).split(' ').filter(Boolean));
    let mejor = 0;
    let grupo: ProfeMP[] = [];
    for (const x of todos) {
      if (!x.tokens.every((t) => matricula.has(t))) continue;
      if (x.tokens.length > mejor) {
        mejor = x.tokens.length;
        grupo = [x.p];
      } else if (x.tokens.length === mejor) grupo.push(x.p);
    }
    return grupo.length ? fusionar(grupo) : null;
  };
}

// Las 4 listas de escuelas, con caché en disco (7 días). Si no hay red, se usa la caché aunque esté vencida.
export async function cargarListas(
  ruta: string,
  fetchTexto: (url: string) => Promise<string>,
  opts: { ttlDias?: number; esperaMs?: number; ahora?: () => number; urls?: string[] } = {},
): Promise<ProfeMP[][]> {
  const ahora = opts.ahora ?? Date.now;
  let cache: { t: number; listas: ProfeMP[][] } | null = null;
  try {
    cache = JSON.parse(readFileSync(ruta, 'utf8'));
  } catch {
    // sin caché
  }
  if (cache && ahora() - cache.t <= (opts.ttlDias ?? 7) * 24 * 3600 * 1000) return cache.listas;
  try {
    const listas: ProfeMP[][] = [];
    for (const url of opts.urls ?? ESCUELAS_TEC) {
      if (listas.length && (opts.esperaMs ?? 1000)) await dormir(opts.esperaMs ?? 1000);
      listas.push(parsearEscuela(await fetchTexto(url)));
    }
    await mkdir(dirname(ruta), { recursive: true });
    await writeFile(ruta, JSON.stringify({ t: ahora(), listas }));
    return listas;
  } catch (e) {
    if (cache) return cache.listas;
    throw e;
  }
}

const ENTIDADES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export const decodificar = (s: string): string =>
  s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (t, e: string) => {
    if (e[0] === '#') {
      const n = e[1]!.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : t;
    }
    return ENTIDADES[e.toLowerCase()] ?? t;
  });

export function parsearResenas(html: string): Resena[] {
  const out: Resena[] = [];
  for (const fila of html.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) ?? []) {
    if (!fila.includes('<td class="rating"')) continue;
    const score = (nombre: string): number | null => {
      const m = new RegExp(`<span class="score[^"]*">\\s*([\\d.]+)\\s*</span>\\s*<span class="descriptor">\\s*${nombre}\\s*</span>`).exec(fila);
      return m ? Number(m[1]) : null;
    };
    const anio = /class="date">\s*\d+\/[^/<]+\/(\d{4})/.exec(fila)?.[1];
    const curso = /<td class="class">[\s\S]*?<span class="response">([^<]*)<\/span>/.exec(fila)?.[1];
    const calidad = score('Calidad General');
    if (!anio || curso == null || calidad == null) continue;
    out.push({ curso: decodificar(curso).trim(), calidad, facilidad: score('Facilidad'), anio: Number(anio) });
  }
  return out;
}

// Nota del profesor para un curso: promedio de las reseñas de ese curso (desde `desdeAnio`) si hay al menos
// `minCurso`; si no, su calidad general.
export function notaDeCurso(
  p: ProfeMP,
  resenas: Resena[] | null,
  curso: { codigo: string; nombre: string; alias: string[] },
  minCurso: number,
  desdeAnio = 0,
): Nota {
  const claves = new Set([curso.codigo, curso.nombre, ...curso.alias].map(normalizar).filter(Boolean));
  const propias = (resenas ?? []).filter((x) => x.anio >= desdeAnio && claves.has(normalizar(x.curso)));
  if (propias.length >= minCurso) return { nota: propias.reduce((a, x) => a + x.calidad, 0) / propias.length, resenas: propias.length };
  return { nota: p.calidad, resenas: p.resenas };
}

type Entrada = { t: number; resenas: Resena[] };
const MAX_PAGINAS = 100;
const dormir = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

// Caché en disco de las reseñas por id de MisProfesores. Descarga en segundo plano, de a una petición.
export class CacheProfes {
  #ruta: string;
  #fetch: (url: string) => Promise<string>;
  #ttl: number;
  #espera: number;
  #ahora: () => number;
  #datos = new Map<string, Entrada>();
  #cola: string[] = [];
  #corriendo: Promise<void> | null = null;

  constructor(
    ruta: string,
    fetchTexto: (url: string) => Promise<string>,
    opts: { ttlDias?: number; esperaMs?: number; ahora?: () => number } = {},
  ) {
    this.#ruta = ruta;
    this.#fetch = fetchTexto;
    this.#ttl = (opts.ttlDias ?? 14) * 24 * 3600 * 1000;
    this.#espera = opts.esperaMs ?? 1000;
    this.#ahora = opts.ahora ?? Date.now;
    try {
      for (const [id, e] of Object.entries(JSON.parse(readFileSync(ruta, 'utf8')) as Record<string, Entrada>)) this.#datos.set(id, e);
    } catch {
      // sin caché previa o ilegible: se vuelve a descargar
    }
  }

  #fresca(id: string): boolean {
    const e = this.#datos.get(id);
    return !!e && this.#ahora() - e.t <= this.#ttl;
  }

  obtener(p: ProfeMP): Resena[] | null {
    if (!p.ids.every((id) => this.#fresca(id))) return null;
    return p.ids.flatMap((id) => this.#datos.get(id)!.resenas);
  }

  encolar(p: ProfeMP): void {
    for (const id of p.ids) if (!this.#fresca(id) && !this.#cola.includes(id)) this.#cola.push(id);
    this.#corriendo ??= this.#procesar();
  }

  inactivo(): Promise<void> {
    return this.#corriendo ?? Promise.resolve();
  }

  async #procesar(): Promise<void> {
    try {
      while (this.#cola.length) {
        const id = this.#cola.shift()!;
        try {
          this.#datos.set(id, { t: this.#ahora(), resenas: await this.#descargar(id) });
          await this.#guardar();
        } catch {
          // sin datos de este profe: obtener() sigue devolviendo null y se reintenta en el próximo arranque
        }
      }
    } finally {
      this.#corriendo = null;
    }
  }

  async #descargar(id: string): Promise<Resena[]> {
    const todas: Resena[] = [];
    for (let pag = 1; pag <= MAX_PAGINAS; pag++) {
      if (this.#espera) await dormir(this.#espera);
      const rs = parsearResenas(await this.#fetch(`${BASE}/profesores/x_${id}?pag=${pag}`));
      if (!rs.length) break;
      todas.push(...rs);
    }
    return todas;
  }

  async #guardar(): Promise<void> {
    await mkdir(dirname(this.#ruta), { recursive: true });
    await writeFile(this.#ruta, JSON.stringify(Object.fromEntries(this.#datos)));
  }
}
