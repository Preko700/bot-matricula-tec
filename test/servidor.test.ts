import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { crearServidor, escuchar } from '../src/servidor.ts';
import { CONFIG_POR_DEFECTO, validarConfig } from '../src/config.ts';
import { cargarPlanes } from '../src/planes.ts';
import { estadoDemo } from './demo.ts';
import { ErrorPreparar } from '../src/preparar.ts';
import type { Preparar } from '../src/preparar.ts';
import { SesionTecDigital } from '../src/tecdigital.ts';
import type { Config } from '../src/decision.ts';

async function arrancar(preparar?: Partial<Preparar>) {
  let cfg: Config = structuredClone(CONFIG_POR_DEFECTO);
  const llamadas: string[] = [];
  const guardados: Config[] = [];
  const planes = await cargarPlanes('planes');
  const server = crearServidor({
    ui: 'ui',
    planes: () => planes,
    leerCfg: () => cfg,
    guardarCfg: async (c) => {
      cfg = c;
      guardados.push(c);
    },
    bot: {
      estado: () => estadoDemo(),
      iniciar: () => llamadas.push('iniciar'),
      detener: () => llamadas.push('detener'),
      permitirAcciones: () => llamadas.push('permitirAcciones'),
    },
    preparar: preparar as Preparar | undefined,
  });
  const puerto = await escuchar(server, 0);
  const url = `http://127.0.0.1:${puerto}`;
  return { server, url, puerto, llamadas, guardados, cfg: () => cfg, cerrar: () => new Promise<void>((ok) => { server.closeAllConnections(); server.close(() => ok()); }) };
}
const json = (url: string, init: RequestInit = {}) => fetch(url, { ...init, headers: { 'content-type': 'application/json', ...(init.headers as object) } });

// fetch no deja controlar Host/Origin con comodidad: para esas pruebas se usa http.request.
function crudo(puerto: number, o: { metodo?: string; ruta?: string; headers?: Record<string, string>; cuerpo?: string }): Promise<{ status: number; texto: string }> {
  return new Promise((ok, mal) => {
    const req = request({ host: '127.0.0.1', port: puerto, method: o.metodo ?? 'GET', path: o.ruta ?? '/api/estado', headers: o.headers }, (res) => {
      let texto = '';
      res.on('data', (d) => (texto += d));
      res.on('end', () => ok({ status: res.statusCode!, texto }));
    });
    req.on('error', mal);
    req.end(o.cuerpo);
  });
}

test('escucha solo en 127.0.0.1', async () => {
  const s = await arrancar();
  try {
    assert.equal((s.server.address() as AddressInfo).address, '127.0.0.1');
  } finally {
    await s.cerrar();
  }
});

test('GET /api/planes devuelve los planes cargados', async () => {
  const s = await arrancar();
  try {
    const planes = (await (await fetch(`${s.url}/api/planes`)).json()) as { codigo: string }[];
    assert.deepEqual(planes.map((p) => p.codigo).sort(), ['1320', '2103', '710']);
  } finally {
    await s.cerrar();
  }
});

test('PUT /api/config valida, persiste y GET devuelve lo mismo', async () => {
  const s = await arrancar();
  try {
    const nueva = validarConfig({ ...CONFIG_POR_DEFECTO, maxCursos: 4, cursos: [{ materia: 'MA1103', alias: ['calculo'] }] });
    const r = await json(`${s.url}/api/config`, { method: 'PUT', body: JSON.stringify(nueva) });
    assert.equal(r.status, 200);
    assert.deepEqual(await (await fetch(`${s.url}/api/config`)).json(), nueva);
    assert.equal(s.guardados.length, 1);
  } finally {
    await s.cerrar();
  }
});

test('PUT /api/config inválida => 400 con el campo y no cambia nada', async () => {
  const s = await arrancar();
  try {
    const r = await json(`${s.url}/api/config`, { method: 'PUT', body: JSON.stringify({ ...CONFIG_POR_DEFECTO, intervaloSeg: 30 }) });
    assert.equal(r.status, 400);
    const cuerpo = (await r.json()) as { campo: string; error: string };
    assert.equal(cuerpo.campo, 'intervaloSeg');
    assert.match(cuerpo.error, /60/);
    assert.equal(s.guardados.length, 0);
  } finally {
    await s.cerrar();
  }
});

test('PUT con JSON roto => 400', async () => {
  const s = await arrancar();
  try {
    assert.equal((await json(`${s.url}/api/config`, { method: 'PUT', body: '{roto' })).status, 400);
  } finally {
    await s.cerrar();
  }
});

