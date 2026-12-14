import { indicadores, rangoDiaAR, dueDateDeDia, tareasVencidas, type IndicadoresPersona } from '@/lib/actividad'
import { areaLabel, areaPorRol } from '@/lib/areas'

// Reporte diario de productividad (pedido de Abba, dic. 2026). Una "foto"
// por organización y día que se guarda en ReporteDiario: la usa el mail de
// las 09:00 a la dirección y la sección Reportes (histórico, filtros y
// comparación entre períodos).
//
// Dos clases de números:
//  - DEL DÍA (se suman entre días): contactos, cotizaciones, ventas, tareas
//    resueltas, minutos registrados, jornada, tickets resueltos.
//  - DE ESTADO (foto al momento de generar): leads activos, en negociación,
//    pendientes, vencidas. Si un día se reconstruye después, reflejan el
//    momento en que se generó (queda marcado `reconstruido`).
//
// Tiempo registrado = estimatedMinutes de las notas cargadas en el CRM.
// Jornada = Asistencia (entrada/salida). Son cosas distintas y se muestran
// por separado: el CRM no mide el tiempo efectivo de trabajo.

export type AsistenciaDia = {
  entrada: string | null
  salida: string | null
  minutosJornada: number | null
  ausente: boolean
  tardanza: boolean
}

export type PersonaReporte = {
  id: string
  nombre: string
  rol: string
  area: string | null
  areaLabel: string
  ind: IndicadoresPersona
  asistencia: AsistenciaDia | null
  ticketsResueltos: number
  ticketsCreados: number
  /** null = no hay referencia configurada. Sólo informativo. */
  debajoReferencia: boolean | null
}

export type ReporteDiarioData = {
  version: 1
  fecha: string
  generadoAt: string
  reconstruido: boolean
  umbralMinutos: number | null
  personas: PersonaReporte[]
  org: {
    facturasEmitidas: number
    facturadoPorMoneda: Record<string, number>
    facturasCobradas: number
    cobradoPorMoneda: Record<string, number>
    ticketsNuevos: number
    ticketsResueltos: number
    ticketsVencidosSla: number
    legajosNuevos: number
    legajosActualizados: number
    tareasVencidas: number
  }
}

const STAFF_EXCLUIDO = ['GREMIO', 'CLIENTE', 'SUPPORT_EXTERNAL']

