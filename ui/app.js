const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const DIAS = [['L', 'Lunes', 'Lun'], ['K', 'Martes', 'Mar'], ['M', 'Miércoles', 'Mié'], ['J', 'Jueves', 'Jue'], ['V', 'Viernes', 'Vie'], ['S', 'Sábado', 'Sáb']];
const NOMBRE_DIA = Object.fromEntries(DIAS.map(([d, n]) => [d, n]));
const CORTO_DIA = Object.fromEntries(DIAS.map(([d, , c]) => [d, c]));
const HORAS = Array.from({ length: 15 }, (_, i) => String(i + 7).padStart(2, '0'));
const SIGUIENTE = { neutral: 'pref', pref: 'bloq', bloq: 'neutral' };
const FASES = {
  detenido: 'Detenido',
  'fuera de periodo': 'Fuera de periodo de matrícula',
  'esperando cita': 'Esperando tu cita de matrícula',
  vigilando: 'Vigilando cupos',
  pausado: 'En pausa: reintentando el inicio de sesión',
};
const CAMPOS_REGLAS = ['maxCursos', 'intervaloSeg', 'intervaloCitaSeg', 'umbralCambio', 'minResenas', 'minResenasCurso', 'aniosResenas', 'pesoHorario'];

let cfg;
let planes = [];
let estado = null;
let ultimoEvento = null;
let ultimaFase = null;
let ultimosCursos = '';
let cola = Promise.resolve();

// ---------- utilidades ----------
function h(tag, attrs = {}, ...hijos) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of hijos.flat()) if (c != null) el.append(c);
  return el;
}

async function api(ruta, opciones = {}) {
  const r = await fetch(ruta, {
    method: opciones.method,
    headers: { 'content-type': 'application/json' },
    body: opciones.body === undefined ? undefined : JSON.stringify(opciones.body),
  });
  const cuerpo = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(cuerpo.error ?? `Error ${r.status}`), { campo: cuerpo.campo });
  return cuerpo;
}

// Se vacía y se vuelve a escribir para que el lector de pantalla repita el mismo texto.
function decir(id, texto) {
  const el = $(id);
  el.textContent = '';
  setTimeout(() => (el.textContent = texto), 60);
}
const anunciar = (t) => decir('#anuncios', t);
const alertar = (t) => decir('#alertas', t);

const cursoPlan = (codigo) => {
  for (const p of planes) {
    const c = p.cursos.find((x) => x.codigo === codigo);
    if (c) return c;
  }
  return null;
};
const vigila = (codigo) => cfg.cursos.some((c) => c.materia === codigo);

// Los cambios se envían de uno en uno y en orden; la copia local `cfg` es la fuente de verdad.
function guardar(mensaje = 'Cambios guardados') {
  const copia = structuredClone(cfg);
  cola = cola
    .then(async () => {
      await api('/api/config', { method: 'PUT', body: copia });
      $('#guardado').textContent = mensaje;
    })
    .catch((e) => {
      $('#guardado').textContent = `No se pudo guardar: ${e.message}`;
      alertar(`No se pudo guardar: ${e.message}`);
    });
  return cola;
}

// ---------- pestañas ----------
function iniciarTabs() {
  const tabs = $$('[role="tab"]');
  const activar = (tab, enfocar) => {
    for (const t of tabs) {
      const sel = t === tab;
      t.setAttribute('aria-selected', String(sel));
      t.tabIndex = sel ? 0 : -1;
      $('#' + t.getAttribute('aria-controls')).hidden = !sel;
    }
    if (enfocar) tab.focus();
    try { localStorage.setItem('tab', tab.id); } catch { /* sin almacenamiento */ }
  };
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => activar(t));
    t.addEventListener('keydown', (e) => {
      const destino = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (destino === undefined) return;
      e.preventDefault();
      activar(tabs[(destino + tabs.length) % tabs.length], true);
    });
  });
  let guardada = null;
  try { guardada = localStorage.getItem('tab'); } catch { /* sin almacenamiento */ }
  activar(tabs.find((t) => t.id === guardada) ?? tabs[0]);
}

// ---------- planes y cursos ----------
function renderPlanes() {
  const checks = $('#planes-checks');
  checks.replaceChildren(
    ...planes.map((p) =>
      h('div', {}, h('label', { class: 'check' }, h('input', { type: 'checkbox', 'data-plan': p.codigo, checked: cfg.planes.includes(p.codigo) }), `${p.codigo} · ${p.nombre}`)),
    ),
  );
  const sel = $('#plan');
  const previo = sel.value;
  // en el orden en que el usuario los sigue: el primero es el plan por defecto
  const visibles = cfg.planes.map((c) => planes.find((p) => p.codigo === c)).filter(Boolean);
  const lista = visibles.length ? visibles : planes;
  sel.replaceChildren(...lista.map((p) => h('option', { value: p.codigo }, `${p.codigo} · ${p.nombre}`)));
  if (lista.some((p) => p.codigo === previo)) sel.value = previo;
  renderCursos();
}

