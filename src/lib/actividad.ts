import { argentinaDayKey, argentinaDateKeyToDayStart, argentinaTimeToInstant } from '@/lib/timezone'

// Actividad e indicadores por persona — una sola fuente para Mi día, el
// Dashboard y el reporte diario de las 09:00 (pedido de Abba, dic. 2026).
//
// Convenciones del CRM que se respetan acá:
//  - Task.dueDate guarda el DÍA como medianoche UTC ("YYYY-MM-DD", ver
//    diaDeAgenda en deal-contacto.ts) → se compara por clave de día.
//  - Una "agenda" es una Task con fecha; si tiene dealId es un seguimiento
//    comercial (lo que muestra el Pipeline como "próxima agenda").
//  - El tiempo registrado sale de estimatedMinutes de las notas (llamadas,
//    reuniones, etc. en empresa, oportunidad o contacto) — es lo que la
//    persona cargó en el CRM, NO el tiempo efectivo de trabajo (eso sale de
//    Asistencia: entrada/salida).

export const ABIERTAS = ['PENDIENTE', 'EN_CURSO']
const ETAPAS_ABIERTAS = ['LEAD', 'CONTACTADO', 'PROPUESTA', 'NEGOCIACION']
const TIPOS_CONTACTO = ['LLAMADA', 'REUNION', 'CHAT', 'CONVERSACION', 'ENVIO_COTIZACION']
// Una nota cuenta como contacto si es de un tipo de contacto, o si la
// persona le cargó minutos (Abba, 16/12: Seba carga sus WhatsApp a clientes
// como "Nota" de 5 min — sumaban al tiempo pero no a "Clientes contactados").
// Las notas sin minutos (internas, altas automáticas) siguen sin contar.
const esContacto = (n: { tipo: string; estimatedMinutes?: number | null }) =>
  TIPOS_CONTACTO.includes(n.tipo) || (n.estimatedMinutes ?? 0) > 0

/** Medianoche UTC de una clave de día — así se guarda Task.dueDate. */
export function dueDateDeDia(dayKey: string): Date {
  return new Date(`${dayKey}T00:00:00.000Z`)
}

/** Instantes [inicio, fin) del día argentino `dayKey`. */
export function rangoDiaAR(dayKey: string): { desde: Date; hasta: Date } {
  const inicio = argentinaDateKeyToDayStart(dayKey)
  const desde = argentinaTimeToInstant(inicio, 0, 0)
  return { desde, hasta: new Date(desde.getTime() + 86_400_000) }
}

export function diasDeAtraso(dueDate: Date | string, hoyKey = argentinaDayKey()): number {
  const due = new Date(dueDate).toISOString().slice(0, 10)
  return Math.round((dueDateDeDia(hoyKey).getTime() - dueDateDeDia(due).getTime()) / 86_400_000)
}

const TASK_SELECT = {
  id: true, title: true, status: true, priority: true, dueDate: true, completedAt: true, createdAt: true,
  assignedToId: true, dealId: true, ticketId: true, empresaId: true,
  assignedTo: { select: { id: true, name: true } },
  empresa: { select: { id: true, name: true } },
  deal: { select: { id: true, title: true } },
}

/** Tareas y agendas vencidas sin resolver. NO desaparecen con el tiempo:
 *  sólo salen de acá cuando se marcan HECHA (Task.completedAt). */
export async function tareasVencidas(db: any, orgId: string, userIds: string[] | null, hoyKey = argentinaDayKey()) {
  const tasks = await db.task.findMany({
    where: {
      organizationId: orgId,
      status: { in: ABIERTAS },
      dueDate: { lt: dueDateDeDia(hoyKey) },
      ...(userIds ? { assignedToId: { in: userIds } } : {}),
    },
    orderBy: { dueDate: 'asc' },
    select: TASK_SELECT,
    take: 500,
  })
  return tasks.map((t: any) => ({ ...t, diasAtraso: diasDeAtraso(t.dueDate, hoyKey), esSeguimiento: !!t.dealId }))
}

/** Tickets abiertos con el SLA vencido (asignados a esas personas). */
export async function ticketsVencidos(db: any, orgId: string, userIds: string[] | null) {
  return db.ticket.findMany({
    where: {
      organizationId: orgId,
      status: { in: ['ABIERTO', 'EN_PROCESO', 'ESPERANDO'] },
      slaDueAt: { lt: new Date() },
      ...(userIds ? { assignedToId: { in: userIds } } : {}),
    },
    orderBy: { slaDueAt: 'asc' },
    select: { id: true, number: true, title: true, slaDueAt: true, assignedTo: { select: { id: true, name: true } }, empresa: { select: { name: true } } },
    take: 200,
  })
}

