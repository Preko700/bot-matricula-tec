import type { Estado } from '../src/bot.ts';
import { calcularIdeal } from '../src/ideal.ts';
import type { Config, Grupo } from '../src/decision.ts';
import type { GuiaEstado, Preparar } from '../src/preparar.ts';
import type { Plan } from '../src/planes.ts';
import { ErrorPreparar } from '../src/preparar.ts';

const SEDE = 'CAMPUS TECNOLOGICO CENTRAL CARTAGO';

// Estado de ejemplo para probar la interfaz sin un bot real.
export function estadoDemo(): Estado {
  return {
    activo: true,
    fase: 'vigilando',
    simulacionForzada: false,
    citaHora: '2026-12-14T19:30:00.000Z',
    citaMinutos: 20,
    cursos: [
      { materia: 'MA1103', nombre: 'Cálculo y álgebra lineal', creditos: 4, grupoActual: 0 },
      { materia: 'FI1102', nombre: 'Física general II', creditos: 3, grupoActual: 2 },
    ],
    grupos: {
      MA1103: [
        { materia: 'MA1103', grupo: 4, sede: SEDE, cupo: 5, profesores: ['OVIEDO UGALDE NORBERTO'], sesiones: [{ dia: 'K', inicio: '13:00', fin: '14:50' }], valido: true, nota: { nota: 8.2, resenas: 157 }, total: 8.7 },
        { materia: 'MA1103', grupo: 3, sede: SEDE, cupo: 0, profesores: ['ACUÑA CHACON REIMAN'], sesiones: [{ dia: 'K', inicio: '15:00', fin: '18:50' }], valido: false, razon: 'sin cupo', nota: { nota: 9.7, resenas: 175 }, total: 9.7 },
        { materia: 'MA1103', grupo: 40, sede: 'CAMPUS TECNOLOGICO LOCAL SAN JOSE', cupo: 20, profesores: [], sesiones: [], valido: false, razon: 'otra sede', nota: { nota: null, resenas: 0 }, total: null },
      ],
      FI1102: [
        { materia: 'FI1102', grupo: 2, sede: SEDE, cupo: 1, profesores: ['PROFESOR UNO'], sesiones: [{ dia: 'M', inicio: '07:30', fin: '09:20' }], valido: true, nota: { nota: 7, resenas: 30 }, total: 7 },
      ],
    },
    eventos: [
      { t: '2026-12-14T08:00:05.000Z', tipo: 'simulacion', texto: 'Haría matricular MA1103: MA1103 grupo 4: nota 8.2 (157 reseñas), OVIEDO UGALDE NORBERTO' },
      { t: '2026-12-14T08:00:00.000Z', tipo: 'sesion', texto: 'Sesión iniciada en el Sistema de Matrícula' },
    ],
    ultimoCiclo: '2026-12-14T08:00:05.000Z',
  };
}

const g = (materia: string, grupo: number, profesores: string[], sesiones: Grupo['sesiones']): Grupo => ({ materia, grupo, sede: SEDE, cupo: 40, profesores, sesiones });
export const GUIA_DEMO: Grupo[] = [
  g('MA1103', 1, ['MASIS FLORES DAVID'], [{ dia: 'K', inicio: '07:30', fin: '09:20' }, { dia: 'J', inicio: '07:30', fin: '09:20' }]),
  g('MA1103', 4, ['OVIEDO UGALDE NORBERTO'], [{ dia: 'K', inicio: '13:00', fin: '14:50' }, { dia: 'J', inicio: '13:00', fin: '14:50' }]),
  g('CE1104', 1, ['PROFESOR UNO'], [{ dia: 'L', inicio: '13:00', fin: '16:50' }]),
  g('CE1104', 2, [], [{ dia: 'K', inicio: '13:00', fin: '16:50' }]),
];

// Un "preparar" de mentira con estado mutable: abrir => sesión lista; cargarGuia => descargando y luego lista.
export function prepDemo(cfg: () => Config, alImportar: (plan: Plan) => void = () => {}) {
  const estado = { abierto: false, listo: false };
  let guia: GuiaEstado = { fase: 'sin guía', hecho: 0, total: 0, grupos: 0, fallidas: [] };
  const importados: string[] = [];
  const prep: Partial<Preparar> = {
    abrir: async () => void Object.assign(estado, { abierto: true, listo: true }),
    estado: async () => ({ ...estado, guia }),
    guiaEstado: () => guia,
    periodos: async () => [{ key: '2026_V_1', nombre: '2026 - Verano 1' }, { key: '2027_S_1', nombre: '2027 - Semestre 1' }],
    escuelas: async () => [{ valor: 'MI', nombre: 'Escuela De Ingenieria Electromecanica' }],
    planesDe: async () => [{ codigo: 'X999', nombre: 'Plan de prueba' }],
    cargarGuia: (periodo: string) => {
      guia = { fase: 'descargando', periodo, hecho: 1, total: 3, grupos: 0, fallidas: [] };
      setTimeout(() => (guia = { fase: 'lista', periodo, hecho: 3, total: 3, grupos: GUIA_DEMO.length, fallidas: [], fecha: '2026-12-14T08:00:00.000Z' }), 400);
    },
    ideal: () => {
      if (guia.fase !== 'lista') throw new ErrorPreparar('Primero carga la guía de horarios.');
      return calcularIdeal(GUIA_DEMO, cfg(), (m) => `Curso ${m}`, (x) => ({ nota: x.grupo === 4 ? 8.2 : x.profesores.length ? 7 : null, resenas: 30 }));
    },
    importar: async (escuela: string, plan: string) => {
      importados.push(`${escuela}:${plan}`);
      const nuevo: Plan = { codigo: plan, nombre: 'Plan importado', cursos: [{ codigo: 'EE0107', nombre: 'Dibujo técnico', semestre: 1, creditos: 3, requisitos: [], correquisitos: [] }] };
      alImportar(nuevo);
      return nuevo;
    },
  };
  return { prep, estado, importados };
}