function requisitosTexto(c) {
  const partes = [`${c.creditos} cr`];
  if (c.requisitos.length) partes.push(`requisitos: ${c.requisitos.join(', ')}`);
  if (c.correquisitos.length) partes.push(`correquisitos: ${c.correquisitos.join(', ')}`);
  return ` · ${partes.join(' · ')}`;
}

function renderCursos() {
  const plan = planes.find((p) => p.codigo === $('#plan').value);
  const cont = $('#cursos-plan');
  if (!plan) return cont.replaceChildren();
  const porSemestre = new Map();
  for (const c of plan.cursos) porSemestre.set(c.semestre, [...(porSemestre.get(c.semestre) ?? []), c]);
  cont.replaceChildren(
    ...[...porSemestre].map(([n, cursos]) =>
      h('section', { class: 'semestre', 'aria-labelledby': `sem-${n}` },
        h('h3', { id: `sem-${n}` }, `Semestre ${n}`),
        h('ul', { class: 'lista-cursos' },
          cursos.map((c) =>
            h('li', {}, h('label', {}, h('input', { type: 'checkbox', 'data-materia': c.codigo, checked: vigila(c.codigo) }), h('span', {}, h('span', { class: 'codigo' }, c.codigo), ` ${c.nombre}`, h('span', { class: 'meta' }, requisitosTexto(c)))))),
        ),
      ),
    ),
  );
}

function renderPrioridad() {
  const ol = $('#prioridad');
  const n = cfg.cursos.length;
  const faltan = estado && estado.cursos.length ? (m) => !estado.cursos.some((c) => c.materia === m) : () => false;
  ol.replaceChildren(
    ...cfg.cursos.map((c, i) => {
      const info = cursoPlan(c.materia);
      const boton = (texto, accion, desactivado) =>
        h('button', { type: 'button', 'data-accion': accion, 'data-materia': c.materia, 'aria-disabled': desactivado ? 'true' : null, 'aria-label': `${texto} ${accion === 'quitar' ? c.materia : `prioridad de ${c.materia}`}` }, texto);
      return h('li', { 'data-materia': c.materia },
        h('div', {}, h('span', { class: 'codigo' }, c.materia), ` ${info?.nombre ?? ''}`, faltan(c.materia) ? h('span', { class: 'insignia' }, ' · No disponible en esta matrícula') : null),
        h('div', { class: 'acciones' }, boton('Subir', 'subir', i === 0), boton('Bajar', 'bajar', i === n - 1), boton('Quitar', 'quitar', false)),
        h('div', { class: 'campo' },
          h('label', { for: `alias-${c.materia}` }, `Alias de ${c.materia} en MisProfesores (separados por coma)`),
          h('input', { id: `alias-${c.materia}`, type: 'text', 'data-alias': c.materia, value: c.alias.join(', ') }),
        ),
      );
    }),
  );
  $('#vacio-prioridad').hidden = n > 0;
  const total = cfg.cursos.reduce((a, c) => a + (cursoPlan(c.materia)?.creditos ?? 0), 0);
  $('#creditos').textContent = n ? `${n} curso${n === 1 ? '' : 's'} vigilado${n === 1 ? '' : 's'}, ${total} créditos en total.` : '';
}

function agregarCurso(codigo) {
  if (vigila(codigo)) return;
  cfg.cursos.push({ materia: codigo, alias: [] });
}

function quitarCurso(codigo) {
  cfg.cursos = cfg.cursos.filter((c) => c.materia !== codigo);
}

function ofrecerCorequisitos(codigo) {
  const aviso = $('#aviso-coreq');
  const faltan = (cursoPlan(codigo)?.correquisitos ?? []).filter((c) => !vigila(c));
  aviso.replaceChildren();
  aviso.hidden = faltan.length === 0;
  if (!faltan.length) return;
  aviso.append(`${codigo} se matricula junto con ${faltan.join(' y ')}. `);
  for (const c of faltan) {
    aviso.append(
      h('button', { type: 'button', 'data-coreq': c }, `Agregar también ${c}`),
      ' ',
    );
  }
}