/** Arma la foto de un día. No guarda nada. */
export async function construirReporte(
  db: any,
  orgId: string,
  dayKey: string,
  opts: { reconstruido?: boolean } = {},
): Promise<ReporteDiarioData> {
  const { desde, hasta } = rangoDiaAR(dayKey)
  const org = await db.organization.findUnique({ where: { id: orgId }, select: { reporteUmbralMinutos: true } })
  const umbral: number | null = org?.reporteUmbralMinutos ?? null

  const users = await db.user.findMany({
    where: { organizationId: orgId, status: 'ACTIVE', role: { notIn: STAFF_EXCLUIDO } },
    select: { id: true, name: true, role: true, area: true },
    orderBy: { name: 'asc' },
  })
  const ids = users.map((u: any) => u.id)
  // Día siguiente a `dayKey` para el corte de "vencidas" de ese día.
  const sig = new Date(dueDateDeDia(dayKey).getTime() + 86_400_000).toISOString().slice(0, 10)

  const [ind, asistencias, tkResueltos, tkCreados, tkVencidos, factEmitidas, factCobradas, legNuevos, legAct, vencidas] = await Promise.all([
    ids.length ? indicadores(db, orgId, ids, dayKey) : Promise.resolve({ total: null, porPersona: {} as Record<string, IndicadoresPersona> }),
    db.asistencia.findMany({ where: { organizationId: orgId, fecha: dueDateDeDia(dayKey) }, select: { userId: true, horaEntrada: true, horaSalida: true, ausente: true, tardanza: true } }),
    db.ticket.findMany({ where: { organizationId: orgId, resolvedAt: { gte: desde, lt: hasta } }, select: { assignedToId: true } }),
    db.ticket.findMany({ where: { organizationId: orgId, createdAt: { gte: desde, lt: hasta } }, select: { createdById: true } }),
    db.ticket.count({ where: { organizationId: orgId, status: { in: ['ABIERTO', 'EN_PROCESO', 'ESPERANDO'] }, slaDueAt: { lt: hasta } } }),
    db.invoice.findMany({ where: { organizationId: orgId, createdAt: { gte: desde, lt: hasta } }, select: { amount: true, currency: true } }),
    db.invoice.findMany({ where: { organizationId: orgId, paidAt: { gte: desde, lt: hasta } }, select: { amount: true, currency: true } }),
    db.vigilador.count({ where: { organizationId: orgId, createdAt: { gte: desde, lt: hasta } } }),
    db.vigilador.count({ where: { organizationId: orgId, updatedAt: { gte: desde, lt: hasta }, createdAt: { lt: desde } } }),
    tareasVencidas(db, orgId, null, sig),
  ])

  const asisPor = new Map<string, any>(asistencias.map((a: any) => [a.userId, a]))
  const contar = (rows: any[], key: string) => rows.reduce((m: Record<string, number>, r: any) => {
    if (r[key]) m[r[key]] = (m[r[key]] ?? 0) + 1
    return m
  }, {})
  const resueltosPor = contar(tkResueltos, 'assignedToId')
  const creadosPor = contar(tkCreados, 'createdById')
  const sumar = (rows: any[]) => rows.reduce((m: Record<string, number>, r: any) => {
    const c = r.currency || 'ARS'
    m[c] = Math.round(((m[c] ?? 0) + (r.amount || 0)) * 100) / 100
    return m
  }, {})

  const personas: PersonaReporte[] = users.map((u: any) => {
    const a = asisPor.get(u.id)
    let asistencia: AsistenciaDia | null = null
    if (a) {
      const minutosJornada = a.horaEntrada && a.horaSalida
        ? Math.max(0, Math.round((new Date(a.horaSalida).getTime() - new Date(a.horaEntrada).getTime()) / 60_000))
        : null
      asistencia = {
        entrada: a.horaEntrada ? new Date(a.horaEntrada).toISOString() : null,
        salida: a.horaSalida ? new Date(a.horaSalida).toISOString() : null,
        minutosJornada, ausente: !!a.ausente, tardanza: !!a.tardanza,
      }
    }
    const indP = ind.porPersona[u.id]
    const trabajo = !!asistencia && !asistencia.ausente
    return {
      id: u.id, nombre: u.name, rol: u.role, area: u.area ?? null, areaLabel: areaLabel(u.area ?? areaPorRol(u.role)),
      ind: indP,
      asistencia,
      ticketsResueltos: resueltosPor[u.id] ?? 0,
      ticketsCreados: creadosPor[u.id] ?? 0,
      // Sólo se evalúa si hay referencia Y la persona fichó ese día.
      debajoReferencia: umbral != null && trabajo ? indP.minutosRegistrados < umbral : null,
    }
  })

  return {
    version: 1,
    fecha: dayKey,
    generadoAt: new Date().toISOString(),
    reconstruido: !!opts.reconstruido,
    umbralMinutos: umbral,
    personas,
    org: {
      facturasEmitidas: factEmitidas.length,
      facturadoPorMoneda: sumar(factEmitidas),
      facturasCobradas: factCobradas.length,
      cobradoPorMoneda: sumar(factCobradas),
      ticketsNuevos: tkCreados.length,
      ticketsResueltos: tkResueltos.length,
      ticketsVencidosSla: tkVencidos,
      legajosNuevos: legNuevos,
      legajosActualizados: legAct,
      tareasVencidas: vencidas.length,
    },
  }
}

/** Genera y guarda (o pisa) la foto del día. */
export async function guardarReporte(db: any, orgId: string, dayKey: string, opts: { reconstruido?: boolean } = {}) {
  const data = await construirReporte(db, orgId, dayKey, opts)
  const fecha = dueDateDeDia(dayKey)
  return db.reporteDiario.upsert({
    where: { organizationId_fecha: { organizationId: orgId, fecha } },
    create: { organizationId: orgId, fecha, data },
    update: { data },
  })
}