test('GET /api/estado incluye simulación y hora, y nunca la clave', async () => {
  const s = await arrancar();
  try {
    const texto = await (await fetch(`${s.url}/api/estado`)).text();
    const e = JSON.parse(texto) as { simulacion: boolean; ahora: string; fase: string };
    assert.equal(e.simulacion, true);
    assert.equal(e.fase, 'vigilando');
    assert.ok(Date.parse(e.ahora) > 0);
    assert.equal(/clave|contrase|password/i.test(texto), false);
  } finally {
    await s.cerrar();
  }
});

test('POST /api/bot inicia y detiene', async () => {
  const s = await arrancar();
  try {
    assert.equal((await json(`${s.url}/api/bot`, { method: 'POST', body: JSON.stringify({ activo: true }) })).status, 200);
    assert.equal((await json(`${s.url}/api/bot`, { method: 'POST', body: JSON.stringify({ activo: false }) })).status, 200);
    assert.equal((await json(`${s.url}/api/bot`, { method: 'POST', body: JSON.stringify({ activo: 'si' }) })).status, 400);
    assert.deepEqual(s.llamadas, ['iniciar', 'detener']);
  } finally {
    await s.cerrar();
  }
});

test('POST /api/simulacion guarda el modo y, al apagarla, libera la simulación forzada', async () => {
  const s = await arrancar();
  try {
    await json(`${s.url}/api/simulacion`, { method: 'POST', body: JSON.stringify({ activa: false }) });
    assert.equal(s.cfg().simulacion, false);
    assert.ok(s.llamadas.includes('permitirAcciones'));
    await json(`${s.url}/api/simulacion`, { method: 'POST', body: JSON.stringify({ activa: true }) });
    assert.equal(s.cfg().simulacion, true);
  } finally {
    await s.cerrar();
  }
});

test('rechaza un Host que no es local (DNS rebinding)', async () => {
  const s = await arrancar();
  try {
    assert.equal((await crudo(s.puerto, { headers: { Host: 'evil.example' } })).status, 421);
    assert.equal((await crudo(s.puerto, { headers: { Host: `localhost:${s.puerto}` } })).status, 200);
  } finally {
    await s.cerrar();
  }
});

test('rechaza escrituras con Origin de otra página', async () => {
  const s = await arrancar();
  try {
    const r = await crudo(s.puerto, {
      metodo: 'POST', ruta: '/api/simulacion', cuerpo: JSON.stringify({ activa: false }),
      headers: { 'content-type': 'application/json', Origin: 'https://evil.example' },
    });
    assert.equal(r.status, 403);
    assert.equal(s.cfg().simulacion, true);
  } finally {
    await s.cerrar();
  }
});

test('rechaza escrituras que no son application/json (formularios entre sitios)', async () => {
  const s = await arrancar();
  try {
    const r = await crudo(s.puerto, { metodo: 'POST', ruta: '/api/simulacion', cuerpo: '{"activa":false}', headers: { 'content-type': 'text/plain' } });
    assert.equal(r.status, 415);
    assert.equal(s.cfg().simulacion, true);
  } finally {
    await s.cerrar();
  }
});

test('un cuerpo enorme => 413', async () => {
  const s = await arrancar();
  try {
    const r = await crudo(s.puerto, { metodo: 'PUT', ruta: '/api/config', cuerpo: 'x'.repeat(400_000), headers: { 'content-type': 'application/json' } });
    assert.equal(r.status, 413);
  } finally {
    await s.cerrar();
  }
});

test('sirve la interfaz con CSP y solo los archivos permitidos', async () => {
  const s = await arrancar();
  try {
    const raiz = await fetch(`${s.url}/`);
    assert.equal(raiz.status, 200);
    assert.match(await raiz.text(), /<html lang="es"/);
    assert.match(raiz.headers.get('content-security-policy') ?? '', /default-src 'self'/);
    assert.equal(raiz.headers.get('x-content-type-options'), 'nosniff');
    assert.equal((await fetch(`${s.url}/app.js`)).status, 200);
    assert.equal((await fetch(`${s.url}/app.css`)).status, 200);
    assert.equal((await crudo(s.puerto, { ruta: '/..%2fpackage.json' })).status, 404);
    assert.equal((await crudo(s.puerto, { ruta: '/package.json' })).status, 404);
    assert.equal((await crudo(s.puerto, { ruta: '/api/no-existe' })).status, 404);
  } finally {
    await s.cerrar();
  }
});

