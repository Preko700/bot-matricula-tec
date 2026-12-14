export type Dia = 'L' | 'K' | 'M' | 'J' | 'V' | 'S';
export type Sesion = { dia: Dia; inicio: string; fin: string };
export type Horario = Partial<Record<Dia, Record<string, 'pref' | 'bloq'>>>;

export const mins = (hhmm: string): number => {
  const [h, m] = hhmm.split(':');
  return Number(h) * 60 + Number(m);
};

// Intervalos semiabiertos [inicio, fin): 07:30–10:20 y 10:20–12:00 no chocan.
const solapa = (a: Sesion, b: Sesion): boolean =>
  a.dia === b.dia && mins(a.inicio) < mins(b.fin) && mins(b.inicio) < mins(a.fin);

export const chocan = (a: Sesion[], b: Sesion[]): boolean => a.some((x) => b.some((y) => solapa(x, y)));

// Minutos de la sesión que caen dentro de la hora `h` (0..23) del día.
const minutosEnHora = (s: Sesion, h: number): number =>
  Math.max(0, Math.min(mins(s.fin), (h + 1) * 60) - Math.max(mins(s.inicio), h * 60));

const horasMarcadas = (h: Horario, dia: Dia, valor: 'pref' | 'bloq'): number[] =>
  Object.entries(h[dia] ?? {})
    .filter(([, v]) => v === valor)
    .map(([hora]) => Number(hora));

export const violaBloqueo = (sesiones: Sesion[], h: Horario): boolean =>
  sesiones.some((s) => horasMarcadas(h, s.dia, 'bloq').some((hora) => minutosEnHora(s, hora) > 0));

export const fraccionPreferida = (sesiones: Sesion[], h: Horario): number => {
  const total = sesiones.reduce((a, s) => a + mins(s.fin) - mins(s.inicio), 0);
  if (total <= 0) return 0;
  const pref = sesiones.reduce(
    (a, s) => a + horasMarcadas(h, s.dia, 'pref').reduce((b, hora) => b + minutosEnHora(s, hora), 0),
    0,
  );
  return pref / total;
};
