import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ErrorConfig, validarConfig } from './config.ts';
import type { Estado } from './bot.ts';
import type { Config } from './decision.ts';
import type { Plan } from './planes.ts';
import { ErrorPreparar } from './preparar.ts';
import type { Preparar } from './preparar.ts';
import { SesionTecDigital } from './tecdigital.ts';

export type Deps = {
  ui: string; // carpeta con index.html, app.css y app.js
  planes: () => Plan[];
  leerCfg: () => Config;
  guardarCfg: (c: Config) => Promise<void> | void;
  bot: { estado(): Estado; iniciar(): void; detener(): void; permitirAcciones(): void };
  preparar?: Preparar; // TEC Digital: guía de horarios, horario ideal e importar planes
};

const LIMITE_CUERPO = 256 * 1024;
const ESTATICOS: Record<string, [string, string]> = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.css': ['app.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
};
const CABECERAS = {
  'content-security-policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'x-content-type-options': 'nosniff',
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
};

class ErrorHttp extends Error {
  status: number;
  extra: object;
  constructor(status: number, mensaje: string, extra: object = {}) {
    super(mensaje);
    this.status = status;
    this.extra = extra;
  }
}

function responder(res: ServerResponse, status: number, cuerpo: unknown): void {
  const texto = JSON.stringify(cuerpo);
  res.writeHead(status, { ...CABECERAS, 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(texto) });
  res.end(texto);
}

async function leerJson(req: IncomingMessage): Promise<unknown> {
  let total = 0;
  const partes: Buffer[] = [];
  for await (const p of req as AsyncIterable<Buffer>) {
    total += p.length;
    if (total <= LIMITE_CUERPO) partes.push(p); // se sigue leyendo para poder contestar 413 sin cortar la conexión
  }
  if (total > LIMITE_CUERPO) throw new ErrorHttp(413, 'Cuerpo demasiado grande');
  try {
    return JSON.parse(Buffer.concat(partes).toString('utf8'));
  } catch {
    throw new ErrorHttp(400, 'JSON inválido');
  }
}

const booleano = (v: unknown, campo: string): boolean => {
  if (typeof v !== 'boolean') throw new ErrorHttp(400, `${campo} debe ser verdadero o falso`, { campo });
  return v;
};

export function crearServidor(deps: Deps): Server {
  async function manejar(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const host = req.headers.host ?? '';
    // Solo se atiende como servidor local: un Host ajeno es un intento de DNS rebinding.
    if (!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)) throw new ErrorHttp(421, 'Host no permitido');
    const metodo = req.method ?? 'GET';
    const ruta = new URL(req.url ?? '/', 'http://local').pathname;

    if (metodo === 'GET' && ESTATICOS[ruta]) {
      const [archivo, tipo] = ESTATICOS[ruta];
      const cuerpo = await readFile(join(deps.ui, archivo));
      res.writeHead(200, { ...CABECERAS, 'content-type': tipo, 'content-length': cuerpo.length });
      res.end(cuerpo);
      return;
    }
    if (!ruta.startsWith('/api/')) throw new ErrorHttp(404, 'No encontrado');

    if (metodo !== 'GET') {
      // Una página de otro sitio no puede mandar application/json ni un Origin igual al nuestro.
      const origen = req.headers.origin;
      if (origen && origen !== `http://${host}`) throw new ErrorHttp(403, 'Origen no permitido');
      if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) throw new ErrorHttp(415, 'Se espera application/json');
    }

    if (metodo === 'GET' && ruta === '/api/planes') return responder(res, 200, deps.planes());
    if (metodo === 'GET' && ruta === '/api/config') return responder(res, 200, deps.leerCfg());
    if (metodo === 'GET' && ruta === '/api/estado') {
      return responder(res, 200, { ...deps.bot.estado(), simulacion: deps.leerCfg().simulacion, ahora: new Date().toISOString() });
    }
    if (metodo === 'PUT' && ruta === '/api/config') {
      const nueva = validarConfig(await leerJson(req));
      await deps.guardarCfg(nueva);
      return responder(res, 200, nueva);
    }
    if (metodo === 'POST' && ruta === '/api/bot') {
      const { activo } = (await leerJson(req)) as { activo?: unknown };
      if (booleano(activo, 'activo')) deps.bot.iniciar();
      else deps.bot.detener();
      return responder(res, 200, deps.bot.estado());
    }
    if (metodo === 'POST' && ruta === '/api/simulacion') {
      const { activa } = (await leerJson(req)) as { activa?: unknown };
      const sim = booleano(activa, 'activa');
      await deps.guardarCfg({ ...deps.leerCfg(), simulacion: sim });
      if (!sim) deps.bot.permitirAcciones(); // el usuario confirmó que el bot matricule de verdad
      return responder(res, 200, { simulacion: sim });
    }

    const prep = deps.preparar;
    if (prep) {
      const consulta = new URL(req.url ?? '/', 'http://local').searchParams;
      if (metodo === 'POST' && ruta === '/api/tecdigital/abrir') {
        await prep.abrir();
        return responder(res, 200, await prep.estado());
      }
      if (metodo === 'GET' && ruta === '/api/tecdigital/estado') return responder(res, 200, await prep.estado());
      if (metodo === 'GET' && ruta === '/api/tecdigital/periodos') return responder(res, 200, await prep.periodos());
      if (metodo === 'GET' && ruta === '/api/tecdigital/escuelas') return responder(res, 200, await prep.escuelas());
      if (metodo === 'GET' && ruta === '/api/tecdigital/planes') return responder(res, 200, await prep.planesDe(consulta.get('escuela') ?? ''));
      if (metodo === 'POST' && ruta === '/api/guia') {
        const { periodo } = (await leerJson(req)) as { periodo?: unknown };
        prep.cargarGuia(String(periodo ?? ''));
        return responder(res, 202, prep.guiaEstado());
      }
      if (metodo === 'GET' && ruta === '/api/ideal') return responder(res, 200, prep.ideal());
      if (metodo === 'POST' && ruta === '/api/planes/importar') {
        const { escuela, plan } = (await leerJson(req)) as { escuela?: unknown; plan?: unknown };
        return responder(res, 200, await prep.importar(String(escuela ?? ''), String(plan ?? '')));
      }
    }
    throw new ErrorHttp(404, 'No encontrado');
  }

  return createServer((req, res) => {
    manejar(req, res).catch((e: unknown) => {
      if (res.headersSent) return void res.end();
      if (e instanceof ErrorHttp) return responder(res, e.status, { error: e.message, ...e.extra });
      if (e instanceof ErrorConfig) return responder(res, 400, { error: e.message, campo: e.campo });
      if (e instanceof ErrorPreparar || e instanceof SesionTecDigital) return responder(res, 409, { error: e.message });
      responder(res, 500, { error: 'Error interno' });
    });
  });
}

export function escuchar(server: Server, puerto = 4317): Promise<number> {
  return new Promise((ok, mal) => {
    server.once('error', (e: NodeJS.ErrnoException) => mal(e.code === 'EADDRINUSE' ? new Error(`El puerto ${puerto} está ocupado: ¿ya hay un bot abierto?`) : e));
    server.listen(puerto, '127.0.0.1', () => ok((server.address() as AddressInfo).port));
  });
}
