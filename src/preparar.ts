import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Config, Grupo } from './decision.ts';
import { calcularIdeal } from './ideal.ts';
import type { Ideal } from './ideal.ts';
import type { Plan } from './planes.ts';
import type { Nota } from './profes.ts';
import { descargarGuia, guardarPlan, listarPeriodos } from './tecdigital.ts';
import type { TecDigital } from './tecdigital.ts';

// Error con un mensaje pensado para mostrarse tal cual a la persona.
export class ErrorPreparar extends Error {}

export type GuiaEstado = { fase: 'sin guía' | 'descargando' | 'lista' | 'error'; periodo?: string; hecho: number; total: number; grupos: number; fallidas: string[]; error?: string; fecha?: string };
export type Preparar = ReturnType<typeof crearPreparar>;

type Deps = {
  abrirTD: () => Promise<TecDigital>;
  cfg: () => Config;
  notaDe: (g: Grupo) => Nota;
  nombreDe: (materia: string) => string;
  rutaGuia: string; // caché de la última guía descargada
  dirPlanes: string;
  recargarPlanes: () => Promise<void>;
  esperaMs?: number;
};

const CODIGO = /^[A-Za-z0-9_]{1,20}$/;
const valida = (v: string, que: string) => {
  if (!CODIGO.test(v)) throw new ErrorPreparar(`${que} inválido`);
  return v;
};

export function crearPreparar(deps: Deps) {
  let td: TecDigital | null = null;
  let guia: Grupo[] = [];
  let e: GuiaEstado = { fase: 'sin guía', hecho: 0, total: 0, grupos: 0, fallidas: [] };
  try {
    const c = JSON.parse(readFileSync(deps.rutaGuia, 'utf8')) as { periodo: string; fecha: string; grupos: Grupo[] };
    guia = c.grupos;
    e = { fase: 'lista', periodo: c.periodo, hecho: 0, total: 0, grupos: guia.length, fallidas: [], fecha: c.fecha };
  } catch {
    // sin guía guardada
  }
  const sesion = (): TecDigital => {
    if (!td) throw new ErrorPreparar('Abre TEC Digital primero e inicia sesión en la ventana que aparece.');
    return td;
  };

  return {
    async abrir(): Promise<void> {
      td ??= await deps.abrirTD();
    },
    async estado() {
      return { abierto: !!td, listo: td ? await td.listo().catch(() => false) : false, guia: { ...e } };
    },
    guiaEstado: (): GuiaEstado => ({ ...e }),
    async periodos() {
      return listarPeriodos(await sesion().pedir('ajax/combos/carga_periodos_tds_lib', {}));
    },
    cargarGuia(periodo: string): void {
      const conexion = sesion();
      valida(periodo, 'El periodo');
      if (e.fase === 'descargando') throw new ErrorPreparar('Ya hay una descarga en curso.');
      e = { fase: 'descargando', periodo, hecho: 0, total: 0, grupos: 0, fallidas: [] };
      void (async () => {
        try {
          const grupos = await descargarGuia(conexion.pedir, periodo, {
            sede: deps.cfg().sede,
            esperaMs: deps.esperaMs,
            progreso: (hecho, total) => (e = { ...e, hecho, total }),
            alFallar: (c) => e.fallidas.push(c),
          });
          guia = grupos;
          const fecha = new Date().toISOString();
          await mkdir(dirname(deps.rutaGuia), { recursive: true });
          await writeFile(deps.rutaGuia, JSON.stringify({ periodo, fecha, grupos }));
          e = { ...e, fase: 'lista', grupos: grupos.length, fecha };
        } catch (err) {
          e = { ...e, fase: 'error', error: err instanceof Error ? err.message : String(err) };
        }
      })();
    },
    ideal(): Ideal {
      if (!guia.length) throw new ErrorPreparar('Primero carga la guía de horarios.');
      return calcularIdeal(guia, deps.cfg(), deps.nombreDe, deps.notaDe);
    },
    async escuelas() {
      return sesion().escuelas();
    },
    async planesDe(escuela: string) {
      return sesion().planesDe(valida(escuela, 'La escuela'));
    },
    async importar(escuela: string, codigo: string): Promise<Plan> {
      const plan = await sesion().importarPlan(valida(escuela, 'La escuela'), valida(codigo, 'El plan'));
      await guardarPlan(deps.dirPlanes, plan);
      await deps.recargarPlanes();
      return plan;
    },
    async cerrar(): Promise<void> {
      await td?.cerrar().catch(() => {});
      td = null;
    },
  };
}
