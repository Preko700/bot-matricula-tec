import { mejorCombinacion, razonEstatica } from './decision.ts';
import type { Config, Grupo } from './decision.ts';
import { fraccionPreferida } from './horario.ts';
import type { Nota } from './profes.ts';

export type GrupoIdeal = Grupo & { nota: Nota; total: number | null; enIdeal: boolean; razon?: string };
export type CursoIdeal = { materia: string; nombre: string; estado: string; grupos: GrupoIdeal[] };
export type Ideal = { cursos: CursoIdeal[]; ideal: GrupoIdeal[] };

// Con la guía de horarios (todos los grupos, con o sin cupo) arma el mejor horario posible para los cursos vigilados:
// sin choques, sin horas bloqueadas, hasta `maxCursos` cursos y respetando la prioridad.
export function calcularIdeal(guia: Grupo[], cfg: Config, nombreDe: (materia: string) => string, notaDe: (g: Grupo) => Nota): Ideal {
  const vigilados = cfg.cursos.map((c) => c.materia);
  const mapa = new Map<string, Grupo[]>(vigilados.map((m) => [m, guia.filter((x) => x.materia === m && x.sede === cfg.sede)]));
  const razon = (x: Grupo) => razonEstatica(x, [], cfg);
  const viables = vigilados.filter((m) => mapa.get(m)!.some((x) => razon(x) === null));
  const combo = mejorCombinacion(viables, mapa, [], cfg, notaDe, cfg.maxCursos);

  const estadoDe = (m: string): string => {
    if (!mapa.get(m)!.length) return 'sin grupos en la sede';
    if (!viables.includes(m)) return 'todos sus grupos caen en horas bloqueadas';
    if (combo.has(m)) return 'en el horario ideal';
    return combo.size >= cfg.maxCursos ? 'fuera del máximo de cursos' : 'choca con cursos de mayor prioridad';
  };
  const detallar = (x: Grupo): GrupoIdeal => {
    const nota = notaDe(x);
    return { ...x, nota, total: nota.nota == null ? null : nota.nota + cfg.pesoHorario * fraccionPreferida(x.sesiones, cfg.horario), enIdeal: combo.get(x.materia)?.grupo === x.grupo, razon: razon(x) ?? undefined };
  };

  const cursos = vigilados.map((m): CursoIdeal => ({
    materia: m,
    nombre: nombreDe(m),
    estado: estadoDe(m),
    grupos: mapa.get(m)!.map(detallar).sort((a, b) => (b.total ?? -1) - (a.total ?? -1)),
  }));
  return { cursos, ideal: [...combo.values()].map(detallar) };
}
