import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { AxeBuilder } from '@axe-core/playwright';
import { crearServidor, escuchar } from '../src/servidor.ts';
import { CONFIG_POR_DEFECTO } from '../src/config.ts';
import { cargarPlanes } from '../src/planes.ts';
import { estadoDemo, prepDemo } from './demo.ts';
import type { Preparar } from '../src/preparar.ts';
import type { Plan } from '../src/planes.ts';
import type { Config } from '../src/decision.ts';
import type { Server } from 'node:http';

let server: Server;
let browser: Browser;
let url = '';
let cfg: Config;
let planesServidor: Plan[] = [];
let demo: ReturnType<typeof prepDemo>;
const llamadas: string[] = [];

const base = (): Config => ({
  ...structuredClone(CONFIG_POR_DEFECTO),
  planes: ['2103', '710', '1320'],
  cursos: [{ materia: 'CE1101', alias: [] }, { materia: 'CE1104', alias: ['intro'] }, { materia: 'MA1103', alias: [] }],
  horario: { L: { '07': 'pref' }, V: { '17': 'bloq' } },
});

before(async () => {
  cfg = base();
  planesServidor = await cargarPlanes('planes');
  demo = prepDemo(() => cfg, (plan) => planesServidor.push(plan));
  const preparar = new Proxy({}, { get: (_, k) => (demo.prep as Record<string | symbol, unknown>)[k] }) as Preparar;
  server = crearServidor({
    preparar,
    ui: 'ui',
    planes: () => planesServidor,
    leerCfg: () => cfg,
    guardarCfg: (c) => { cfg = c; },
    bot: { estado: () => estadoDemo(), iniciar: () => llamadas.push('iniciar'), detener: () => llamadas.push('detener'), permitirAcciones: () => llamadas.push('permitirAcciones') },
  });
  url = `http://127.0.0.1:${await escuchar(server, 0)}`;
  browser = await chromium.launch({ channel: 'chrome', headless: true });
});

after(async () => {
  await browser.close();
  server.closeAllConnections();
  server.close();
});

