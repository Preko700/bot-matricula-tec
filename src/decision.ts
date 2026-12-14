import { chocan, fraccionPreferida, violaBloqueo } from './horario.ts';
import type { Horario, Sesion } from './horario.ts';
import type { Nota } from './profes.ts';

export type Grupo = { materia: string; grupo: number; sede: string; cupo: number; profesores: string[]; sesiones: Sesion[] };
export type CursoMat = { materia: string; nombre: string; creditos: number; grupoActual: number };
export type Config = {
  simulacion: boolean;
  intervaloSeg: number;
  maxCursos: number;
  sede: string;
  umbralCambio: number;
  minResenas: number;
  minResenasCurso: number;
  aniosResenas: number;
  pesoHorario: number;
  planes: string[];
  cursos: { materia: string; alias: string[] }[]; // en orden de prioridad
  horario: Horario;
};
export type Accion =
  | { tipo: 'agregar'; materia: string; grupo: number; motivo: string }
  | { tipo: 'cambiar'; materia: string; de: number; a: number; motivo: string };
export type Evaluado = Grupo & { valido: boolean; razon?: string; nota: Nota; total: number | null };

type NotaDe = (g: Grupo) => Nota;
type Fijos = { materia: string; sesiones: Sesion[] }[];

// Promedio de las notas de los profesores con dato; de reseñas toma el mínimo (la evidencia más débil).
export function notaDeGrupo(profesores: string[], notaProfe: (nombre: string) => Nota): Nota {
  const con = profesores.map(notaProfe).filter((n) => n.nota != null);
  if (!con.length) return { nota: null, resenas: 0 };
  return { nota: con.reduce((a, n) => a + n.nota!, 0) / con.length, resenas: Math.min(...con.map((n) => n.resenas)) };
}

const bonus = (g: Grupo, cfg: Config): number => cfg.pesoHorario * fraccionPreferida(g.sesiones, cfg.horario);
const totalDe = (g: Grupo, cfg: Config, notaDe: NotaDe): number | null => {
  const n = notaDe(g).nota;
  return n == null ? null : n + bonus(g, cfg);
};

const matriculadas = (cursos: CursoMat[], grupos: Map<string, Grupo[]>, excepto?: string): Fijos =>
  cursos
    .filter((c) => c.grupoActual > 0 && c.materia !== excepto)
    .map((c) => ({ materia: c.materia, sesiones: grupos.get(c.materia)?.find((x) => x.grupo === c.grupoActual)?.sesiones ?? [] }));

// Lo que no depende del cupo ni de intentos previos: sede, bloqueos y choques con lo ya matriculado.
export function razonEstatica(g: Grupo, fijos: { materia: string; sesiones: Sesion[] }[], cfg: Config): string | null {
  if (g.sede !== cfg.sede) return 'otra sede';
  if (violaBloqueo(g.sesiones, cfg.horario)) return 'horario bloqueado';
  const f = fijos.find((x) => chocan(g.sesiones, x.sesiones));
  return f ? `choca con ${f.materia}` : null;
}

export function evaluar(
  materia: string,
  grupos: Map<string, Grupo[]>,
  cursos: CursoMat[],
  cfg: Config,
  notaDe: NotaDe,
  excluir: Set<string> = new Set(),
): Evaluado[] {
  const fijos = matriculadas(cursos, grupos, materia);
  const todos: Evaluado[] = (grupos.get(materia) ?? []).map((x) => {
    const razon =
      razonEstatica(x, fijos, cfg) ?? (x.cupo <= 0 ? 'sin cupo' : excluir.has(`${x.materia}#${x.grupo}`) ? 'falló hace poco' : null);
    return { ...x, valido: razon === null, razon: razon ?? undefined, nota: notaDe(x), total: totalDe(x, cfg, notaDe) };
  });
  const validos = todos.filter((x) => x.valido).sort((a, b) => {
    if (a.total != null && b.total != null) return b.total - a.total;
    if (a.total != null) return -1;
    if (b.total != null) return 1;
    return bonus(b, cfg) - bonus(a, cfg);
  });
  return [...validos, ...todos.filter((x) => !x.valido)];
}

const PRESUPUESTO_NODOS = 400_000;

