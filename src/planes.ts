import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export type CursoPlan = {
  codigo: string;
  nombre: string;
  semestre: number;
  creditos: number;
  requisitos: string[];
  correquisitos: string[];
};
export type Plan = { codigo: string; nombre: string; cursos: CursoPlan[] };

export async function cargarPlanes(dir: string): Promise<Plan[]> {
  const archivos = (await readdir(dir)).filter((f) => f.endsWith('.json')).sort();
  const planes: Plan[] = [];
  for (const f of archivos) {
    try {
      planes.push(JSON.parse(await readFile(join(dir, f), 'utf8')) as Plan);
    } catch (e) {
      throw new Error(`Plan inválido en ${f}: ${(e as Error).message}`);
    }
  }
  return planes;
}
