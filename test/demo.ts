import type { Estado } from '../src/bot.ts';

const SEDE = 'CAMPUS TECNOLOGICO CENTRAL CARTAGO';

// Estado de ejemplo para probar la interfaz sin un bot real.
export function estadoDemo(): Estado {
  return {
    activo: true,
    fase: 'vigilando',
    simulacionForzada: false,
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