// ── Formato ────────────────────────────────────────────────────────────

export function fmtMinutos(min: number | null | undefined): string {
  if (min == null) return '—'
  const h = Math.floor(min / 60), m = Math.round(min % 60)
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`
}

function fmtHora(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'America/Argentina/Buenos_Aires' })
}

function fmtMonedas(m: Record<string, number>): string {
  const partes = Object.entries(m).map(([c, v]) => `${c === 'USD' ? 'US$' : '$'} ${v.toLocaleString('es-AR', { maximumFractionDigits: 2 })}`)
  return partes.length ? partes.join(' + ') : '$ 0'
}

/** Cuerpo de texto del mail (buildEmailHtml lo convierte a HTML). */
export function textoReporte(r: ReporteDiarioData, linkReportes: string): string {
  const bloques: string[] = []
  const porArea = new Map<string, PersonaReporte[]>()
  for (const p of r.personas) {
    const k = p.areaLabel
    if (!porArea.has(k)) porArea.set(k, [])
    porArea.get(k)!.push(p)
  }

  for (const [area, personas] of Array.from(porArea.entries())) {
    const lineas = personas.map(p => {
      const i = p.ind
      const partes: string[] = []
      if (p.asistencia?.ausente) partes.push('ausente')
      else if (p.asistencia) partes.push(`jornada ${fmtMinutos(p.asistencia.minutosJornada)} (${fmtHora(p.asistencia.entrada)}–${fmtHora(p.asistencia.salida)})${p.asistencia.tardanza ? ' tarde' : ''}`)
      else partes.push('sin fichada')
      partes.push(`registrado en CRM ${fmtMinutos(i.minutosRegistrados)}`)
      if (i.clientesContactados) partes.push(`${i.clientesContactados} contactados`)
      if (i.cotizacionesRealizadas) partes.push(`${i.cotizacionesRealizadas} cotizaciones (${i.cotizacionesEnviadas} enviadas)`)
      if (i.ventasConcretadas) partes.push(`${i.ventasConcretadas} ventas`)
      if (i.tareasResueltas) partes.push(`${i.tareasResueltas} tareas resueltas`)
      if (p.ticketsResueltos) partes.push(`${p.ticketsResueltos} tickets resueltos`)
      if (i.tareasVencidas) partes.push(`⚠️ ${i.tareasVencidas} vencidas`)
      if (p.debajoReferencia) partes.push(`debajo de la referencia de ${fmtMinutos(r.umbralMinutos)}`)
      return `  ${p.nombre}: ${partes.join(' · ')}`
    })
    bloques.push(`${area.toUpperCase()}\n${lineas.join('\n')}`)
  }

  const o = r.org
  bloques.push(
    'GENERAL\n' +
    `  Facturación: ${o.facturasEmitidas} emitidas (${fmtMonedas(o.facturadoPorMoneda)}) · ${o.facturasCobradas} cobradas (${fmtMonedas(o.cobradoPorMoneda)})\n` +
    `  Tickets: ${o.ticketsNuevos} nuevos · ${o.ticketsResueltos} resueltos · ${o.ticketsVencidosSla} con SLA vencido\n` +
    `  Legajos: ${o.legajosNuevos} altas · ${o.legajosActualizados} actualizados\n` +
    `  Tareas y agendas vencidas sin resolver: ${o.tareasVencidas}`,
  )
  bloques.push(
    'El tiempo registrado es lo que cada persona cargó en el CRM (llamadas, reuniones, notas); ' +
    'la jornada sale de la asistencia. No miden lo mismo.' +
    (r.umbralMinutos != null ? ` La referencia de ${fmtMinutos(r.umbralMinutos)} es orientativa.` : ''),
  )
  bloques.push(`Histórico, filtros y comparación: ${linkReportes}`)
  return bloques.join('\n\n')
}