// Mejor combinación de un grupo por curso pendiente, sin choques entre sí ni con `fijos`, ignorando el cupo de hoy.
// Gana quien incluye más cursos; luego quien incluye los de mayor prioridad (orden de `pendientes`); luego la suma de notas.
export function mejorCombinacion(
  pendientes: string[],
  grupos: Map<string, Grupo[]>,
  fijos: Sesion[],
  cfg: Config,
  notaDe: NotaDe,
  maximo = pendientes.length, // cuántos cursos como máximo entran en la combinación (el resto de cupos de matrícula)
): Map<string, Grupo> {
  const n = pendientes.length;
  const valor = (x: Grupo) => totalDe(x, cfg, notaDe) ?? bonus(x, cfg);
  // los mejores grupos primero: si el tope de nodos corta la búsqueda, lo hallado hasta ahí ya es bueno
  const opciones = pendientes.map((m) =>
    (grupos.get(m) ?? []).filter((x) => razonEstatica(x, [{ materia: 'fijo', sesiones: fijos }], cfg) === null).sort((a, b) => valor(b) - valor(a)),
  );
  const sel: (Grupo | null)[] = Array(n).fill(null);
  const mejor = { k: [-1, 0, 0], sel: [...sel] };
  // shortcut: tope de nodos para que 8+ cursos con muchos grupos no cuelguen la página; devuelve la mejor combinación
  // hallada hasta ahí (se explora primero incluir cursos), súbelo o pasa a programación dinámica si hiciera falta exactitud.
  let nodos = 0;
  const dfs = (i: number, ocupadas: Sesion[], cuenta: number, mascara: number, suma: number): void => {
    if (nodos++ > PRESUPUESTO_NODOS && mejor.k[0] >= 0) return;
    if (i === n) {
      const [c, m, s] = mejor.k as [number, number, number];
      if (cuenta > c || (cuenta === c && (mascara > m || (mascara === m && suma > s + 1e-9)))) {
        mejor.k = [cuenta, mascara, suma];
        mejor.sel = [...sel];
      }
      return;
    }
    for (const x of cuenta < maximo ? opciones[i]! : []) {
      if (chocan(x.sesiones, ocupadas)) continue;
      sel[i] = x;
      dfs(i + 1, ocupadas.concat(x.sesiones), cuenta + 1, mascara + 2 ** (n - 1 - i), suma + valor(x));
    }
    sel[i] = null;
    dfs(i + 1, ocupadas, cuenta, mascara, suma);
  };
  dfs(0, [], 0, 0, 0);
  const out = new Map<string, Grupo>();
  mejor.sel.forEach((x, i) => x && out.set(pendientes[i]!, x));
  return out;
}

const describir = (e: Evaluado): string =>
  `${e.materia} grupo ${e.grupo}` +
  (e.nota.nota != null ? `: nota ${e.nota.nota.toFixed(1)} (${e.nota.resenas} reseñas)` : ': sin nota') +
  (e.profesores.length ? `, ${e.profesores.join(' y ')}` : '');

// Devuelve como máximo UNA acción: agregar (asegurar) y, si no hay nada que agregar, cambiar (mejorar).
// Nunca elimina matrículas.
export function decidir(
  cursos: CursoMat[],
  grupos: Map<string, Grupo[]>,
  cfg: Config,
  notaDe: NotaDe,
  excluir: Set<string> = new Set(),
): Accion | null {
  const matriculados = cursos.filter((c) => c.grupoActual > 0);
  const holgura = cfg.maxCursos - matriculados.length;

  if (holgura > 0) {
    const fijos = matriculadas(cursos, grupos).flatMap((x) => x.sesiones);
    const pendientes = cfg.cursos
      .map((c) => c.materia)
      .filter((m) => cursos.some((c) => c.materia === m && c.grupoActual === 0))
      .filter((m) => (grupos.get(m) ?? []).some((x) => razonEstatica(x, [{ materia: 'fijo', sesiones: fijos }], cfg) === null));
    const combo = mejorCombinacion(pendientes, grupos, fijos, cfg, notaDe, holgura);
    for (const m of pendientes) {
      if (!combo.has(m)) continue; // queda fuera de la mejor combinación: no se toma
      const reservadas = [...combo].filter(([k]) => k !== m).flatMap(([, x]) => x.sesiones);
      const mejor = evaluar(m, grupos, cursos, cfg, notaDe, excluir).find((e) => e.valido && !chocan(e.sesiones, reservadas));
      if (mejor) return { tipo: 'agregar', materia: m, grupo: mejor.grupo, motivo: describir(mejor) };
    }
  }

  let accion: Accion | null = null;
  let mayor = 0;
  for (const c of matriculados) {
    if (!cfg.cursos.some((x) => x.materia === c.materia)) continue;
    const actual = grupos.get(c.materia)?.find((x) => x.grupo === c.grupoActual);
    if (!actual) continue;
    const na = notaDe(actual);
    const ta = totalDe(actual, cfg, notaDe);
    if (ta == null || na.resenas < cfg.minResenas) continue;
    const nuevo = evaluar(c.materia, grupos, cursos, cfg, notaDe, excluir).find(
      (e) => e.valido && e.grupo !== c.grupoActual && e.total != null && e.nota.resenas >= cfg.minResenas,
    );
    if (!nuevo) continue;
    const mejora = nuevo.total! - ta;
    if (mejora >= cfg.umbralCambio - 1e-9 && mejora > mayor) {
      mayor = mejora;
      accion = {
        tipo: 'cambiar',
        materia: c.materia,
        de: c.grupoActual,
        a: nuevo.grupo,
        motivo: `${describir(nuevo)}; mejora de ${ta.toFixed(1)} a ${nuevo.total!.toFixed(1)} (+${mejora.toFixed(1)})`,
      };
    }
  }
  return accion;
}