function iniciarPlanes() {
  $('#planes-checks').addEventListener('change', (e) => {
    const cod = e.target.dataset.plan;
    if (!cod) return;
    cfg.planes = e.target.checked ? [...new Set([...cfg.planes, cod])] : cfg.planes.filter((p) => p !== cod);
    renderPlanes();
    guardar();
  });
  $('#plan').addEventListener('change', renderCursos);

  $('#cursos-plan').addEventListener('change', (e) => {
    const cod = e.target.dataset.materia;
    if (!cod) return;
    if (e.target.checked) {
      agregarCurso(cod);
      anunciar(`${cod} agregado a los cursos vigilados, en la posición ${cfg.cursos.length}.`);
      ofrecerCorequisitos(cod);
    } else {
      quitarCurso(cod);
      anunciar(`${cod} quitado de los cursos vigilados.`);
      $('#aviso-coreq').hidden = true;
    }
    renderPrioridad();
    guardar();
  });

  $('#aviso-coreq').addEventListener('click', (e) => {
    const cod = e.target.dataset?.coreq;
    if (!cod) return;
    agregarCurso(cod);
    anunciar(`${cod} agregado a los cursos vigilados, en la posición ${cfg.cursos.length}.`);
    $('#aviso-coreq').hidden = true;
    renderCursos();
    renderPrioridad();
    guardar();
  });

  $('#prioridad').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-accion]');
    if (!b || b.getAttribute('aria-disabled') === 'true') return;
    const { accion, materia } = b.dataset;
    const i = cfg.cursos.findIndex((c) => c.materia === materia);
    if (accion === 'quitar') {
      quitarCurso(materia);
      renderCursos();
      renderPrioridad();
      const vecino = $$('#prioridad li')[Math.min(i, cfg.cursos.length - 1)];
      (vecino?.querySelector('button[data-accion="quitar"]') ?? $('#h-prioridad')).focus();
      anunciar(`${materia} quitado de los cursos vigilados.`);
    } else {
      const j = accion === 'subir' ? i - 1 : i + 1;
      [cfg.cursos[i], cfg.cursos[j]] = [cfg.cursos[j], cfg.cursos[i]];
      renderPrioridad();
      $(`#prioridad button[data-accion="${accion}"][data-materia="${materia}"]`).focus();
      anunciar(`${materia} ahora en la posición ${j + 1} de ${cfg.cursos.length}.`);
    }
    guardar();
  });

  $('#prioridad').addEventListener('change', (e) => {
    const cod = e.target.dataset.alias;
    if (!cod) return;
    cfg.cursos.find((c) => c.materia === cod).alias = e.target.value.split(',').map((a) => a.trim()).filter(Boolean);
    guardar();
  });
}

// ---------- reglas y rejilla de horario ----------
function renderReglas() {
  for (const campo of CAMPOS_REGLAS) $(`#cfg-${campo}`).value = cfg[campo];
}

function limpiarErrores() {
  for (const campo of CAMPOS_REGLAS) {
    $(`#err-${campo}`).hidden = true;
    $(`#cfg-${campo}`).removeAttribute('aria-invalid');
  }
}

function iniciarReglas() {
  $('#form-reglas').addEventListener('submit', async (e) => {
    e.preventDefault();
    limpiarErrores();
    const nuevo = { ...cfg };
    for (const campo of CAMPOS_REGLAS) nuevo[campo] = $(`#cfg-${campo}`).value === '' ? NaN : Number($(`#cfg-${campo}`).value);
    try {
      await api('/api/config', { method: 'PUT', body: nuevo });
      cfg = nuevo;
      $('#guardado').textContent = 'Reglas guardadas';
      anunciar('Reglas guardadas');
    } catch (err) {
      const campo = CAMPOS_REGLAS.includes(err.campo) ? err.campo : null;
      if (campo) {
        const msg = $(`#err-${campo}`);
        msg.textContent = err.message;
        msg.hidden = false;
        $(`#cfg-${campo}`).setAttribute('aria-invalid', 'true');
        $(`#cfg-${campo}`).focus();
      } else {
        alertar(`No se pudo guardar: ${err.message}`);
      }
    }
  });
}

const estadoCelda = (dia, hora) => cfg.horario[dia]?.[hora] ?? 'neutral';
const nombreHora = (hora) => `${hora}:00 a ${String(Number(hora) + 1).padStart(2, '0')}:00`;

function contenidoCelda(dia, hora) {
  const est = estadoCelda(dia, hora);
  const prefijo = h('span', { class: 'solo-lectores' }, `${NOMBRE_DIA[dia]} ${nombreHora(hora)}: `);
  if (est === 'pref') return [prefijo, h('span', { 'aria-hidden': 'true' }, '✓ '), 'preferido'];
  if (est === 'bloq') return [prefijo, h('span', { 'aria-hidden': 'true' }, '✕ '), 'bloqueado'];
  return [prefijo, h('span', { 'aria-hidden': 'true' }, '—'), h('span', { class: 'solo-lectores' }, 'neutral')];
}

function pintarCelda(btn) {
  const { dia, hora } = btn.dataset;
  btn.dataset.estado = estadoCelda(dia, hora);
  btn.replaceChildren(...contenidoCelda(dia, hora));
}

