import { argentinaDateKeyToDayStart, argentinaTimeToInstant } from '@/lib/timezone'
import { isValidHoraStr } from '@/lib/asistencia-turnos'

export interface LegajoFranja {
  fila: number
  horaEntrada: string // "HH:MM"
  horaSalida: string  // "HH:MM"
  puesto: string | null
}

// Las 4 filas reales de la planilla rotativa mensual de seguridad física:
// 3 franjas de 8hs (suelen cubrirse en dupla) + 2ª fila nocturna 22:00–06:00
// (guardia individual). Cada organización puede renombrar, agregar o quitar
// filas desde /legajos/turnos (se persiste en Organization.legajosFranjas).
export const DEFAULT_LEGAJOS_FRANJAS: LegajoFranja[] = [
  { fila: 1, horaEntrada: '06:00', horaSalida: '14:00', puesto: null },
  { fila: 2, horaEntrada: '14:00', horaSalida: '22:00', puesto: null },
  { fila: 3, horaEntrada: '22:00', horaSalida: '06:00', puesto: null },
  { fila: 4, horaEntrada: '22:00', horaSalida: '06:00', puesto: 'Guardia individual' },
]

export function sanitizeLegajosFranjas(raw: unknown): LegajoFranja[] {
  if (!Array.isArray(raw) || raw.length === 0) return DEFAULT_LEGAJOS_FRANJAS
  const out: LegajoFranja[] = []
  const usedFilas = new Set<number>()
  for (let i = 0; i < raw.length && out.length < 16; i++) {
    const r = raw[i] as Record<string, unknown> | null
    if (!r || typeof r !== 'object') continue
    const horaEntrada = typeof r.horaEntrada === 'string' ? r.horaEntrada.trim() : ''
    const horaSalida = typeof r.horaSalida === 'string' ? r.horaSalida.trim() : ''
    if (!isValidHoraStr(horaEntrada) || !isValidHoraStr(horaSalida)) continue
    let fila = Math.max(1, Math.floor(Number(r.fila)) || (i + 1))
    while (usedFilas.has(fila)) fila++
    usedFilas.add(fila)
    const puesto = typeof r.puesto === 'string' && r.puesto.trim() ? r.puesto.trim().slice(0, 60) : null
    out.push({ fila, horaEntrada, horaSalida, puesto })
  }
  return out.length > 0 ? out : DEFAULT_LEGAJOS_FRANJAS
}

function nextCalendarDateKey(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number)
  const next = new Date(Date.UTC(y, m - 1, d + 1))
  return next.toISOString().slice(0, 10)
}

/**
 * Convierte `(fecha "YYYY-MM-DD", horaEntrada "HH:MM", horaSalida "HH:MM")`
 * a instantes reales en hora Argentina. Si `horaSalida <= horaEntrada`
 * (ej. turno nocturno `22:00` a `06:00`), la salida cae automáticamente en
 * el día calendario siguiente (+1 día), dando las 8hs reales del turno.
 */
export function buildTurnoInstants(
  fechaKey: string,
  horaEntrada: string | null | undefined,
  horaSalida: string | null | undefined,
): { fechaDayStart: Date; entradaInstant: Date | null; salidaInstant: Date | null } {
  const fechaDayStart = argentinaDateKeyToDayStart(fechaKey)
  let entradaInstant: Date | null = null
  let salidaInstant: Date | null = null

  let entMin: number | null = null
  if (horaEntrada && isValidHoraStr(horaEntrada)) {
    const [h, m] = horaEntrada.split(':').map(Number)
    entMin = h * 60 + m
    entradaInstant = argentinaTimeToInstant(fechaDayStart, h, m)
  }

  if (horaSalida && isValidHoraStr(horaSalida)) {
    const [h, m] = horaSalida.split(':').map(Number)
    const salMin = h * 60 + m
    const crossesMidnight = entMin !== null && salMin <= entMin
    const salidaDayStart = crossesMidnight
      ? argentinaDateKeyToDayStart(nextCalendarDateKey(fechaKey))
      : fechaDayStart
    salidaInstant = argentinaTimeToInstant(salidaDayStart, h, m)
  }

  return { fechaDayStart, entradaInstant, salidaInstant }
}

export function formatHoraAR(iso: string | Date | null | undefined): string {
  if (!iso) return ''
  return new Date(iso).toLocaleTimeString('es-AR', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'America/Argentina/Buenos_Aires',
  })
}