/** Agendas/tareas con fecha dentro de [desdeKey, hastaKey] (incluido). */
export async function agendaEntre(db: any, orgId: string, userIds: string[] | null, desdeKey: string, hastaKey: string) {
  return db.task.findMany({
    where: {
      organizationId: orgId,
      dueDate: { gte: dueDateDeDia(desdeKey), lte: dueDateDeDia(hastaKey) },
      ...(userIds ? { assignedToId: { in: userIds } } : {}),
    },
    orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
    select: TASK_SELECT,
    take: 1000,
  })
}

export type IndicadoresPersona = {
  leadsActivos: number
  enNegociacion: number
  clientesContactados: number
  cotizacionesRealizadas: number
  cotizacionesEnviadas: number
  ventasConcretadas: number
  agendasDelDia: number
  seguimientosPendientes: number
  tareasVencidas: number
  actividadesPendientes: number
  tareasResueltas: number
  minutosRegistrados: number
}

export type ContactoDelDia = {
  key: string; nombre: string; href: string; hora: string; userName: string | null; tipo: string; notas: number
}

/**
 * Con quién se habló en el día (misma regla que el indicador "Clientes
 * contactados"): una fila por empresa o contacto, con la última hora. Para
 * que el número de Mi día se pueda abrir y ver (pedido de Seba, 16/12).
 */
export async function contactadosDelDia(
  db: any, orgId: string, userIds: string[], dayKey = argentinaDayKey(),
): Promise<ContactoDelDia[]> {
  const { desde, hasta } = rangoDiaAR(dayKey)
  const w = { organizationId: orgId, userId: { in: userIds }, createdAt: { gte: desde, lt: hasta } }
  const base = { tipo: true, estimatedMinutes: true, createdAt: true, user: { select: { name: true } } }
  const [emp, deal, cont] = await Promise.all([
    db.empresaNota.findMany({ where: w, select: { ...base, empresa: { select: { id: true, name: true } } } }),
    db.dealNota.findMany({ where: w, select: { ...base, deal: { select: { empresa: { select: { id: true, name: true } }, contacto: { select: { id: true, firstName: true, lastName: true } } } } } }),
    db.directorioContactoNota.findMany({ where: w, select: { ...base, contacto: { select: { id: true, firstName: true, lastName: true } } } }),
  ])
  const m = new Map<string, ContactoDelDia & { _t: number }>()
  const sumar = (n: any, key: string, nombre: string, href: string) => {
    if (!esContacto(n)) return
    const t = new Date(n.createdAt).getTime()
    const prev = m.get(key)
    const hora = new Date(n.createdAt).toLocaleTimeString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    if (!prev) m.set(key, { key, nombre, href, hora, userName: n.user?.name ?? null, tipo: n.tipo, notas: 1, _t: t })
    else { prev.notas++; if (t > prev._t) Object.assign(prev, { _t: t, hora, tipo: n.tipo, userName: n.user?.name ?? prev.userName }) }
  }
  const nomC = (c: any) => `${c.firstName ?? ''} ${c.lastName ?? ''}`.trim() || 'Contacto'
  for (const n of emp) if (n.empresa) sumar(n, `e:${n.empresa.id}`, n.empresa.name, `/empresas/${n.empresa.id}`)
  for (const n of deal) {
    if (n.deal?.empresa) sumar(n, `e:${n.deal.empresa.id}`, n.deal.empresa.name, `/empresas/${n.deal.empresa.id}`)
    else if (n.deal?.contacto) sumar(n, `c:${n.deal.contacto.id}`, nomC(n.deal.contacto), `/contactos/${n.deal.contacto.id}`)
  }
  for (const n of cont) if (n.contacto) sumar(n, `c:${n.contacto.id}`, nomC(n.contacto), `/contactos/${n.contacto.id}`)
  return Array.from(m.values()).sort((a, b) => b._t - a._t).map(({ _t, ...r }) => r)
}

/**
 * Indicadores de un grupo de personas para el día `dayKey` (los que son
 * "del día") y su estado actual (los que son "pendientes"). Devuelve el
 * total y el detalle por persona, para la vista de equipo del gerente.
 */