function renderRejilla() {
  $('#rejilla thead').replaceChildren(
    h('tr', {}, h('th', { scope: 'col' }, h('span', { class: 'solo-lectores' }, 'Hora')), ...DIAS.map(([d, n, c]) => h('th', { scope: 'col' }, h('abbr', { title: n }, c)))),
  );
  $('#rejilla tbody').replaceChildren(
    ...HORAS.map((hora, i) =>
      h('tr', {}, h('th', { scope: 'row' }, `${hora}:00`),
        ...DIAS.map(([d], j) => {
          const b = h('button', { type: 'button', class: 'celda', 'data-dia': d, 'data-hora': hora, tabindex: i === 0 && j === 0 ? '0' : '-1' });
          pintarCelda(b);
          return h('td', {}, b);
        }),
      ),
    ),
  );
  const sel = (id, opciones) => $(id).replaceChildren(...opciones.map(([v, t]) => h('option', { value: v }, t)));
  sel('#rap-dia', [['todos', 'Todos los días'], ...DIAS.map(([d, n]) => [d, n])]);
  sel('#rap-desde', HORAS.map((x) => [x, `${x}:00`]));
  sel('#rap-hasta', HORAS.map((x) => [x, `${x}:00`]));
  $('#rap-hasta').value = HORAS.at(-1);
}

function fijarCelda(dia, hora, valor) {
  cfg.horario[dia] ??= {};
  if (valor === 'neutral') delete cfg.horario[dia][hora];
  else cfg.horario[dia][hora] = valor;
  if (!Object.keys(cfg.horario[dia]).length) delete cfg.horario[dia];
}

function iniciarRejilla() {
  const tabla = $('#rejilla');
  const celdas = () => $$('.celda', tabla);
  // Un solo tabindex="0" (el de la celda actual): Tab entra y sale de la rejilla, las flechas la recorren.
  const enfocar = (dia, hora) => {
    const destino = tabla.querySelector(`.celda[data-dia="${dia}"][data-hora="${hora}"]`);
    for (const c of celdas()) c.tabIndex = -1;
    destino.tabIndex = 0;
    destino.focus();
  };
  const mover = (actual, dd, dh) => {
    const j = DIAS.findIndex(([d]) => d === actual.dataset.dia) + dd;
    const i = HORAS.indexOf(actual.dataset.hora) + dh;
    if (j >= 0 && j < DIAS.length && i >= 0 && i < HORAS.length) enfocar(DIAS[j][0], HORAS[i]);
  };
  tabla.addEventListener('keydown', (e) => {
    const b = e.target.closest('.celda');
    if (!b) return;
    const paso = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key];
    if (paso) {
      e.preventDefault();
      mover(b, ...paso);
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      enfocar(e.key === 'Home' ? DIAS[0][0] : DIAS.at(-1)[0], b.dataset.hora);
    }
  });
  tabla.addEventListener('focusin', (e) => {
    const b = e.target.closest('.celda');
    if (!b) return;
    for (const c of celdas()) c.tabIndex = c === b ? 0 : -1;
  });
  tabla.addEventListener('click', (e) => {
    const b = e.target.closest('.celda');
    if (!b) return;
    const { dia, hora } = b.dataset;
    fijarCelda(dia, hora, SIGUIENTE[estadoCelda(dia, hora)]);
    pintarCelda(b);
    anunciar(`${NOMBRE_DIA[dia]} ${nombreHora(hora)}: ${estadoCelda(dia, hora) === 'pref' ? 'preferido' : estadoCelda(dia, hora) === 'bloq' ? 'bloqueado' : 'neutral'}`);
    guardar('Horario guardado');
  });

  $('#rap-aplicar').addEventListener('click', () => {
    const dia = $('#rap-dia').value;
    const desde = Number($('#rap-desde').value);
    const hasta = Number($('#rap-hasta').value);
    const valor = $('#rap-estado').value;
    if (desde > hasta) {
      alertar('La hora inicial no puede ser mayor que la final.');
      return;
    }
    for (const [d] of DIAS) {
      if (dia !== 'todos' && dia !== d) continue;
      for (const hora of HORAS) if (Number(hora) >= desde && Number(hora) <= hasta) fijarCelda(d, hora, valor);
    }
    celdas().forEach(pintarCelda);
    const txt = { pref: 'preferido', bloq: 'bloqueado', neutral: 'neutral' }[valor];
    anunciar(`${dia === 'todos' ? 'Todos los días' : NOMBRE_DIA[dia]}, de ${String(desde).padStart(2, '0')}:00 a ${String(hasta + 1).padStart(2, '0')}:00: ${txt}.`);
    guardar('Horario guardado');
  });
}