async function abrir(o: { tema?: 'light' | 'dark'; ancho?: number } = {}): Promise<Page> {
  cfg = base();
  llamadas.length = 0;
  planesServidor = await cargarPlanes('planes');
  demo = prepDemo(() => cfg, (plan) => planesServidor.push(plan));
  const ctx = await browser.newContext({ colorScheme: o.tema ?? 'light', viewport: { width: o.ancho ?? 1100, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(url);
  await page.waitForFunction(() => document.querySelector('#resumen')!.textContent !== 'Cargando…' && document.querySelectorAll('.celda').length > 0);
  return page;
}
const cerrar = (p: Page) => p.context().close();
const tab = (p: Page, nombre: string) => p.getByRole('tab', { name: nombre }).click();
const esperar = async (cond: () => boolean) => {
  for (let i = 0; i < 100 && !cond(); i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(cond(), 'la condición no se cumplió a tiempo');
};
const activo = (p: Page) => p.evaluate(() => ({ id: document.activeElement?.id ?? '', dia: (document.activeElement as HTMLElement | null)?.dataset?.dia, hora: (document.activeElement as HTMLElement | null)?.dataset?.hora, etiqueta: document.activeElement?.getAttribute('aria-label') ?? '' }));

async function axe(p: Page) {
  const r = await new AxeBuilder({ page: p }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
  return r.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
}


async function prepararCompleto(p: Page) {
  await tab(p, 'Preparar');
  await p.getByRole('button', { name: 'Abrir TEC Digital' }).click();
  await p.waitForFunction(() => /Sesión de TEC Digital lista/.test(document.querySelector('#td-estado')!.textContent ?? ''));
  await p.waitForFunction(() => document.querySelectorAll('#td-periodo option').length > 1);
  await p.getByRole('button', { name: 'Cargar guía de horarios' }).click();
  await p.waitForFunction(() => /Guía de 2027_S_1 lista/.test(document.querySelector('#guia-estado')!.textContent ?? ''), null, { timeout: 15_000 });
  await p.getByRole('button', { name: 'Calcular horario ideal' }).click();
  await p.locator('.calendario').waitFor();
}

for (const tema of ['light', 'dark'] as const) {
  test(`axe: sin violaciones en las 4 secciones, tema ${tema}`, async () => {
    const p = await abrir({ tema });
    try {
      for (const nombre of ['Planes y cursos', 'Preparar', 'Reglas', 'Estado']) {
        await tab(p, nombre);
        assert.deepEqual(await axe(p), [], `sección ${nombre}`);
      }
    } finally {
      await cerrar(p);
    }
  });

  test(`axe: Preparar con la guía y el horario ideal ya cargados, tema ${tema}`, async () => {
    const p = await abrir({ tema });
    try {
      await prepararCompleto(p);
      assert.deepEqual(await axe(p), []);
    } finally {
      await cerrar(p);
    }
  });

  test(`axe: sin violaciones con el diálogo abierto, tema ${tema}`, async () => {
    const p = await abrir({ tema });
    try {
      await tab(p, 'Estado');
      await p.locator('#chk-sim').click();
      await p.locator('#dlg-real[open]').waitFor();
      assert.deepEqual(await axe(p), []);
    } finally {
      await cerrar(p);
    }
  });
}

test('axe: también con el tema cambiado a mano con el botón', async () => {
  const p = await abrir({ tema: 'light' });
  try {
    await p.getByRole('button', { name: 'Tema oscuro' }).click();
    assert.equal(await p.locator('html').getAttribute('data-theme'), 'dark');
    for (const nombre of ['Planes y cursos', 'Preparar', 'Reglas', 'Estado']) {
      await tab(p, nombre);
      assert.deepEqual(await axe(p), [], `sección ${nombre}`);
    }
  } finally {
    await cerrar(p);
  }
});

test('el primer Tab llega al enlace "Saltar al contenido" y funciona', async () => {
  const p = await abrir();
  try {
    await p.keyboard.press('Tab');
    assert.equal(await p.evaluate(() => document.activeElement?.textContent), 'Saltar al contenido');
    await p.keyboard.press('Enter');
    assert.equal((await activo(p)).id, 'contenido');
  } finally {
    await cerrar(p);
  }
});

test('las pestañas se recorren con flechas, Inicio y Fin', async () => {
  const p = await abrir();
  try {
    await p.getByRole('tab', { name: 'Planes y cursos' }).focus();
    await p.keyboard.press('ArrowRight');
    assert.equal(await p.getByRole('tab', { name: 'Preparar' }).getAttribute('aria-selected'), 'true');
    assert.equal(await p.locator('#panel-preparar').isVisible(), true);
    await p.keyboard.press('ArrowRight');
    assert.equal(await p.getByRole('tab', { name: 'Reglas' }).getAttribute('aria-selected'), 'true');
    assert.equal(await p.locator('#panel-reglas').isVisible(), true);
    await p.keyboard.press('End');
    assert.equal((await activo(p)).id, 'tab-estado');
    await p.keyboard.press('ArrowRight'); // da la vuelta
    assert.equal((await activo(p)).id, 'tab-planes');
  } finally {
    await cerrar(p);
  }
});

test('cuadrícula de horario: Tab entra, flechas mueven, Espacio y Enter cambian el estado', async () => {
  const p = await abrir();
  try {
    await tab(p, 'Reglas');
    assert.equal(await p.locator('.celda[tabindex="0"]').count(), 1, 'un solo tab stop en la rejilla');
    const celda = p.getByRole('button', { name: /Lunes 08:00 a 09:00/ });
    await celda.focus();
    await p.keyboard.press('Space');
    assert.match((await celda.textContent())!, /Lunes 08:00 a 09:00: ✓ preferido/);
    await esperar(() => cfg.horario.L?.['08'] === 'pref');
    await p.keyboard.press('Enter');
    assert.match((await celda.textContent())!, /bloqueado/);
    await p.keyboard.press('Space');
    assert.match((await celda.textContent())!, /neutral/);
    await esperar(() => cfg.horario.L?.['08'] === undefined);

    await p.keyboard.press('ArrowRight');
    assert.deepEqual([(await activo(p)).dia, (await activo(p)).hora], ['K', '08']);
    await p.keyboard.press('ArrowDown');
    assert.deepEqual([(await activo(p)).dia, (await activo(p)).hora], ['K', '09']);
    await p.keyboard.press('End');
    assert.deepEqual([(await activo(p)).dia, (await activo(p)).hora], ['S', '09']);
    await p.keyboard.press('Home');
    assert.deepEqual([(await activo(p)).dia, (await activo(p)).hora], ['L', '09']);
    await p.keyboard.press('ArrowUp');
    await p.keyboard.press('ArrowUp');
    assert.deepEqual([(await activo(p)).dia, (await activo(p)).hora], ['L', '07']);
    await p.keyboard.press('ArrowUp'); // no se sale de la rejilla
    assert.deepEqual([(await activo(p)).dia, (await activo(p)).hora], ['L', '07']);
    assert.equal(await p.locator('.celda[tabindex="0"]').count(), 1);
  } finally {
    await cerrar(p);
  }
});

test('el estado de las celdas no depende solo del color: lleva texto', async () => {
  const p = await abrir();
  try {
    await tab(p, 'Reglas');
    assert.match((await p.locator('.celda[data-dia="L"][data-hora="07"]').textContent())!, /preferido/);
    assert.match((await p.locator('.celda[data-dia="V"][data-hora="17"]').textContent())!, /bloqueado/);
  } finally {
    await cerrar(p);
  }
});

test('aplicación rápida: bloquea un día completo y lo guarda', async () => {
  const p = await abrir();
  try {
    await tab(p, 'Reglas');
    await p.getByLabel('Día').selectOption('V');
    await p.getByLabel('Desde las').selectOption('07');
    await p.getByLabel('Hasta las').selectOption('09');
    await p.getByLabel('Marcar como').selectOption('bloq');
    await p.getByRole('button', { name: 'Aplicar' }).click();
    assert.match((await p.locator('.celda[data-dia="V"][data-hora="08"]').textContent())!, /bloqueado/);
    await esperar(() => cfg.horario.V?.['07'] === 'bloq' && cfg.horario.V?.['09'] === 'bloq' && cfg.horario.V?.['10'] === undefined);
    await p.waitForFunction(() => /Viernes/.test(document.querySelector('#anuncios')!.textContent ?? ''));
  } finally {
    await cerrar(p);
  }
});

test('subir prioridad anuncia la nueva posición y conserva el foco', async () => {
  const p = await abrir();
  try {
    const subir = p.getByRole('button', { name: 'Subir prioridad de CE1104' });
    await subir.click();
    await p.waitForFunction(() => /CE1104 ahora en la posición 1 de 3/.test(document.querySelector('#anuncios')!.textContent ?? ''));
    assert.equal((await activo(p)).etiqueta, 'Subir prioridad de CE1104');
    assert.equal(await p.locator('#prioridad li').first().getAttribute('data-materia'), 'CE1104');
    await esperar(() => cfg.cursos[0]?.materia === 'CE1104');
    // el primero ya no puede subir: queda marcado como desactivado y no hace nada
    assert.equal(await subir.getAttribute('aria-disabled'), 'true');
    await subir.click({ force: true });
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(cfg.cursos[0]?.materia, 'CE1104');
    assert.equal(cfg.cursos.length, 3);
  } finally {
    await cerrar(p);
  }
});

test('marcar y quitar cursos, y guardar alias', async () => {
  const p = await abrir();
  try {
    await p.locator('#plan').selectOption('2103');
    await p.locator('input[data-materia="CE1103"]').check();
    await esperar(() => cfg.cursos.some((c) => c.materia === 'CE1103'));
    await p.getByRole('button', { name: 'Quitar CE1101' }).click();
    await esperar(() => !cfg.cursos.some((c) => c.materia === 'CE1101'));
    await p.getByLabel('Alias de MA1103 en MisProfesores (separados por coma)').fill('calculo, cálculo 1');
    await p.keyboard.press('Tab');
    await esperar(() => cfg.cursos.find((c) => c.materia === 'MA1103')?.alias.join('|') === 'calculo|cálculo 1');
  } finally {
    await cerrar(p);
  }
});

test('un curso con correquisito ofrece agregar el par', async () => {
  const p = await abrir();
  try {
    await p.locator('#plan').selectOption('1320');
    await p.locator('input[data-materia="EE0304"]').check(); // laboratorio: correquisito de EE0303
    await esperar(() => cfg.cursos.some((c) => c.materia === 'EE0304'));
    const aviso = p.locator('#aviso-coreq');
    assert.match((await aviso.textContent())!, /EE0304 se matricula junto con EE0303/);
    await aviso.getByRole('button', { name: 'Agregar también EE0303' }).click();
    await esperar(() => cfg.cursos.some((c) => c.materia === 'EE0303'));
    assert.equal(await aviso.isHidden(), true);
  } finally {
    await cerrar(p);
  }
});

test('los cursos que no existen en esta matrícula se marcan con texto', async () => {
  const p = await abrir();
  try {
    // el estado de demostración solo trae MA1103 y FI1102: CE1101 no está disponible
    assert.match((await p.locator('#prioridad li[data-materia="CE1101"]').textContent())!, /No disponible en esta matrícula/);
  } finally {
    await cerrar(p);
  }
});

test('reglas: un valor inválido muestra el error junto al campo, marca aria-invalid y enfoca', async () => {
  const p = await abrir();
  try {
    await tab(p, 'Reglas');
    await p.getByLabel('Segundos entre revisiones de cupos').fill('30');
    await p.getByRole('button', { name: 'Guardar reglas' }).click();
    const error = p.locator('#err-intervaloSeg');
    await error.waitFor();
    assert.match((await error.textContent())!, /60/);
    const campo = p.locator('#cfg-intervaloSeg');
    assert.equal(await campo.getAttribute('aria-invalid'), 'true');
    assert.match((await campo.getAttribute('aria-describedby'))!, /err-intervaloSeg/);
    assert.equal((await activo(p)).id, 'cfg-intervaloSeg');
    assert.equal(cfg.intervaloSeg, 90, 'no se guardó nada');
    // corregirlo guarda y limpia el error
    await campo.fill('120');
    await p.getByRole('button', { name: 'Guardar reglas' }).click();
    await esperar(() => cfg.intervaloSeg === 120);
    assert.equal(await error.isHidden(), true);
    assert.equal(await campo.getAttribute('aria-invalid'), null);
  } finally {
    await cerrar(p);
  }
});

test('apagar la simulación pide confirmación: Escape cancela y el foco vuelve al interruptor', async () => {
  const p = await abrir();
  try {
    await tab(p, 'Estado');
    const chk = p.locator('#chk-sim');
    await chk.click();
    await p.locator('#dlg-real[open]').waitFor();
    assert.equal((await activo(p)).id, 'dlg-real-cancel', 'el foco entra al diálogo por la opción segura');
    await p.keyboard.press('Escape');
    assert.equal(await p.locator('#dlg-real').evaluate((d: HTMLDialogElement) => d.open), false);
    assert.equal((await activo(p)).id, 'chk-sim');
    assert.equal(await chk.isChecked(), true);
    assert.equal(cfg.simulacion, true);

    await chk.click();
    await p.getByRole('button', { name: 'Sí, apagar la simulación' }).click();
    await esperar(() => cfg.simulacion === false);
    await p.waitForFunction(() => !(document.querySelector('#chk-sim') as HTMLInputElement).checked && !(document.querySelector('#dlg-real') as HTMLDialogElement).open);
    assert.equal(await chk.isChecked(), false);
    assert.equal((await activo(p)).id, 'chk-sim');
    assert.ok(llamadas.includes('permitirAcciones'));
  } finally {
    await cerrar(p);
  }
});

test('el estado muestra los grupos con el motivo en texto y el botón del bot funciona', async () => {
  const p = await abrir();
  try {
    await tab(p, 'Estado');
    assert.match((await p.locator('#cita').textContent())!, /Tu cita de matrícula: .*dura 20 minutos/);
    const tabla = p.locator('table', { has: p.locator('caption', { hasText: 'MA1103' }) });
    assert.match((await tabla.textContent())!, /sin cupo/);
    assert.match((await tabla.textContent())!, /otra sede/);
    assert.match((await tabla.textContent())!, /8\.2 \(157 reseñas\)/);
    assert.match((await tabla.textContent())!, /Sin datos/);
    await p.getByRole('button', { name: 'Detener bot' }).click();
    await esperar(() => llamadas.includes('detener'));
  } finally {
    await cerrar(p);
  }
});

for (const ancho of [320, 400]) {
  test(`sin desplazamiento horizontal de la página a ${ancho}px de ancho`, async () => {
    const p = await abrir({ ancho });
    try {
      for (const nombre of ['Planes y cursos', 'Preparar', 'Reglas', 'Estado']) {
        await tab(p, nombre);
        const [sw, cw] = await p.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
        assert.ok(sw <= cw, `${nombre}: scrollWidth ${sw} > ${cw}`);
      }
    } finally {
      await cerrar(p);
    }
  });
}

test('la página respeta prefers-reduced-motion (sin animaciones ni transiciones)', async () => {
  const ctx = await browser.newContext({ reducedMotion: 'reduce' });
  const p = await ctx.newPage();
  try {
    await p.goto(url);
    const duracion = await p.evaluate(() => getComputedStyle(document.querySelector('button')!).transitionDuration);
    assert.match(duracion, /^0s|^0\.00001s|^1e-05s/);
  } finally {
    await ctx.close();
  }
});

test('Preparar: abrir TEC Digital, guía con progreso, horario ideal y calendario con texto', async () => {
  const p = await abrir();
  try {
    await tab(p, 'Preparar');
    assert.match((await p.locator('#td-estado').textContent())!, /sin abrir/);
    await p.getByRole('button', { name: 'Abrir TEC Digital' }).click();
    await p.waitForFunction(() => /Sesión de TEC Digital lista/.test(document.querySelector('#td-estado')!.textContent ?? ''));
    // el periodo más reciente de tipo semestre queda elegido
    await p.waitForFunction(() => document.querySelectorAll('#td-periodo option').length > 1);
    assert.equal(await p.locator('#td-periodo').inputValue(), '2027_S_1');

    await p.getByRole('button', { name: 'Cargar guía de horarios' }).click();
    await p.locator('#guia-progreso').waitFor({ state: 'visible' });
    assert.match((await p.locator('#guia-estado').textContent())!, /Descargando la guía de 2027_S_1: 1 de 3/);
    await p.waitForFunction(() => /Guía de 2027_S_1 lista: 4 grupos/.test(document.querySelector('#guia-estado')!.textContent ?? ''), null, { timeout: 15_000 });
    assert.equal(await p.locator('#guia-progreso').isHidden(), true);

    await p.getByRole('button', { name: 'Calcular horario ideal' }).click();
    await p.locator('.calendario').waitFor();
    assert.match((await p.locator('#ideal-resumen').textContent())!, /Horario ideal: 2 cursos/);
    assert.match((await p.locator('#ideal-resumen').textContent())!, /CE1101 \(sin grupos en la sede\)/);
    const fila13 = p.locator('.calendario tbody tr', { has: p.locator('th', { hasText: '13:00' }) });
    assert.match((await fila13.textContent())!, /MA1103 gr\. 4/); // martes y jueves
    assert.match((await fila13.textContent())!, /CE1104 gr\. 1/); // lunes
    const tabla = p.locator('#ideal-cursos table', { has: p.locator('caption', { hasText: 'CE1104' }) });
    assert.match((await tabla.textContent())!, /Sin profesor/);
    assert.match((await tabla.textContent())!, /En el horario ideal/);
    assert.match((await p.locator('#ideal-cursos table', { has: p.locator('caption', { hasText: 'CE1101' }) }).textContent())!, /No hay grupos en la sede permitida/);
  } finally {
    await cerrar(p);
  }
});

test('Preparar: sin guía el horario ideal explica qué falta, sin romper la página', async () => {
  const p = await abrir();
  try {
    await tab(p, 'Preparar');
    await p.getByRole('button', { name: 'Calcular horario ideal' }).click();
    await p.waitForFunction(() => /Primero carga la guía de horarios/.test(document.querySelector('#ideal-resumen')!.textContent ?? ''));
    await p.getByRole('button', { name: 'Cargar guía de horarios' }).click();
    assert.match((await p.locator('#guia-estado').textContent())!, /Elige un periodo/);
  } finally {
    await cerrar(p);
  }
});

test('Preparar: importar un plan lo agrega a "Planes que sigues" y al selector', async () => {
  const p = await abrir();
  try {
    await tab(p, 'Preparar');
    await p.getByRole('button', { name: 'Abrir TEC Digital' }).click();
    await p.waitForFunction(() => document.querySelectorAll('#imp-escuela option').length > 1);
    await p.getByLabel('Escuela', { exact: true }).selectOption('MI');
    await p.waitForFunction(() => document.querySelectorAll('#imp-plan option').length > 0 && /X999/.test(document.querySelector('#imp-plan')!.textContent ?? ''));
    await p.getByRole('button', { name: 'Importar plan' }).click();
    await p.waitForFunction(() => /Plan X999 importado: 1 cursos/.test(document.querySelector('#imp-estado')!.textContent ?? ''));
    assert.deepEqual(demo.importados, ['MI:X999']);
    await esperar(() => cfg.planes.includes('X999'));
    await tab(p, 'Planes y cursos');
    assert.equal(await p.locator('#planes-checks input[data-plan="X999"]').isChecked(), true);
    assert.ok((await p.locator('#plan option').allTextContents()).some((t) => t.startsWith('X999')));
  } finally {
    await cerrar(p);
  }
});

test('Preparar: sin elegir escuela o plan, importar lo dice en texto', async () => {
  const p = await abrir();
  try {
    await tab(p, 'Preparar');
    await p.getByRole('button', { name: 'Importar plan' }).click();
    assert.match((await p.locator('#imp-estado').textContent())!, /Elige una escuela y un plan/);
  } finally {
    await cerrar(p);
  }
});

test('Preparar a 320px: sin desplazamiento horizontal de la página, ni con la guía y el horario cargados', async () => {
  const p = await abrir({ ancho: 320 });
  try {
    await prepararCompleto(p);
    const [sw, cw] = await p.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    assert.ok(sw <= cw, `scrollWidth ${sw} > ${cw}`);
  } finally {
    await cerrar(p);
  }
});

test('Estado: el orden de prioridad lista los cursos y sus grupos de mejor a peor, con y sin cupo', async () => {
  const p = await abrir();
  try {
    await tab(p, 'Estado');
    const orden = p.locator('#orden');
    const items = await orden.locator(':scope > li').allTextContents();
    assert.match(items[0]!, /^1\. CE1101/);
    assert.match(items[1]!, /^2\. CE1104/);
    assert.match(items[2]!, /^3\. MA1103/);
    const ma = items[2]!;
    assert.match(ma, /Tomaría ahora el grupo 4/);
    assert.ok(ma.indexOf('Grupo 3') < ma.indexOf('Grupo 4'), 'el de mejor puntaje va primero aunque hoy no tenga cupo');
    assert.match(ma, /Grupo 3:.*sin cupo/);
    assert.match(ma, /Grupo 4:.*con cupo \(5\)/);
    assert.doesNotMatch(ma, /Grupo 40/, 'los de otra sede no entran');
    assert.match(items[0]!, /Esperando que se libere un cupo|Todavía no hay grupos válidos/);
    assert.match((await p.locator('#panel-estado').textContent())!, /En cuanto haya cupo en cualquiera de los grupos/);
  } finally {
    await cerrar(p);
  }
});
