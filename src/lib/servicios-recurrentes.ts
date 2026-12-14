// Servicios recurrentes / abonos — constantes y helpers compartidos entre la
// UI (/servicios, ficha de empresa) y el backend (API + cron de facturación).

export type Ciclo = 'MENSUAL' | 'TRIMESTRAL' | 'SEMESTRAL' | 'ANUAL' | 'UNICO'
export type EstadoServicio = 'ACTIVO' | 'PAUSADO' | 'BAJA'
export type ModoLicencia = 'SAAS' | 'PERPETUA' | 'NINGUNA'

export const CICLO_LABEL: Record<Ciclo, string> = {
  MENSUAL: 'Mensual',
  TRIMESTRAL: 'Trimestral',
  SEMESTRAL: 'Semestral',
  ANUAL: 'Anual',
  UNICO: 'Pago único',
}

// Meses que cubre cada ciclo — para normalizar cualquier monto a "por mes"
// (MRR). UNICO no es recurrente: no suma al MRR.
export const CICLO_MESES: Record<Ciclo, number> = {
  MENSUAL: 1, TRIMESTRAL: 3, SEMESTRAL: 6, ANUAL: 12, UNICO: 0,
}

export const CICLO_OPTIONS = (Object.keys(CICLO_LABEL) as Ciclo[]).map((value) => ({
  value, label: CICLO_LABEL[value],
}))

export const ESTADO_LABEL: Record<EstadoServicio, string> = {
  ACTIVO: 'Activo', PAUSADO: 'Pausado', BAJA: 'De baja',
}
export const ESTADO_OPTIONS = (Object.keys(ESTADO_LABEL) as EstadoServicio[]).map((value) => ({
  value, label: ESTADO_LABEL[value],
}))

export const MODO_LICENCIA_LABEL: Record<ModoLicencia, string> = {
  SAAS: 'SaaS (suscripción)', PERPETUA: 'Perpetua', NINGUNA: 'No aplica',
}
export const MODO_LICENCIA_OPTIONS = (Object.keys(MODO_LICENCIA_LABEL) as ModoLicencia[]).map((value) => ({
  value, label: MODO_LICENCIA_LABEL[value],
}))

// Canal / origen del ingreso — lista curada (crece sin migración, el campo es
// texto libre). Sirve para separar el MRR por de dónde viene la plata.
export const CANAL_OPTIONS = ['CRM', 'Instalación', 'Otro']

// Monedas soportadas en abonos (mismas que el resto de la facturación).
export const MONEDAS_VALIDAS = ['USD', 'ARS', 'EUR', 'MXN', 'CLP', 'COP', 'UYU', 'BRL']
export function sanitizeMoneda(raw: unknown): string {
  const m = typeof raw === 'string' ? raw.trim().toUpperCase() : ''
  return MONEDAS_VALIDAS.includes(m) ? m : 'USD'
}

export function clampDiaVencimiento(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isFinite(n)) return 10
  return Math.min(28, Math.max(1, Math.round(n)))
}

// Forma mínima que necesitan los helpers de facturación (así sirve tanto para
// el registro de Prisma como para objetos parciales de la UI).
export interface AbonoBillingShape {
  monto: number
  ciclo: Ciclo
  estado: EstadoServicio
  contratoInicio?: Date | string | null
  contratoFin?: Date | string | null
  createdAt?: Date | string | null
}

function toDate(v: Date | string | null | undefined): Date | null {
  if (!v) return null
  const d = v instanceof Date ? v : new Date(v)
  return isNaN(d.getTime()) ? null : d
}

// Monto normalizado a "por mes". UNICO devuelve 0 (no es recurrente).
export function montoMensualizado(abono: Pick<AbonoBillingShape, 'monto' | 'ciclo'>): number {
  const meses = CICLO_MESES[abono.ciclo] ?? 1
  if (meses === 0) return 0
  return abono.monto / meses
}

