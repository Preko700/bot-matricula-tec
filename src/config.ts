import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Config } from './decision.ts';
import type { Dia } from './horario.ts';

export const SEDE = 'CAMPUS TECNOLOGICO CENTRAL CARTAGO';

export const CONFIG_POR_DEFECTO: Config = {
  simulacion: true,
  intervaloSeg: 90,
  intervaloCitaSeg: 10,
  maxCursos: 3,
  sede: SEDE,
  umbralCambio: 1.5,
  minResenas: 5,
  minResenasCurso: 3,
  aniosResenas: 5,
  pesoHorario: 1,
  planes: ['2103'],
  cursos: [],
  horario: {},
};

export class ErrorConfig extends Error {
  campo: string;
  constructor(campo: string, mensaje: string) {
    super(mensaje);
    this.campo = campo;
  }
}

const DIAS: Dia[] = ['L', 'K', 'M', 'J', 'V', 'S'];

function numero(x: Record<string, unknown>, campo: string, min: number, max: number, entero = false): number {
  const v = x[campo];
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max || (entero && !Number.isInteger(v))) {
    throw new ErrorConfig(campo, `${campo} debe ser un número${entero ? ' entero' : ''} entre ${min} y ${max}`);
  }
  return v;
}

// Valida y normaliza. Lanza ErrorConfig con el campo que falló (la interfaz lo muestra junto al campo).
export function validarConfig(entrada: unknown): Config {
  if (!entrada || typeof entrada !== 'object' || Array.isArray(entrada)) throw new ErrorConfig('config', 'La configuración debe ser un objeto');
  const x = entrada as Record<string, unknown>;
  if (typeof x.simulacion !== 'boolean') throw new ErrorConfig('simulacion', 'simulacion debe ser verdadero o falso');
  if (x.sede !== SEDE) throw new ErrorConfig('sede', `Solo se permite la sede ${SEDE}`);
  const planes = x.planes;
  if (!Array.isArray(planes) || planes.some((p) => typeof p !== 'string')) throw new ErrorConfig('planes', 'planes debe ser una lista de códigos');

  if (!Array.isArray(x.cursos)) throw new ErrorConfig('cursos', 'cursos debe ser una lista');
  const vistos = new Set<string>();
  const cursos = (x.cursos as unknown[]).map((c) => {
    const o = c as { materia?: unknown; alias?: unknown };
    const materia = typeof o?.materia === 'string' ? o.materia.trim().toUpperCase() : '';
    if (!/^[A-Z0-9]{3,10}$/.test(materia)) throw new ErrorConfig('cursos', `Código de curso inválido: ${String(o?.materia)}`);
    if (vistos.has(materia)) throw new ErrorConfig('cursos', `El curso ${materia} está repetido`);
    vistos.add(materia);
    if (!Array.isArray(o.alias) || o.alias.some((a) => typeof a !== 'string')) throw new ErrorConfig('cursos', `Los alias de ${materia} deben ser textos`);
    return { materia, alias: (o.alias as string[]).map((a) => a.trim()).filter(Boolean) };
  });

  const h = x.horario;
  if (!h || typeof h !== 'object' || Array.isArray(h)) throw new ErrorConfig('horario', 'horario debe ser un objeto');
  const horario: Config['horario'] = {};
  for (const [dia, horas] of Object.entries(h as Record<string, unknown>)) {
    if (!DIAS.includes(dia as Dia) || !horas || typeof horas !== 'object') throw new ErrorConfig('horario', `Día inválido en el horario: ${dia}`);
    const celdas: Record<string, 'pref' | 'bloq'> = {};
    for (const [hora, valor] of Object.entries(horas as Record<string, unknown>)) {
      if (!/^(0[0-9]|1[0-9]|2[0-3])$/.test(hora) || (valor !== 'pref' && valor !== 'bloq')) {
        throw new ErrorConfig('horario', `Celda inválida en el horario: ${dia} ${hora}`);
      }
      celdas[hora] = valor;
    }
    horario[dia as Dia] = celdas;
  }

  return {
    simulacion: x.simulacion,
    intervaloSeg: numero(x, 'intervaloSeg', 60, 3600),
    intervaloCitaSeg: x.intervaloCitaSeg === undefined ? 10 : numero(x, 'intervaloCitaSeg', 5, 3600), // opcional: las config viejas no lo traen
    maxCursos: numero(x, 'maxCursos', 1, 10, true),
    sede: SEDE,
    umbralCambio: numero(x, 'umbralCambio', 0, 10),
    minResenas: numero(x, 'minResenas', 0, 1000, true),
    minResenasCurso: numero(x, 'minResenasCurso', 0, 1000, true),
    aniosResenas: numero(x, 'aniosResenas', 1, 30, true),
    pesoHorario: numero(x, 'pesoHorario', 0, 5),
    planes: planes as string[],
    cursos,
    horario,
  };
}

export async function guardarConfig(ruta: string, cfg: Config): Promise<void> {
  await mkdir(dirname(ruta), { recursive: true });
  await writeFile(ruta, JSON.stringify(cfg, null, 2));
}

export async function leerConfig(ruta: string): Promise<Config> {
  let texto: string;
  try {
    texto = await readFile(ruta, 'utf8');
  } catch {
    await guardarConfig(ruta, CONFIG_POR_DEFECTO);
    return structuredClone(CONFIG_POR_DEFECTO);
  }
  try {
    return validarConfig(JSON.parse(texto));
  } catch (e) {
    throw new Error(`No pude leer ${ruta}: ${(e as Error).message}. Corrígelo o bórralo para volver a los valores por defecto.`);
  }
}
