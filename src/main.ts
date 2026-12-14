import { join } from 'node:path';
import { crearBot } from './bot.ts';
import { guardarConfig, leerConfig } from './config.ts';
import { leerCredenciales } from './credenciales.ts';
import { notaDeGrupo } from './decision.ts';
import type { Grupo } from './decision.ts';
import { iniciarSesion } from './matricula.ts';
import { avisar, mantenerDespierto } from './notificar.ts';
import { cargarPlanes } from './planes.ts';
import type { Plan } from './planes.ts';
import { crearPreparar } from './preparar.ts';
import { CacheProfes, cargarListas, crearIndice, descargarTexto, notaDeCurso } from './profes.ts';
import type { Nota, ProfeMP } from './profes.ts';
import { DATA, RAIZ } from './rutas.ts';
import { crearServidor, escuchar } from './servidor.ts';
import { abrirTecDigital } from './tecdigital.ts';

const rutaCfg = join(DATA, 'config.json');
let cfg = await leerConfig(rutaCfg);
const dirPlanes = join(RAIZ, 'planes');
let planes: Plan[] = await cargarPlanes(dirPlanes);

// Índice de MisProfesores: se carga en segundo plano; mientras tanto los grupos salen "sin nota".
let buscar: (nombre: string) => ProfeMP | null = () => null;
const memo = new Map<string, ProfeMP | null>();
cargarListas(join(DATA, 'mp-escuelas.json'), descargarTexto)
  .then((listas) => {
    buscar = crearIndice(listas);
    memo.clear();
    console.log(`MisProfesores: ${listas.flat().length} profesores en el índice.`);
  })
  .catch((e: Error) => console.warn(`MisProfesores no disponible (${e.message}). Los grupos saldrán sin nota.`));
const cache = new CacheProfes(join(DATA, 'profes.json'), descargarTexto);

const nombreDe = (materia: string) => planes.flatMap((p) => p.cursos).find((c) => c.codigo === materia)?.nombre ?? materia;
const profe = (nombre: string): ProfeMP | null => {
  if (!memo.has(nombre)) memo.set(nombre, buscar(nombre));
  return memo.get(nombre)!;
};
const notaProfe =
  (materia: string) =>
  (nombre: string): Nota => {
    const p = profe(nombre);
    if (!p) return { nota: null, resenas: 0 };
    const resenas = cache.obtener(p);
    if (!resenas) cache.encolar(p); // se descargan en segundo plano; mientras tanto vale la nota general
    const curso = { codigo: materia, nombre: nombreDe(materia), alias: cfg.cursos.find((c) => c.materia === materia)?.alias ?? [] };
    return notaDeCurso(p, resenas, curso, cfg.minResenasCurso, new Date().getFullYear() - cfg.aniosResenas + 1);
  };
const notaDe = (g: Grupo): Nota => notaDeGrupo(g.profesores, notaProfe(g.materia));

const preparar = crearPreparar({
  abrirTD: abrirTecDigital,
  cfg: () => cfg,
  notaDe,
  nombreDe,
  rutaGuia: join(DATA, 'guia.json'),
  dirPlanes,
  recargarPlanes: async () => {
    planes = await cargarPlanes(dirPlanes);
  },
});

const bot = crearBot({
  abrirSesion: async () => iniciarSesion(await leerCredenciales()),
  cfg: () => cfg,
  notaDe,
  avisar,
  mantenerDespierto,
});
const server = crearServidor({
  ui: join(RAIZ, 'ui'),
  planes: () => planes,
  leerCfg: () => cfg,
  guardarCfg: async (c) => {
    await guardarConfig(rutaCfg, c);
    cfg = c;
  },
  bot,
  preparar,
});
const puerto = await escuchar(server, Number(process.env.PUERTO) || 4317);
console.log(`Bot de matrícula TEC listo: http://127.0.0.1:${puerto}`);
console.log(cfg.simulacion ? 'Modo simulación: el bot decide y avisa, pero no matricula.' : 'ATENCIÓN: la simulación está apagada; al iniciar, el bot matricula de verdad.');

const salir = () => {
  bot.detener();
  void preparar.cerrar();
  server.close();
  setTimeout(() => process.exit(0), 300);
};
process.on('SIGINT', salir);
process.on('SIGTERM', salir);