// ¿Este abono genera factura en el mes calendario de `argToday`?
// `argToday` tiene que ser un inicio de día ARGENTINA (ver argentinaDayStart):
// se leen sólo los getters UTC, que sobre ese valor representan el día argentino.
export function abonoFacturaEsteMes(
  abono: AbonoBillingShape,
  argToday: Date,
): boolean {
  if (abono.estado !== 'ACTIVO') return false
  if (abono.ciclo === 'UNICO') return false
  if (!(abono.monto > 0)) return false

  const y = argToday.getUTCFullYear()
  const m = argToday.getUTCMonth() // 0–11
  const ym = y * 12 + m

  const inicio = toDate(abono.contratoInicio)
  if (inicio) {
    const inicioYm = inicio.getUTCFullYear() * 12 + inicio.getUTCMonth()
    if (ym < inicioYm) return false
  }

  const fin = toDate(abono.contratoFin)
  if (fin) {
    const finYm = fin.getUTCFullYear() * 12 + fin.getUTCMonth()
    if (ym > finYm) return false // el mes del fin todavía se factura
  }

  if (abono.ciclo === 'MENSUAL') return true

  // Trimestral / semestral / anual: factura en los meses "aniversario" del
  // ancla (inicio de contrato, o alta del abono si no hay inicio cargado).
  const ancla = inicio ?? toDate(abono.createdAt) ?? argToday
  const anclaMonth = ancla.getUTCMonth()
  const step = abono.ciclo === 'TRIMESTRAL' ? 3 : abono.ciclo === 'SEMESTRAL' ? 6 : 12
  return (((m - anclaMonth) % step) + step) % step === 0
}

// Días hasta el fin de contrato (negativo si ya venció, null si no tiene fin).
export function diasHastaFin(contratoFin: Date | string | null | undefined, from: Date = new Date()): number | null {
  const fin = toDate(contratoFin)
  if (!fin) return null
  const day = 24 * 60 * 60 * 1000
  return Math.ceil((fin.getTime() - from.getTime()) / day)
}

// N° de abonado del Ultra (la licencia de monitoreo de Abba) — formato
// "dealer + número", ej. "ABB3434" (Seba, 25/10: ABB es el dealer, 3434 el
// abonado). Se guarda canónico: mayúsculas, sin espacios ni guiones ("abb
// 3434" y "ABB-3434" quedan "ABB3434"). null = vacío; '' (string vacío) =
// formato inválido (el llamador devuelve el 400).
export const ABONADO_FORMATO = /^[0-9A-Z]{2,20}$/
export function normalizarAbonado(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const s = v.trim().toUpperCase().replace(/[\s-]+/g, '')
  if (!s) return null
  return ABONADO_FORMATO.test(s) ? s : ''
}

// Ajuste periódico de abonos (AjusteAbono) — cada cuántos meses.
export const AJUSTE_CADA_MESES_OPTIONS = [
  { value: '3', label: 'Cada 3 meses (trimestral)' },
  { value: '6', label: 'Cada 6 meses' },
  { value: '12', label: 'Cada 12 meses' },
]

// Suma `meses` a una fecha-clave "YYYY-MM-DD" (sin pasar por timezone) y
// devuelve otra fecha-clave. Día 31 + 3 meses → se recorta al último día
// del mes destino (ej. 30/11 → 28/02).
export function sumarMesesDateKey(dateKey: string, meses: number): string {
  const [y, m, d] = dateKey.slice(0, 10).split('-').map(Number)
  const total = (m - 1) + meses
  const ny = y + Math.floor(total / 12)
  const nm = ((total % 12) + 12) % 12
  const ultimoDia = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate()
  const nd = Math.min(d, ultimoDia)
  return `${ny}-${String(nm + 1).padStart(2, '0')}-${String(nd).padStart(2, '0')}`
}

// ── Tipo de servicio (sólo UI) ─────────────────────────────────────────────
// Pedido de Abba (Seba, 27/10): el formulario pedía los mismos campos para
// todo, y la mitad no aplica según qué se vende. No es una columna: sale de
// modoLicencia + incluyeMonitoreo, así los abonos viejos se clasifican solos.
export type TipoServicio = 'MONITOREO' | 'SAAS' | 'PERPETUA' | 'OTRO'

export const TIPOS_SERVICIO: { value: TipoServicio; label: string; hint: string }[] = [
  { value: 'MONITOREO', label: 'Monitoreo 24/7', hint: 'Abono mensual de monitoreo — lo indispensable es el N° de abonado.' },
  { value: 'SAAS', label: 'Licencia SaaS', hint: 'Software por suscripción — código de Dealer y módulos contratados.' },
  { value: 'PERPETUA', label: 'Licencia perpetua', hint: 'Licencia de compra única con serial y puestos.' },
  { value: 'OTRO', label: 'Otro servicio', hint: 'Mantenimiento, soporte, cualquier otro abono.' },
]

export function tipoDeServicio(s: { modoLicencia: string; incluyeMonitoreo: boolean }): TipoServicio {
  if (s.modoLicencia === 'SAAS') return 'SAAS'
  if (s.modoLicencia === 'PERPETUA') return 'PERPETUA'
  return s.incluyeMonitoreo ? 'MONITOREO' : 'OTRO'
}

