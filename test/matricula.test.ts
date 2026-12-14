import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crearCliente, SesionExpirada } from '../src/matricula.ts';
import type { Post } from '../src/matricula.ts';

const SEDE = 'CAMPUS TECNOLOGICO CENTRAL CARTAGO';
// El servidor responde {"d": "<json en string>"}.
const resp = (d: unknown): string => JSON.stringify({ d: typeof d === 'string' ? d : JSON.stringify(d) });
const itin = (Dia: string, Inicio: string, Fin: string) => ({ Aula: 2, Dia, Edificio: 'I6', Fin, Inicio });
const horario = (items: unknown) => resp({ EstadoCita: true, EsBloqueado: false, Horario: items });
const grupo1 = {
  IdGrupo: 1, Sede: SEDE, CupoDisponible: 5, Capacidad: 40, EstadoGrupo: 'Semipresencial', EstadoReservado: false,
  ListaProfesores: ['ACUÑA PRADO LUIS'], TieneProfe: true, Itinerario: [itin('K', '13:00', '16:50'), itin('M', '13:00', '16:50'), itin('J', '13:00', '15:50')],
};

function fake(respuestas: Record<string, string>) {
  const llamadas: { metodo: string; body: object }[] = [];
  const post: Post = async (metodo, body) => {
    llamadas.push({ metodo, body });
    return respuestas[metodo] ?? resp('false');
  };
  return { cli: crearCliente(post), llamadas };
}

test('convocatoria activa: toma la que está dentro de fecha y activa', async () => {
  const { cli } = fake({
    ConsultaConvocatorias: resp([
      { ID_CONVOCATORIA: 100, ID_PERIODO: 6, DENTRO_FECHA: false, ESTADO: true, TIPOMATRICULA: 'Extraordinaria' },
      { ID_CONVOCATORIA: 101, ID_PERIODO: 7, DENTRO_FECHA: true, ESTADO: true, TIPOMATRICULA: 'Ordinaria' },
    ]),
  });
  assert.deepEqual(await cli.convocatoriaActiva(), { id: 101, periodo: 7, tipo: 'Ordinaria' });
});

test('sin convocatoria activa => null', async () => {
  const { cli } = fake({ ConsultaConvocatorias: resp([{ ID_CONVOCATORIA: 100, ID_PERIODO: 6, DENTRO_FECHA: false, ESTADO: true, TIPOMATRICULA: 'Ordinaria' }]) });
  assert.equal(await cli.convocatoriaActiva(), null);
});

test('cursos: mapea y manda los ids como texto', async () => {
  const { cli, llamadas } = fake({
    ObtieneCursos: resp({
      Cursos: [
        { ID_MATERIA: 'MA1103', DESCRIPCION_MATERIA: 'Cálculo y álgebra lineal', CANT_CREDITOS: 4, ID_GRUPO: 0 },
        { ID_MATERIA: 'FI1102', DESCRIPCION_MATERIA: 'Física general II', CANT_CREDITOS: 3, ID_GRUPO: 2 },
      ],
      EsBloqueado: false, EstadoCita: true,
    }),
  });
  assert.deepEqual(await cli.cursos({ id: 101, periodo: 7 }), {
    cursos: [
      { materia: 'MA1103', nombre: 'Cálculo y álgebra lineal', creditos: 4, grupoActual: 0 },
      { materia: 'FI1102', nombre: 'Física general II', creditos: 3, grupoActual: 2 },
    ],
    bloqueado: false,
  });
  assert.deepEqual(llamadas[0], { metodo: 'ObtieneCursos', body: { idConvocatoria: '101', idPeriodo: '7' } });
});

test('cursos: usuario bloqueado', async () => {
  const { cli } = fake({ ObtieneCursos: resp({ Cursos: [], EsBloqueado: true, EstadoCita: false }) });
  assert.equal((await cli.cursos({ id: 1, periodo: 1 })).bloqueado, true);
});

test('cursos: d "false" => SesionExpirada', async () => {
  const { cli } = fake({ ObtieneCursos: resp('false') });
  await assert.rejects(cli.cursos({ id: 1, periodo: 1 }), SesionExpirada);
});

test('mapea grupos', async () => {
  const { cli, llamadas } = fake({ ConsultaHorarios: horario([grupo1]) });
  assert.deepEqual((await cli.grupos('MA1103'))[0], {
    materia: 'MA1103', grupo: 1, sede: SEDE, cupo: 5, profesores: ['ACUÑA PRADO LUIS'],
    sesiones: [{ dia: 'K', inicio: '13:00', fin: '16:50' }, { dia: 'M', inicio: '13:00', fin: '16:50' }, { dia: 'J', inicio: '13:00', fin: '15:50' }],
  });
  assert.deepEqual(llamadas[0], { metodo: 'ConsultaHorarios', body: { idMateria: 'MA1103' } });
});

test('grupos: sin profesores ni horario no revienta', async () => {
  const { cli } = fake({ ConsultaHorarios: horario([{ ...grupo1, IdGrupo: 9, ListaProfesores: null, TieneProfe: false, Itinerario: null }]) });
  const g = (await cli.grupos('MA1103'))[0]!;
  assert.deepEqual([g.grupo, g.profesores, g.sesiones], [9, [], []]);
});

