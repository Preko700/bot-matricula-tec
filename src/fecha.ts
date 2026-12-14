// El Sistema de Matrícula manda las fechas como "12/14/2026 01:30:00": mes/día/año y hora de 12 horas SIN a. m./p. m.
// Las citas son en horario de oficina, así que 7–11 son de la mañana, 12 es mediodía y 1–6 son de la tarde.
// Si trae a. m./p. m. se respeta; un formato ISO (24 h) se deja como viene. Devuelve milisegundos (hora local) o NaN.
export function fechaTEC(texto: string | undefined): number {
  const t = String(texto ?? '').trim();
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2}):(\d{2})(?: ?(a|p)\.? ?m\.?)?$/i.exec(t);
  if (!m) return Date.parse(t);
  const [mes, dia, anio, h12, min, seg] = [m[1], m[2], m[3], m[4], m[5], m[6]].map(Number) as [number, number, number, number, number, number];
  const sufijo = m[7]?.toLowerCase();
  let h = h12;
  if (sufijo) h = (h12 % 12) + (sufijo === 'p' ? 12 : 0);
  else if (h12 >= 1 && h12 <= 6) h = h12 + 12;
  return new Date(anio, mes - 1, dia, h, min, seg).getTime();
}
