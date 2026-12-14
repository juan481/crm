// Estado comercial de una Empresa con semáforo (Abba, dic. 2026 — punto
// "Unificación de Empresas y Clientes"). Si nadie lo fijó a mano
// (Empresa.estadoComercial = null) se deriva de lo que ya hay, así las ~2000
// empresas existentes muestran algo coherente sin backfill.

export const ESTADOS_COMERCIALES = [
  { id: 'LEAD',        label: 'Lead / Prospecto',        color: '#3b82f6', semaforo: 'azul' },
  { id: 'NEGOCIACION', label: 'En negociación',          color: '#f59e0b', semaforo: 'amarillo' },
  { id: 'ACTIVO',      label: 'Cliente activo',          color: '#10b981', semaforo: 'verde' },
  { id: 'NO_APTO',     label: 'Rechazado / No apto',     color: '#ef4444', semaforo: 'rojo' },
] as const

export type EstadoComercial = (typeof ESTADOS_COMERCIALES)[number]['id']

export function esEstadoComercial(v: unknown): v is EstadoComercial {
  return typeof v === 'string' && ESTADOS_COMERCIALES.some(e => e.id === v)
}

export function estadoComercialMeta(id: string) {
  return ESTADOS_COMERCIALES.find(e => e.id === id) ?? ESTADOS_COMERCIALES[0]
}

/** Estado efectivo: el fijado a mano, o el derivado. */
export function estadoComercialEfectivo(e: {
  estadoComercial?: string | null
  isCliente?: boolean | null
  dealsAbiertos?: number | null
}): EstadoComercial {
  if (esEstadoComercial(e.estadoComercial)) return e.estadoComercial
  if (e.isCliente) return 'ACTIVO'
  if ((e.dealsAbiertos ?? 0) > 0) return 'NEGOCIACION'
  return 'LEAD'
}

export const ETAPAS_ABIERTAS = ['LEAD', 'CONTACTADO', 'PROPUESTA', 'NEGOCIACION']