export async function indicadores(
  db: any, orgId: string, userIds: string[], dayKey = argentinaDayKey(),
): Promise<{ total: IndicadoresPersona; porPersona: Record<string, IndicadoresPersona> }> {
  const { desde, hasta } = rangoDiaAR(dayKey)
  const hoyDue = dueDateDeDia(dayKey)
  const enUsers = { in: userIds }

  const [deals, cotizaciones, ganados, tasksAbiertas, resueltas, notasEmp, notasDeal, notasCont] = await Promise.all([
    db.deal.findMany({ where: { organizationId: orgId, ownerId: enUsers, stage: { in: ETAPAS_ABIERTAS } }, select: { ownerId: true, stage: true } }),
    db.cotizacion.findMany({ where: { organizationId: orgId, userId: enUsers, createdAt: { gte: desde, lt: hasta } }, select: { userId: true, status: true } }),
    db.deal.findMany({ where: { organizationId: orgId, ownerId: enUsers, stage: 'GANADO', closedAt: { gte: desde, lt: hasta } }, select: { ownerId: true } }),
    db.task.findMany({ where: { organizationId: orgId, assignedToId: enUsers, status: { in: ABIERTAS } }, select: { assignedToId: true, dueDate: true, dealId: true } }),
    db.task.findMany({ where: { organizationId: orgId, assignedToId: enUsers, status: 'HECHA', completedAt: { gte: desde, lt: hasta } }, select: { assignedToId: true } }),
    db.empresaNota.findMany({ where: { organizationId: orgId, userId: enUsers, createdAt: { gte: desde, lt: hasta } }, select: { userId: true, tipo: true, empresaId: true, estimatedMinutes: true } }),
    db.dealNota.findMany({ where: { organizationId: orgId, userId: enUsers, createdAt: { gte: desde, lt: hasta } }, select: { userId: true, tipo: true, estimatedMinutes: true, deal: { select: { empresaId: true, contactoId: true } } } }),
    db.directorioContactoNota.findMany({ where: { organizationId: orgId, userId: enUsers, createdAt: { gte: desde, lt: hasta } }, select: { userId: true, tipo: true, contactoId: true, estimatedMinutes: true } }),
  ])

  const vacio = (): IndicadoresPersona => ({
    leadsActivos: 0, enNegociacion: 0, clientesContactados: 0, cotizacionesRealizadas: 0, cotizacionesEnviadas: 0,
    ventasConcretadas: 0, agendasDelDia: 0, seguimientosPendientes: 0, tareasVencidas: 0, actividadesPendientes: 0,
    tareasResueltas: 0, minutosRegistrados: 0,
  })
  const por: Record<string, IndicadoresPersona> = Object.fromEntries(userIds.map(id => [id, vacio()]))
  const contactados: Record<string, Set<string>> = Object.fromEntries(userIds.map(id => [id, new Set<string>()]))

  for (const d of deals) {
    const p = por[d.ownerId]; if (!p) continue
    if (d.stage === 'LEAD' || d.stage === 'CONTACTADO') p.leadsActivos++
    else p.enNegociacion++
  }
  for (const c of cotizaciones) {
    const p = por[c.userId]; if (!p) continue
    p.cotizacionesRealizadas++
    if (c.status !== 'GUARDADA') p.cotizacionesEnviadas++
  }
  for (const g of ganados) { const p = por[g.ownerId]; if (p) p.ventasConcretadas++ }
  for (const t of tasksAbiertas) {
    const p = por[t.assignedToId]; if (!p) continue
    p.actividadesPendientes++
    if (t.dealId) p.seguimientosPendientes++
    if (t.dueDate) {
      const due = new Date(t.dueDate).getTime()
      if (due < hoyDue.getTime()) p.tareasVencidas++
      else if (due === hoyDue.getTime()) p.agendasDelDia++
    }
  }
  for (const r of resueltas) { const p = por[r.assignedToId]; if (p) p.tareasResueltas++ }
  for (const n of notasEmp) {
    const p = por[n.userId]; if (!p) continue
    p.minutosRegistrados += n.estimatedMinutes || 0
    if (esContacto(n)) contactados[n.userId].add(`e:${n.empresaId}`)
  }
  for (const n of notasDeal) {
    const p = por[n.userId]; if (!p) continue
    p.minutosRegistrados += n.estimatedMinutes || 0
    const k = n.deal?.empresaId ? `e:${n.deal.empresaId}` : n.deal?.contactoId ? `c:${n.deal.contactoId}` : null
    if (k && esContacto(n)) contactados[n.userId].add(k)
  }
  for (const n of notasCont) {
    const p = por[n.userId]; if (!p) continue
    p.minutosRegistrados += n.estimatedMinutes || 0
    if (esContacto(n)) contactados[n.userId].add(`c:${n.contactoId}`)
  }
  for (const id of userIds) por[id].clientesContactados = contactados[id].size

  const total = vacio()
  for (const p of Object.values(por)) {
    for (const k of Object.keys(total) as (keyof IndicadoresPersona)[]) total[k] += p[k]
  }
  return { total, porPersona: por }
}
