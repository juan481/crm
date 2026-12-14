// Sectores de la empresa — usados por la jerarquía de usuarios (User.area),
// las derivaciones de tickets (Ticket.areaOrigen/areaDestino,
// TicketDerivacion) y el reporte diario. Texto libre en la base (mismo
// criterio que condicionIva/país): sumar un sector no pide migración.
// Pedido de Abba (dic. 2026): Ventas, RRHH, Administración, Técnica y
// Seguridad física; la gerencia de Operaciones y Finanzas cae en
// Administración.

export const AREAS = [
  { id: 'COMERCIAL',        label: 'Ventas / Comercial' },
  { id: 'ADMINISTRACION',   label: 'Administración y Finanzas' },
  { id: 'RRHH',             label: 'Recursos Humanos' },
  { id: 'TECNICA',          label: 'Técnica' },
  { id: 'SEGURIDAD_FISICA', label: 'Seguridad física' },
] as const

export type AreaId = (typeof AREAS)[number]['id']

export function esArea(v: unknown): v is AreaId {
  return typeof v === 'string' && AREAS.some(a => a.id === v)
}

export function areaLabel(id: string | null | undefined): string {
  if (!id) return 'Sin sector'
  return AREAS.find(a => a.id === id)?.label ?? id
}

// Área por defecto según el rol, sólo para mostrar/agrupar a quien todavía
// no tiene User.area cargado. Nunca se usa para dar permisos.
export function areaPorRol(role: string): AreaId | null {
  switch (role) {
    case 'SELLER': return 'COMERCIAL'
    case 'ADMINISTRATIVO': return 'ADMINISTRACION'
    case 'HR': return 'RRHH'
    case 'TECHNICIAN': return 'TECNICA'
    default: return null
  }
}
