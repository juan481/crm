import { argentinaDateKeyToDayStart, argentinaTimeToInstant } from '@/lib/timezone'
import { isValidHoraStr } from '@/lib/asistencia-turnos'

export interface LegajoFranja {
  fila: number
  horaEntrada: string // "HH:MM"
  horaSalida: string  // "HH:MM"
  puesto: string | null
}

// Paleta curada de colores de objetivos (alto contraste en modo claro y oscuro).
export const OBJETIVO_COLORS = [
  '#3b82f6', // Azul (Petrosurco)
  '#f59e0b', // Ámbar (Hotel Howard Johnson)
  '#10b981', // Esmeralda (Terrenos La Loma)
  '#8b5cf6', // Violeta
  '#ec4899', // Rosa
  '#06b6d4', // Cian
  '#ef4444', // Rojo
  '#84cc16', // Lima
] as const

export const DEFAULT_LEGAJOS_FRANJAS: LegajoFranja[] = [
  { fila: 1, horaEntrada: '06:00', horaSalida: '14:00', puesto: null },
  { fila: 2, horaEntrada: '14:00', horaSalida: '22:00', puesto: null },
  { fila: 3, horaEntrada: '22:00', horaSalida: '06:00', puesto: null },
  { fila: 4, horaEntrada: '22:00', horaSalida: '06:00', puesto: 'Guardia individual' },
]

export function sanitizeObjetivoColor(raw: unknown): string {
  if (typeof raw === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.trim())) {
    return raw.trim().toLowerCase()
  }
  return OBJETIVO_COLORS[0]
}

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

export function nextCalendarDateKey(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number)
  const next = new Date(Date.UTC(y, m - 1, d + 1))
  return next.toISOString().slice(0, 10)
}

export function prevCalendarDateKey(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number)
  const prev = new Date(Date.UTC(y, m - 1, d - 1))
  return prev.toISOString().slice(0, 10)
}

/**
 * Convierte `(fecha "YYYY-MM-DD", horaEntrada "HH:MM", horaSalida "HH:MM")`
 * a instantes reales en hora Argentina. Si `horaSalida <= horaEntrada`
 * (ej. `22:00` a `06:00`, `19:00` a `01:00` o `20:00` a `02:00`), la salida
 * cae automáticamente en el día calendario siguiente (+1 día).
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

export function formatHoraAR(iso: string | number | Date | null | undefined): string {
  if (iso === null || iso === undefined || iso === '') return ''
  return new Date(iso).toLocaleTimeString('es-AR', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'America/Argentina/Buenos_Aires',
  })
}

export function formatFechaHoraAR(iso: string | number | Date): string {
  const d = new Date(iso)
  const day = d.toLocaleDateString('es-AR', {
    day: '2-digit',
    month: '2-digit',
    timeZone: 'America/Argentina/Buenos_Aires',
  })
  return `${day} ${formatHoraAR(d)}`
}

export interface TurnoExistenteParaValidar {
  id: string
  vigiladorId: string
  horaEntrada: string | Date | null
  horaSalida: string | Date | null
  objetivoNombre?: string | null
  lugarTrabajo?: string | null
}

export type ConflictoHorario =
  | { ok: true }
  | {
      ok: false
      kind: 'SUPERPOSICION' | 'SIN_DESCANSO'
      reason: string
      conflictingTurnoId: string
      objetivoNombre: string
    }

const round1 = (n: number) => Math.round(n * 10) / 10

/**
 * Valida que asignar un turno `[candEntrada, candSalida)` a un vigilador:
 *  1) No se superponga en horario con ningún otro turno suyo (en este u otro objetivo).
 *  2) Respete el descanso mínimo antes y después: al menos `Math.max(pisoDescansoHoras, horasTrabajadasDelTurnoSaliente)`
 *     horas entre la salida de un turno y la entrada del siguiente (por ej., si trabajó 8 hs,
 *     tiene que descansar al menos 8 hs antes de entrar a otro turno).
 */
export function evaluarConflictoHorario(opts: {
  candEntrada: Date
  candSalida: Date
  existingTurnos: TurnoExistenteParaValidar[]
  ignoreTurnoIds?: Set<string>
  pisoDescansoHoras?: number
}): ConflictoHorario {
  const candStart = opts.candEntrada.getTime()
  const candEnd = opts.candSalida.getTime()
  if (!(candEnd > candStart)) return { ok: true }

  const piso = Math.max(0, Number(opts.pisoDescansoHoras ?? 8))
  const candDurH = (candEnd - candStart) / 3_600_000

  // Primero chequear superposiciones directas (prioridad más alta que descanso).
  for (const t of opts.existingTurnos) {
    if (opts.ignoreTurnoIds?.has(t.id)) continue
    if (!t.horaEntrada || !t.horaSalida) continue
    const exStart = new Date(t.horaEntrada).getTime()
    const exEnd = new Date(t.horaSalida).getTime()
    if (!(exEnd > exStart)) continue

    const sitLabel = t.objetivoNombre || t.lugarTrabajo || 'otro turno'
    if (candStart < exEnd && exStart < candEnd) {
      return {
        ok: false,
        kind: 'SUPERPOSICION',
        conflictingTurnoId: t.id,
        objetivoNombre: sitLabel,
        reason: `Superposición de horario: ya cubre ${sitLabel} (${formatFechaHoraAR(exStart)} a ${formatHoraAR(exEnd)})`,
      }
    }
  }

  // Después chequear descanso mínimo respecto al turno anterior y al siguiente.
  for (const t of opts.existingTurnos) {
    if (opts.ignoreTurnoIds?.has(t.id)) continue
    if (!t.horaEntrada || !t.horaSalida) continue
    const exStart = new Date(t.horaEntrada).getTime()
    const exEnd = new Date(t.horaSalida).getTime()
    if (!(exEnd > exStart)) continue

    const sitLabel = t.objetivoNombre || t.lugarTrabajo || 'otro turno'
    const exDurH = (exEnd - exStart) / 3_600_000

    // Caso A: `t` terminó antes de `cand`
    if (exEnd <= candStart) {
      const restH = (candStart - exEnd) / 3_600_000
      const reqH = Math.max(piso, exDurH)
      if (restH < reqH - 1e-6) {
        return {
          ok: false,
          kind: 'SIN_DESCANSO',
          conflictingTurnoId: t.id,
          objetivoNombre: sitLabel,
          reason: `Sin descanso mínimo: sale ${formatFechaHoraAR(exEnd)} de ${sitLabel} (${round1(restH)} hs de descanso, requiere ${round1(reqH)} hs)`,
        }
      }
    }

    // Caso B: `cand` termina antes de que arranque `t`
    if (candEnd <= exStart) {
      const restH = (exStart - candEnd) / 3_600_000
      const reqH = Math.max(piso, candDurH)
      if (restH < reqH - 1e-6) {
        return {
          ok: false,
          kind: 'SIN_DESCANSO',
          conflictingTurnoId: t.id,
          objetivoNombre: sitLabel,
          reason: `Sin descanso mínimo: entra ${formatFechaHoraAR(exStart)} en ${sitLabel} (${round1(restH)} hs de descanso, requiere ${round1(reqH)} hs)`,
        }
      }
    }
  }

  return { ok: true }
}