// --- TEC Digital: guía de horarios, horario ideal e importar planes ---
const guiaLista = { fase: 'lista' as const, periodo: '2027_S_1', hecho: 3, total: 3, grupos: 10, fallidas: [] };
function prepFalso() {
  const llamadas: string[] = [];
  const prep: Partial<Preparar> = {
    abrir: async () => void llamadas.push('abrir'),
    estado: async () => ({ abierto: true, listo: true, guia: guiaLista }),
    periodos: async () => [{ key: '2027_S_1', nombre: '2027 - Semestre 1' }],
    escuelas: async () => [{ valor: 'MI', nombre: 'Escuela De Ingenieria Electromecanica' }],
    planesDe: async (escuela: string) => (llamadas.push(`planes:${escuela}`), [{ codigo: '1320', nombre: 'Bachillerato' }]),
    cargarGuia: (periodo: string) => {
      if (periodo === 'ocupado') throw new ErrorPreparar('Ya hay una descarga en curso.');
      llamadas.push(`guia:${periodo}`);
    },
    guiaEstado: () => guiaLista,
    ideal: () => {
      throw new ErrorPreparar('Primero carga la guía de horarios.');
    },
    importar: async (escuela: string, plan: string) => {
      if (plan === 'vencida') throw new SesionTecDigital('La sesión de TEC Digital venció');
      llamadas.push(`importar:${escuela}:${plan}`);
      return { codigo: plan, nombre: 'Plan', cursos: [] };
    },
  };
  return { prep, llamadas };
}

test('TEC Digital: abrir, estado, periodos, escuelas y planes', async () => {
  const { prep, llamadas } = prepFalso();
  const s = await arrancar(prep);
  try {
    assert.deepEqual(await (await json(`${s.url}/api/tecdigital/abrir`, { method: 'POST', body: '{}' })).json(), { abierto: true, listo: true, guia: guiaLista });
    assert.deepEqual(await (await fetch(`${s.url}/api/tecdigital/periodos`)).json(), [{ key: '2027_S_1', nombre: '2027 - Semestre 1' }]);
    assert.equal(((await (await fetch(`${s.url}/api/tecdigital/escuelas`)).json()) as unknown[]).length, 1);
    await fetch(`${s.url}/api/tecdigital/planes?escuela=MI`);
    assert.deepEqual(llamadas, ['abrir', 'planes:MI']);
  } finally {
    await s.cerrar();
  }
});

test('POST /api/guia arranca la descarga (202); un error de uso sale como 409 con el mensaje', async () => {
  const { prep, llamadas } = prepFalso();
  const s = await arrancar(prep);
  try {
    const ok = await json(`${s.url}/api/guia`, { method: 'POST', body: JSON.stringify({ periodo: '2027_S_1' }) });
    assert.equal(ok.status, 202);
    assert.deepEqual(llamadas, ['guia:2027_S_1']);
    const ocupado = await json(`${s.url}/api/guia`, { method: 'POST', body: JSON.stringify({ periodo: 'ocupado' }) });
    assert.equal(ocupado.status, 409);
    assert.match(((await ocupado.json()) as { error: string }).error, /en curso/);
  } finally {
    await s.cerrar();
  }
});

test('GET /api/ideal sin guía => 409 con el mensaje (no 500)', async () => {
  const s = await arrancar(prepFalso().prep);
  try {
    const r = await fetch(`${s.url}/api/ideal`);
    assert.equal(r.status, 409);
    assert.match(((await r.json()) as { error: string }).error, /guía de horarios/);
  } finally {
    await s.cerrar();
  }
});

test('importar un plan: éxito y sesión de TEC Digital vencida (409)', async () => {
  const { prep, llamadas } = prepFalso();
  const s = await arrancar(prep);
  try {
    const ok = await json(`${s.url}/api/planes/importar`, { method: 'POST', body: JSON.stringify({ escuela: 'MI', plan: '1320' }) });
    assert.equal(ok.status, 200);
    assert.deepEqual(llamadas, ['importar:MI:1320']);
    const vencida = await json(`${s.url}/api/planes/importar`, { method: 'POST', body: JSON.stringify({ escuela: 'MI', plan: 'vencida' }) });
    assert.equal(vencida.status, 409);
  } finally {
    await s.cerrar();
  }
});

test('las rutas de TEC Digital no existen si no se configuró preparar', async () => {
  const s = await arrancar();
  try {
    assert.equal((await fetch(`${s.url}/api/ideal`)).status, 404);
    assert.equal((await json(`${s.url}/api/guia`, { method: 'POST', body: '{}' })).status, 404);
  } finally {
    await s.cerrar();
  }
});

test('las escrituras de TEC Digital también rechazan otro Origin', async () => {
  const s = await arrancar(prepFalso().prep);
  try {
    const r = await crudo(s.puerto, { metodo: 'POST', ruta: '/api/planes/importar', cuerpo: '{}', headers: { 'content-type': 'application/json', Origin: 'https://evil.example' } });
    assert.equal(r.status, 403);
  } finally {
    await s.cerrar();
  }
});