test('grupos: se descarta un grupo con día desconocido (no se puede verificar choques)', async () => {
  const { cli } = fake({ ConsultaHorarios: horario([grupo1, { ...grupo1, IdGrupo: 2, Itinerario: [itin('X', '13:00', '15:00')] }]) });
  assert.deepEqual((await cli.grupos('MA1103')).map((g) => g.grupo), [1]);
});

test('grupos: Horario null => []', async () => {
  const { cli } = fake({ ConsultaHorarios: horario(null) });
  assert.deepEqual(await cli.grupos('MA1103'), []);
});

test('Horario false => SesionExpirada', async () => {
  const { cli } = fake({ ConsultaHorarios: horario(false) });
  await assert.rejects(cli.grupos('MA1103'), SesionExpirada);
});

test('HTML en vez de JSON => SesionExpirada', async () => {
  const { cli } = fake({ ConsultaCitaMatriculaEstudiante: '<html><form action="frmAutenticacion.aspx">…</form></html>' });
  await assert.rejects(cli.citaActiva(), SesionExpirada);
});

// Respuesta real del servidor al llamar un PageMethod sin sesión: 200 con este texto en "d".
const SIN_SESION = resp('Error Object reference not set to an instance of an object.');
test('sin sesión (mensaje real del servidor) => SesionExpirada en todas las llamadas', async () => {
  const { cli } = fake({
    ConsultaConvocatorias: SIN_SESION, ObtieneCursos: SIN_SESION, ConsultaCitaMatriculaEstudiante: SIN_SESION,
    ConsultaHorarios: SIN_SESION, AgregarMatricula: SIN_SESION, AgregarMatricularCorequisito: SIN_SESION,
  });
  await assert.rejects(cli.convocatoriaActiva(), SesionExpirada);
  await assert.rejects(cli.cursos({ id: 1, periodo: 1 }), SesionExpirada);
  await assert.rejects(cli.citaActiva(), SesionExpirada);
  await assert.rejects(cli.grupos('MA1103'), SesionExpirada);
  await assert.rejects(cli.agregar('MA1103', 1), SesionExpirada);
  await assert.rejects(cli.agregarCoreq('MA1103', 1), SesionExpirada);
});

test('cita "True" => activa', async () => assert.deepEqual(await fake({ ConsultaCitaMatriculaEstudiante: resp('True') }).cli.citaActiva(), { activa: true }));

test('cita objeto => inactiva con la información', async () => {
  const info = { ID_CITA: 0, FECHA: '2026-12-14T08:00:00', TIEMPO_USO: 30 };
  assert.deepEqual(await fake({ ConsultaCitaMatriculaEstudiante: resp(info) }).cli.citaActiva(), { activa: false, info });
});

test('cita "M" => inactiva por morosidad', async () =>
  assert.deepEqual(await fake({ ConsultaCitaMatriculaEstudiante: resp('M') }).cli.citaActiva(), { activa: false, info: { morosidad: true } }));

test('agregar: ok y manda idMateria e idGrupo como texto', async () => {
  const { cli, llamadas } = fake({ AgregarMatricula: resp({ Estado: true, ErrorString: null }) });
  assert.deepEqual(await cli.agregar('FI1102', 2), { ok: true, error: null });
  assert.deepEqual(llamadas[0], { metodo: 'AgregarMatricula', body: { idMateria: 'FI1102', idGrupo: '2' } });
});

test('ErrCoRequisito_FI1202 => pide el correquisito', async () =>
  assert.equal((await fake({ AgregarMatricula: resp({ Estado: false, ErrorString: 'ErrCoRequisito_FI1202' }) }).cli.agregar('FI1102', 2)).coreq, 'FI1202'));

test('ErrCoRequisito2mas => dos correquisitos', async () =>
  assert.deepEqual((await fake({ AgregarMatricula: resp({ Estado: false, ErrorString: 'ErrCoRequisito2mas_A1_B2' }) }).cli.agregar('X', 1)).coreq2, ['A1', 'B2']));

test('otro error => ok false con el texto', async () =>
  assert.deepEqual(await fake({ AgregarMatricula: resp({ Estado: false, ErrorString: 'ErrCupo' }) }).cli.agregar('X', 1), { ok: false, error: 'ErrCupo' }));

test('agregarCoreq usa AgregarMatricularCorequisito', async () => {
  const { cli, llamadas } = fake({ AgregarMatricularCorequisito: resp({ Estado: true, ErrorString: null }) });
  assert.deepEqual(await cli.agregarCoreq('FI1202', 3), { ok: true, error: null });
  assert.deepEqual(llamadas[0], { metodo: 'AgregarMatricularCorequisito', body: { idMateria: 'FI1202', idGrupo: '3' } });
});

test('el cliente no sabe eliminar matrículas', () => assert.equal(Object.keys(fake({}).cli).some((k) => /elimin|desmatric|borr/i.test(k)), false));