// ---------- estado ----------
const hora = (iso) => new Date(iso).toLocaleTimeString('es-CR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const horario = (sesiones) => (sesiones.length ? sesiones.map((s) => `${CORTO_DIA[s.dia] ?? s.dia} ${s.inicio}–${s.fin}`).join(', ') : 'Sin horario');

function tablaGrupos(materia, info, e) {
  const grupos = e.grupos[materia] ?? [];
  const actual = e.cursos.find((c) => c.materia === materia)?.grupoActual ?? 0;
  const nombre = info?.nombre ?? e.cursos.find((c) => c.materia === materia)?.nombre ?? '';
  const filas = grupos.map((g) =>
    h('tr', {},
      h('th', { scope: 'row' }, String(g.grupo)),
      h('td', {}, String(g.cupo)),
      h('td', {}, g.profesores.length ? g.profesores.join(', ') : 'Sin profesor'),
      h('td', {}, horario(g.sesiones)),
      h('td', {}, g.nota.nota != null ? `${g.nota.nota.toFixed(1)} (${g.nota.resenas} reseñas)` : 'Sin datos'),
      h('td', {}, g.total != null ? g.total.toFixed(1) : 'Sin datos'),
      h('td', {}, [g.grupo === actual ? 'Tu grupo' : null, g.valido ? 'Disponible' : g.razon].filter(Boolean).join(' · ')),
    ),
  );
  return h('div', { class: 'scroll' },
    h('table', {},
      h('caption', {}, `${materia} ${nombre} — ${actual ? `tu grupo actual: ${actual}` : 'sin matricular'}`),
      h('thead', {}, h('tr', {}, ['Grupo', 'Cupo', 'Profesores', 'Horario', 'Nota', 'Puntaje', 'Estado'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, filas.length ? filas : h('tr', {}, h('td', { colspan: '7' }, 'Todavía no hay grupos consultados.'))),
    ),
  );
}

// Grupos que el bot consideraría (misma sede, sin horas bloqueadas ni choques), de mejor a peor puntaje; con o sin cupo hoy.
function candidatos(e, materia) {
  const aptos = (e.grupos[materia] ?? []).filter((g) => !['otra sede', 'horario bloqueado'].includes(g.razon) && !String(g.razon ?? '').startsWith('choca con'));
  return aptos.sort((a, b) => (b.total ?? -1) - (a.total ?? -1));
}

function renderOrden(e) {
  const ol = $('#orden');
  if (!cfg.cursos.length) return ol.replaceChildren(h('li', {}, 'Todavía no marcaste cursos: hazlo en “Planes y cursos”.'));
  ol.replaceChildren(
    ...cfg.cursos.map((c, i) => {
      const actual = e.cursos.find((x) => x.materia === c.materia)?.grupoActual ?? 0;
      const lista = candidatos(e, c.materia);
      const ahora = lista.find((g) => g.cupo > 0 && g.grupo !== actual);
      const estado = actual ? `Matriculado en el grupo ${actual}.` : ahora ? `Tomaría ahora el grupo ${ahora.grupo}.` : 'Esperando que se libere un cupo.';
      return h('li', {},
        h('strong', {}, `${i + 1}. ${c.materia} ${cursoPlan(c.materia)?.nombre ?? ''}`), ' — ', estado,
        lista.length
          ? h('ol', {}, lista.map((g) => h('li', {},
              `Grupo ${g.grupo}: ${g.profesores.length ? g.profesores.join(', ') : 'sin profesor'} · ${horario(g.sesiones)} · puntaje ${g.total != null ? g.total.toFixed(1) : 'sin datos'} · ${g.cupo > 0 ? `con cupo (${g.cupo})` : 'sin cupo'}${g.grupo === actual ? ' · tu grupo' : ''}`)))
          : h('p', { class: 'meta' }, ' Todavía no hay grupos válidos (otra sede, horas bloqueadas o choques).'),
      );
    }),
  );
}

function renderEstado(e) {
  const fase = FASES[e.fase] ?? e.fase;
  const sim = e.simulacion ? 'simulación' : 'matriculando de verdad';
  $('#fase').textContent = `${e.activo ? 'Bot activo' : 'Bot detenido'} · ${fase} · ${sim}.${e.ultimoCiclo ? ` Último ciclo: ${hora(e.ultimoCiclo)}` : ''}`;
  $('#resumen').textContent = `${e.activo ? 'Activo' : 'Detenido'} · ${fase} · ${e.simulacion ? 'Simulación' : 'Real'}`;
  $('#btn-bot').textContent = e.activo ? 'Detener bot' : 'Iniciar bot';
  $('#forzada').hidden = !e.simulacionForzada;
  const dlg = $('#dlg-real');
  if (!dlg.open) $('#chk-sim').checked = e.simulacion;
  const cita = $('#cita');
  cita.hidden = !e.citaHora;
  if (e.citaHora) {
    const dura = e.citaMinutos ? `, dura ${e.citaMinutos} minutos` : '';
    cita.textContent = `Tu cita de matrícula: ${new Date(e.citaHora).toLocaleString('es-CR', { dateStyle: 'full', timeStyle: 'short' })}${dura}.`;
  }

  renderOrden(e);
  const materias = [...new Set([...cfg.cursos.map((c) => c.materia), ...e.cursos.filter((c) => c.grupoActual > 0).map((c) => c.materia)])];
  $('#grupos').replaceChildren(...(materias.length ? materias.map((m) => tablaGrupos(m, cursoPlan(m), e)) : [h('p', {}, 'No hay cursos vigilados todavía.')]));

  $('#eventos').replaceChildren(
    ...e.eventos.map((ev) => h('li', {}, h('time', { datetime: ev.t }, hora(ev.t)), h('span', { class: `tipo-${ev.tipo}` }, ev.texto))),
  );
  if (!e.eventos.length) $('#eventos').append(h('li', {}, 'Sin eventos todavía.'));
}

// Solo se anuncia lo nuevo: cambios de fase y eventos que llegaron después del último sondeo.
function anunciarCambios(e) {
  if (ultimaFase !== null && e.fase !== ultimaFase) anunciar(`Fase: ${FASES[e.fase] ?? e.fase}.`);
  ultimaFase = e.fase;
  const masNuevo = e.eventos[0]?.t ?? null;
  if (ultimoEvento !== null) {
    const nuevos = e.eventos.filter((ev) => ev.t > ultimoEvento).reverse();
    const urgentes = nuevos.filter((ev) => ['alerta', 'error', 'matricula', 'cambio'].includes(ev.tipo));
    const otros = nuevos.filter((ev) => !['sesion', ...urgentes.map((u) => u.tipo)].includes(ev.tipo));
    if (urgentes.length) alertar(urgentes.map((ev) => ev.texto).join('. '));
    else if (otros.length) anunciar(otros.map((ev) => ev.texto).join('. '));
  }
  ultimoEvento = masNuevo ?? ultimoEvento ?? ''; // la primera lectura solo fija el punto de partida
}

async function refrescar() {
  try {
    const e = await api('/api/estado');
    const primera = estado === null;
    estado = e;
    renderEstado(e);
    anunciarCambios(e);
    const lista = e.cursos.map((c) => c.materia).join();
    if (primera || lista !== ultimosCursos) {
      ultimosCursos = lista;
      renderPrioridad(); // para marcar los cursos que no existen en esta matrícula
    }
  } catch {
    $('#resumen').textContent = 'Sin conexión con el bot';
  }
}

function iniciarEstado() {
  $('#btn-bot').addEventListener('click', async () => {
    try {
      const nuevo = !estado?.activo;
      await api('/api/bot', { method: 'POST', body: { activo: nuevo } });
      anunciar(nuevo ? 'Bot iniciado.' : 'Bot detenido.');
      await refrescar();
    } catch (e) {
      alertar(`No se pudo cambiar el bot: ${e.message}`);
    }
  });

  const dlg = $('#dlg-real');
  $('#chk-sim').addEventListener('change', async (e) => {
    if (e.target.checked) {
      await api('/api/simulacion', { method: 'POST', body: { activa: true } });
      anunciar('Simulación activada: el bot no matricula.');
      return refrescar();
    }
    e.target.checked = true; // sigue activada hasta que se confirme
    dlg.showModal();
  });
  $('#dlg-real-cancel').addEventListener('click', () => dlg.close());
  $('#dlg-real-ok').addEventListener('click', async () => {
    try {
      await api('/api/simulacion', { method: 'POST', body: { activa: false } });
      $('#chk-sim').checked = false;
      dlg.close();
      anunciar('Simulación apagada: el bot matriculará de verdad.');
      await refrescar();
    } catch (err) {
      alertar(`No se pudo apagar la simulación: ${err.message}`);
    }
  });
}

// ---------- preparar: TEC Digital, guía de horarios, horario ideal, importar plan ----------
let td = null;
let guiaAntes = null;
let periodosCargados = false;
let escuelasCargadas = false;
let vigilando = false;

const mins = (t) => {
  const [a, b] = t.split(':');
  return Number(a) * 60 + Number(b);
};
const fechaCorta = (iso) => new Date(iso).toLocaleDateString('es-CR');

function textoGuia(g) {
  if (g.fase === 'descargando') return `Descargando la guía de ${g.periodo}: ${g.hecho} de ${g.total || '…'} unidades.`;
  if (g.fase === 'lista') {
    const fallas = g.fallidas?.length ? ` No se pudieron leer ${g.fallidas.length} unidades.` : '';
    return `Guía de ${g.periodo} lista: ${g.grupos} grupos${g.fecha ? `, descargada el ${fechaCorta(g.fecha)}` : ''}.${fallas}`;
  }
  if (g.fase === 'error') return `La descarga falló: ${g.error}`;
  return 'Todavía no hay una guía cargada.';
}

async function cargarListasTD() {
  if (!periodosCargados) {
    try {
      const periodos = await api('/api/tecdigital/periodos');
      $('#td-periodo').replaceChildren(...periodos.map((x) => h('option', { value: x.key }, x.nombre)));
      const semestre = periodos.filter((x) => x.key.includes('_S_')).sort((x, y) => y.key.localeCompare(x.key))[0]; // el semestre más reciente
      if (semestre) $('#td-periodo').value = semestre.key;
      periodosCargados = true;
    } catch (e) {
      $('#td-estado').textContent = `No pude leer los periodos: ${e.message}`;
    }
  }
  if (!escuelasCargadas) {
    try {
      const escuelas = await api('/api/tecdigital/escuelas');
      $('#imp-escuela').replaceChildren(h('option', { value: '' }, 'Elige una escuela'), ...escuelas.map((x) => h('option', { value: x.valor }, x.nombre)));
      escuelasCargadas = true;
    } catch (e) {
      $('#imp-estado').textContent = `No pude leer las escuelas: ${e.message}`;
    }
  }
}

async function refrescarTD() {
  let t;
  try {
    t = await api('/api/tecdigital/estado');
  } catch {
    return; // sin módulo de TEC Digital
  }
  const antes = td;
  td = t;
  $('#td-estado').textContent = !t.abierto ? 'TEC Digital sin abrir.' : t.listo ? 'Sesión de TEC Digital lista.' : 'Esperando que inicies sesión en la ventana de TEC Digital…';
  if (t.listo && !antes?.listo) {
    if (antes) anunciar('Sesión de TEC Digital lista.');
    cargarListasTD();
  }
  const g = t.guia;
  $('#guia-estado').textContent = textoGuia(g);
  const prog = $('#guia-progreso');
  prog.hidden = g.fase !== 'descargando';
  if (g.fase === 'descargando') {
    prog.max = g.total || 1;
    prog.value = g.hecho;
  }
  if (guiaAntes && guiaAntes !== g.fase) {
    if (g.fase === 'lista') anunciar(`Guía lista: ${g.grupos} grupos.`);
    if (g.fase === 'error') alertar(`La descarga de la guía falló: ${g.error}`);
  }
  guiaAntes = g.fase;
  if (g.fase === 'descargando' && !vigilando) {
    vigilando = true;
    const ciclo = async () => {
      await refrescarTD();
      if (td?.guia.fase === 'descargando') setTimeout(ciclo, 1000);
      else vigilando = false;
    };
    setTimeout(ciclo, 1000);
  }
}

function cubre(sesion, hora) {
  return mins(sesion.inicio) < (Number(hora) + 1) * 60 && mins(sesion.fin) > Number(hora) * 60;
}

function tablaIdeal(c) {
  const filas = c.grupos.map((g) =>
    h('tr', {},
      h('th', { scope: 'row' }, String(g.grupo)),
      h('td', {}, String(g.cupo)),
      h('td', {}, g.profesores.length ? g.profesores.join(', ') : 'Sin profesor'),
      h('td', {}, horario(g.sesiones)),
      h('td', {}, g.nota.nota != null ? `${g.nota.nota.toFixed(1)} (${g.nota.resenas} reseñas)` : 'Sin datos'),
      h('td', {}, g.total != null ? g.total.toFixed(1) : 'Sin datos'),
      h('td', {}, g.enIdeal ? 'Sí' : 'No'),
      h('td', {}, g.razon ?? ''),
    ),
  );
  return h('div', { class: 'scroll' },
    h('table', {},
      h('caption', {}, `${c.materia} ${c.nombre} — ${c.estado}`),
      h('thead', {}, h('tr', {}, ['Grupo', 'Capacidad', 'Profesores', 'Horario', 'Nota', 'Puntaje', 'En el horario ideal', 'Observación'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, filas.length ? filas : h('tr', {}, h('td', { colspan: '8' }, 'No hay grupos en la sede permitida.'))),
    ),
  );
}

function renderIdeal(r) {
  const n = r.ideal.length;
  const creditos = r.ideal.reduce((a, g) => a + (cursoPlan(g.materia)?.creditos ?? 0), 0);
  const fuera = r.cursos.filter((c) => c.estado !== 'en el horario ideal').map((c) => `${c.materia} (${c.estado})`);
  $('#ideal-resumen').textContent = n
    ? `Horario ideal: ${n} curso${n === 1 ? '' : 's'}${creditos ? `, ${creditos} créditos` : ''}.${fuera.length ? ` Fuera del horario: ${fuera.join('; ')}.` : ''}`
    : `No hay un horario posible con tus reglas.${fuera.length ? ` ${fuera.join('; ')}.` : ''}`;
  $('#ideal-calendario').replaceChildren(
    n
      ? h('table', { class: 'calendario' },
          h('caption', {}, 'Horario ideal por hora de inicio'),
          h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Hora'), ...DIAS.map(([, nombre, corto]) => h('th', { scope: 'col' }, h('abbr', { title: nombre }, corto))))),
          h('tbody', {},
            HORAS.map((hora) =>
              h('tr', {}, h('th', { scope: 'row' }, `${hora}:00`),
                DIAS.map(([d]) => {
                  const grupos = r.ideal.filter((g) => g.sesiones.some((x) => x.dia === d && cubre(x, hora)));
                  return h('td', { class: grupos.length ? 'ocupada' : null }, grupos.map((g) => `${g.materia} gr. ${g.grupo}`).join(' / '));
                }),
              ),
            ),
          ),
        )
      : null,
  );
  $('#ideal-cursos').replaceChildren(...r.cursos.map(tablaIdeal));
}

function iniciarPreparar() {
  $('#td-abrir').addEventListener('click', async () => {
    $('#td-estado').textContent = 'Abriendo TEC Digital…';
    try {
      await api('/api/tecdigital/abrir', { method: 'POST', body: {} });
      anunciar('Se abrió TEC Digital. Inicia sesión en esa ventana.');
      await refrescarTD();
    } catch (e) {
      $('#td-estado').textContent = `No pude abrir TEC Digital: ${e.message}`;
    }
  });

  $('#guia-cargar').addEventListener('click', async () => {
    const periodo = $('#td-periodo').value;
    if (!periodo) {
      $('#guia-estado').textContent = 'Elige un periodo (primero inicia sesión en TEC Digital).';
      return;
    }
    try {
      await api('/api/guia', { method: 'POST', body: { periodo } });
      anunciar('Descargando la guía de horarios.');
      await refrescarTD();
    } catch (e) {
      $('#guia-estado').textContent = e.message;
    }
  });

  $('#ideal-calcular').addEventListener('click', async () => {
    try {
      renderIdeal(await api('/api/ideal'));
      anunciar('Horario ideal calculado.');
    } catch (e) {
      $('#ideal-resumen').textContent = e.message;
      $('#ideal-calendario').replaceChildren();
      $('#ideal-cursos').replaceChildren();
    }
  });

  $('#imp-escuela').addEventListener('change', async (e) => {
    const escuela = e.target.value;
    const sel = $('#imp-plan');
    if (!escuela) return sel.replaceChildren(h('option', { value: '' }, 'Elige una escuela'));
    $('#imp-estado').textContent = 'Cargando los planes de esa escuela…';
    try {
      const lista = await api(`/api/tecdigital/planes?escuela=${encodeURIComponent(escuela)}`);
      sel.replaceChildren(...lista.map((x) => h('option', { value: x.codigo }, `${x.codigo} · ${x.nombre}`)));
      $('#imp-estado').textContent = `${lista.length} plan${lista.length === 1 ? '' : 'es'} disponible${lista.length === 1 ? '' : 's'}.`;
    } catch (err) {
      $('#imp-estado').textContent = err.message;
    }
  });

  $('#imp-importar').addEventListener('click', async () => {
    const escuela = $('#imp-escuela').value;
    const plan = $('#imp-plan').value;
    if (!escuela || !plan) {
      $('#imp-estado').textContent = 'Elige una escuela y un plan.';
      return;
    }
    $('#imp-estado').textContent = 'Importando el plan (tarda unos segundos)…';
    try {
      const nuevo = await api('/api/planes/importar', { method: 'POST', body: { escuela, plan } });
      planes = await api('/api/planes');
      if (!cfg.planes.includes(nuevo.codigo)) cfg.planes.push(nuevo.codigo);
      renderPlanes();
      renderPrioridad();
      guardar();
      $('#imp-estado').textContent = `Plan ${nuevo.codigo} importado: ${nuevo.cursos.length} cursos. Ya aparece en “Planes y cursos”.`;
      anunciar(`Plan ${nuevo.codigo} importado.`);
    } catch (err) {
      $('#imp-estado').textContent = `No se pudo importar: ${err.message}`;
    }
  });
}

// ---------- tema ----------
function iniciarTema() {
  const raiz = document.documentElement;
  const oscuro = () => raiz.dataset.theme === 'dark' || (!raiz.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
  const pintar = () => {
    const o = oscuro();
    $('#tema').setAttribute('aria-pressed', String(o));
    $('#tema').textContent = o ? 'Tema claro' : 'Tema oscuro';
  };
  try {
    const t = localStorage.getItem('tema');
    if (t) raiz.dataset.theme = t;
  } catch { /* sin almacenamiento */ }
  $('#tema').addEventListener('click', () => {
    raiz.dataset.theme = oscuro() ? 'light' : 'dark';
    try { localStorage.setItem('tema', raiz.dataset.theme); } catch { /* sin almacenamiento */ }
    pintar();
  });
  pintar();
}

// ---------- arranque ----------
async function iniciar() {
  iniciarTema();
  iniciarTabs();
  [cfg, planes] = await Promise.all([api('/api/config'), api('/api/planes')]);
  iniciarPlanes();
  iniciarReglas();
  iniciarRejilla();
  iniciarEstado();
  iniciarPreparar();
  renderPlanes();
  renderPrioridad();
  renderReglas();
  renderRejilla();
  await Promise.all([refrescar(), refrescarTD()]);
  setInterval(() => {
    refrescar();
    refrescarTD();
  }, 5000);
}

iniciar().catch((e) => {
  $('#resumen').textContent = `No se pudo cargar la interfaz: ${e.message}`;
});