// Código de Dealer de una licencia SaaS: 3 letras + 3 números ("ABC123").
// Mismo contrato que normalizarAbonado: null = vacío, '' = formato inválido.
export const DEALER_FORMATO = /^[A-Z]{3}\d{3}$/
export function normalizarDealer(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const s = v.trim().toUpperCase().replace(/[\s-]+/g, '')
  if (!s) return null
  return DEALER_FORMATO.test(s) ? s : ''
}

// Módulos y aplicaciones de una licencia SaaS — lista libre, sin repetidos.
export function normalizarModulos(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  const out: string[] = []
  for (const x of v) {
    const s = typeof x === 'string' ? x.trim().slice(0, 60) : ''
    if (s && !out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s)
  }
  return out.slice(0, 40)
}

// ── Promociones y aumentos programados (Abba, dic. 2026) ───────────────────
// Ej. del pedido: monitoreo 24 h a $34.990, 3 meses bonificados (paga desde
// el 4°), aumento programado a $39.990 desde marzo. Todo por MES calendario
// (igual que abonoFacturaEsteMes). Orden de prioridad:
//   1. Antes del mes de fechaPrimerCobro → no se cobra.
//   2. Dentro de los primeros promoMeses (desde contratoInicio, o el alta) →
//      promoMonto (null/0 = bonificado, no se factura).
//   3. El último tramo cuyo `desde` ya llegó → su monto.
//   4. Si no, el monto del servicio.
// Para Mercado Pago (débito automático) esto se traduce en un PUT al
// preapproval cuando cambia el monto — se hace cuando ABBA active su cuenta.

export interface PrecioShape {
  monto: number
  contratoInicio?: Date | string | null
  createdAt?: Date | string | null
  promoMeses?: number | null
  promoMonto?: number | null
  fechaPrimerCobro?: Date | string | null
  tramos?: { desde: Date | string; monto: number; nota?: string | null }[]
}

export type MotivoMonto = 'ANTES_PRIMER_COBRO' | 'PROMO' | 'TRAMO' | 'BASE'

function ymDe(d: Date): number { return d.getUTCFullYear() * 12 + d.getUTCMonth() }

export function montoVigente(abono: PrecioShape, argToday: Date): { monto: number; motivo: MotivoMonto; detalle: string } {
  const ym = ymDe(argToday)
  const primerCobro = toDate(abono.fechaPrimerCobro)
  if (primerCobro && ym < ymDe(primerCobro)) {
    return { monto: 0, motivo: 'ANTES_PRIMER_COBRO', detalle: `Empieza a cobrarse en ${primerCobro.toISOString().slice(0, 7)}` }
  }
  const inicio = toDate(abono.contratoInicio) ?? toDate(abono.createdAt)
  if (abono.promoMeses && abono.promoMeses > 0 && inicio && ym - ymDe(inicio) < abono.promoMeses) {
    const m = abono.promoMonto ?? 0
    const mes = ym - ymDe(inicio) + 1
    return { monto: m, motivo: 'PROMO', detalle: m > 0 ? `Promoción (mes ${mes} de ${abono.promoMeses})` : `Bonificado (mes ${mes} de ${abono.promoMeses})` }
  }
  const tramo = (abono.tramos ?? [])
    .map(t => ({ ...t, d: toDate(t.desde) }))
    .filter((t): t is typeof t & { d: Date } => !!t.d && ymDe(t.d) <= ym)
    .sort((a, b) => b.d.getTime() - a.d.getTime())[0]
  if (tramo) return { monto: tramo.monto, motivo: 'TRAMO', detalle: tramo.nota || `Precio desde ${tramo.d.toISOString().slice(0, 7)}` }
  return { monto: abono.monto, motivo: 'BASE', detalle: 'Precio del servicio' }
}

/** Tramos válidos desde el body de la API: [{ desde: 'YYYY-MM-DD', monto, nota? }]. */
export function normalizarTramos(raw: unknown): { desde: Date; monto: number; nota: string | null }[] | null {
  if (!Array.isArray(raw)) return null
  const out: { desde: Date; monto: number; nota: string | null }[] = []
  for (const t of raw.slice(0, 24)) {
    if (!t || typeof t !== 'object') continue
    const desdeStr = typeof (t as any).desde === 'string' ? (t as any).desde.slice(0, 10) : ''
    const monto = Number((t as any).monto)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(desdeStr) || !Number.isFinite(monto) || monto <= 0) continue
    const nota = typeof (t as any).nota === 'string' ? (t as any).nota.trim().slice(0, 200) || null : null
    out.push({ desde: new Date(`${desdeStr}T00:00:00.000Z`), monto, nota })
  }
  return out.sort((a, b) => a.desde.getTime() - b.desde.getTime())
}
