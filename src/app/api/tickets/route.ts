import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser, getCurrentUserAny } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { areaPorRol } from '@/lib/areas'
import { SLA_HOURS } from '@/lib/tickets'
import { fireWebhook } from '@/lib/webhooks'
import { notifyCollaboratorAdded } from '@/lib/collaborator-notifications'
import { notifyTicketCreated } from '@/lib/ticket-notifications'
import { ticketInvolvesUser } from '@/lib/assignment-scope'
import { roleHasModule } from '@/lib/module-access'

export const dynamic = 'force-dynamic'

const INCLUDE = {
  client:     { select: { id: true, name: true } },
  empresa:    { select: { id: true, name: true } },
  assignedTo: { select: { id: true, name: true, avatarUrl: true } },
  createdBy:  { select: { id: true, name: true } },
  collaborators: { select: { user: { select: { id: true, name: true, avatarUrl: true } } } },
  _count:     { select: { messages: true } },
}

export async function GET(req: NextRequest) {
  try {
    // getCurrentUserAny() en vez de getCurrentUser(): el portal de soporte
    // externo (SUPPORT_EXTERNAL) necesita listar tickets y getCurrentUser()
    // lo excluye (carril lateral, ver src/lib/auth.ts). GREMIO/CLIENTE se
    // bloquean acá explícitamente para no reabrir el hueco que
    // getCurrentUser() existe justamente para tapar.
    const payload = await getCurrentUserAny()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (payload.role === 'GREMIO' || payload.role === 'CLIENTE')
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })
    // HR no entra por default (no hace soporte a clientes), pero si un Super
    // Admin le prende el módulo "Tickets" en Permisos tiene que entrar de
    // verdad — antes este bloqueo era incondicional e ignoraba el toggle.
    if (payload.role === 'HR' && !(await roleHasModule(payload.orgId, payload.role, 'tickets')))
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })

    const { searchParams } = req.nextUrl
    const search    = searchParams.get('search')    ?? ''
    const status    = searchParams.get('status')
    const priority  = searchParams.get('priority')
    const category  = searchParams.get('category')
    // Abba, dic. 2026: la bandeja de Soporte excluye RRHH (CVs y consultas
    // laborales que entran por WhatsApp), que se ven en su propia vista.
    const excludeCategory = (searchParams.get('excludeCategory') ?? '')
      .split(',').map(c => c.trim()).filter(Boolean)
    const wantStats = searchParams.get('stats') === '1'
    const clientId  = searchParams.get('clientId')
    const empresaId = searchParams.get('empresaId')
    const page  = Math.max(1, Number(searchParams.get('page')  ?? 1))
    const limit = Math.min(100, Number(searchParams.get('limit') ?? 50))
    const skip  = (page - 1) * limit

    const assignedToId = searchParams.get('assignedToId')

    const where: Record<string, unknown> = { organizationId: payload.orgId }
    if (status)    where.status    = status
    if (priority)  where.priority  = priority
    if (category)  where.category  = category
    else if (excludeCategory.length) where.category = { notIn: excludeCategory }
    if (clientId)  where.clientId  = clientId
    if (empresaId) where.empresaId = empresaId

    // "¿de quién es este ticket?" — asignado principal O colaborador (ver
    // assignment-scope.ts). TECHNICIAN sólo ve lo suyo, sin importar qué
    // pida por query param; el resto puede pedir explícitamente "lo de X".
    const scopeUserId = payload.role === 'TECHNICIAN' ? payload.userId : assignedToId
    const andConditions: Record<string, unknown>[] = []
    if (scopeUserId) andConditions.push(ticketInvolvesUser(scopeUserId))
    if (search.length >= 2) {
      andConditions.push({
        OR: [
          { title:       { contains: search, mode: 'insensitive' } },
          { description: { contains: search, mode: 'insensitive' } },
        ],
      })
    }
    if (andConditions.length) where.AND = andConditions

    const db = prisma as any

    // Tira de estadísticas de /tickets: conteos reales, no los de la primera
    // página (antes la UI contaba sobre los 50 tickets más recientes).
    if (wantStats) {
      const now = new Date()
      const [abiertos, vencidos, esperando, resueltos, total] = await Promise.all([
        db.ticket.count({ where: { ...where, status: { in: ['ABIERTO', 'EN_PROCESO'] } } }),
        db.ticket.count({ where: { ...where, status: { notIn: ['RESUELTO', 'CERRADO'] }, slaDueAt: { lt: now } } }),
        db.ticket.count({ where: { ...where, status: 'ESPERANDO' } }),
        db.ticket.count({ where: { ...where, status: { in: ['RESUELTO', 'CERRADO'] } } }),
        db.ticket.count({ where }),
      ])
      return NextResponse.json({ data: { abiertos, vencidos, esperando, resueltos, total } })
    }

    const [tickets, total] = await Promise.all([
      db.ticket.findMany({ where, skip, take: limit, orderBy: { createdAt: 'desc' }, include: INCLUDE }),
      db.ticket.count({ where }),
    ])

    // satisfactionToken es el link público de auto-calificación — nunca debe
    // viajar al staff (ver mismo fix en GET/PATCH de /api/tickets/[id]).
    const safeTickets = tickets.map(({ satisfactionToken, ...t }: any) => t)

    return NextResponse.json({ data: safeTickets, total, page, limit, totalPages: Math.ceil(total / limit) })
  } catch (error) {
    console.error('[TICKETS GET]', error)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const payload = await getCurrentUser()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (payload.role === 'HR' && !(await roleHasModule(payload.orgId, payload.role, 'tickets')))
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })

    const { title, description, priority, category, clientId, empresaId, assignedToId, recipientEmail, recipientName, collaboratorIds, ccEmails } = await req.json()
    if (!title?.trim())       return NextResponse.json({ error: 'El título es requerido' },       { status: 400 })
    if (!description?.trim()) return NextResponse.json({ error: 'La descripción es requerida' },  { status: 400 })

    const db = prisma as any
    // Colaboradores adicionales — opcional (ver TicketCollaborator), nunca
    // duplica al asignado principal aunque venga repetido en la lista.
    const collabIds: string[] = Array.isArray(collaboratorIds)
      ? Array.from(new Set(collaboratorIds.filter((id: unknown) => typeof id === 'string' && id !== assignedToId)))
      : []
    // Emails en copia — mismo criterio que /api/tareas (texto libre, no
    // tienen que ser usuarios del CRM). Pedido de Abba: casos sensibles
    // (ej. RRHH) donde un supervisor tiene que enterarse igual.
    const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    const finalCcEmails: string[] = Array.isArray(ccEmails)
      ? Array.from(new Set(ccEmails.filter((e: unknown) => typeof e === 'string' && EMAIL_RE.test(e.trim())).map((e: string) => e.trim().toLowerCase())))
      : []

    // Sin esto, clientId/empresaId/assignedToId de OTRA organización se
    // aceptaban igual — el ticket quedaba vinculado a un registro ajeno,
    // expuesto vía los include de las rutas de lectura. Las validaciones
    // son independientes entre sí (no depende una del resultado de otra),
    // así que van en paralelo — antes eran round-trips secuenciales,
    // pagando el costo completo de cada uno uno atrás del otro.
    const [client, empresa, assignee, validCollaborators] = await Promise.all([
      clientId    ? db.client.findFirst({ where: { id: clientId, organizationId: payload.orgId }, select: { id: true } }) : null,
      empresaId   ? db.empresa.findFirst({ where: { id: empresaId, organizationId: payload.orgId }, select: { id: true } }) : null,
      assignedToId ? db.user.findFirst({ where: { id: assignedToId, organizationId: payload.orgId }, select: { id: true } }) : null,
      collabIds.length ? db.user.findMany({ where: { id: { in: collabIds }, organizationId: payload.orgId }, select: { id: true } }) : null,
    ])
    if (clientId && !client)         return NextResponse.json({ error: 'Cliente no encontrado en esta organización' }, { status: 400 })
    if (empresaId && !empresa)       return NextResponse.json({ error: 'Empresa no encontrada en esta organización' }, { status: 400 })
    if (assignedToId && !assignee)   return NextResponse.json({ error: 'Usuario no encontrado en esta organización' }, { status: 400 })
    if (collabIds.length && (validCollaborators?.length ?? 0) !== collabIds.length) {
      return NextResponse.json({ error: 'Alguno de los colaboradores no pertenece a esta organización' }, { status: 400 })
    }

    const priorityValue = priority || 'MEDIA'
    // Sector de origen (derivaciones internas, Abba dic. 2026): el de quien
    // lo crea — User.area o, si no la tiene cargada, la de su rol.
    const creador = await db.user.findUnique({ where: { id: payload.userId }, select: { area: true, role: true } })
    const areaOrigen = creador?.area ?? areaPorRol(creador?.role ?? '') ?? null

    const ticketData = {
      areaOrigen,
      title:          title.trim(),
      description:    description.trim(),
      priority:       priorityValue,
      category:       category    || 'SOPORTE',
      clientId:       clientId    || null,
      empresaId:      empresaId   || null,
      recipientEmail: recipientEmail || null,
      recipientName:  recipientName  || null,
      assignedToId:   assignedToId || null,
      createdById:    payload.userId,
      organizationId: payload.orgId,
      slaDueAt:       new Date(Date.now() + SLA_HOURS[priorityValue] * 60 * 60 * 1000),
      ccEmails:       finalCcEmails,
      ...(collabIds.length && { collaborators: { create: collabIds.map((userId) => ({ userId })) } }),
    }

    // Retry on race condition (P2002 unique constraint on number+orgId)
    let ticket: any = null
    for (let attempt = 0; attempt < 5 && !ticket; attempt++) {
      const last = await db.ticket.findFirst({
        where:   { organizationId: payload.orgId },
        orderBy: { number: 'desc' },
        select:  { number: true },
      })
      try {
        ticket = await db.ticket.create({
          data: { ...ticketData, number: (last?.number ?? 0) + 1 },
          include: INCLUDE,
        })
      } catch (err: any) {
        if (err.code !== 'P2002' || attempt === 4) throw err
      }
    }

    // Sólo si hay CC — antes de esto un ticket manual no le avisaba a nadie
    // por mail (a diferencia de las tareas), y no es el momento de sumar esa
    // notificación en general sin que nadie la haya pedido; esto es
    // puntualmente para que el CC (el caso sensible de Abba) funcione.
    if (finalCcEmails.length > 0) {
      notifyTicketCreated(ticket, payload.orgId)
    }
    for (const userId of collabIds) {
      if (userId === payload.userId) continue
      notifyCollaboratorAdded({ userId, orgId: payload.orgId, kind: 'ticket', title: ticket.title, entityId: ticket.id })
    }

    fireWebhook(payload.orgId, 'ticket.created', {
      id: ticket.id, number: ticket.number, title: ticket.title, priority: ticket.priority,
      category: ticket.category, empresa: ticket.empresa?.name ?? null, client: ticket.client?.name ?? null,
    })

    return NextResponse.json({ data: ticket }, { status: 201 })
  } catch (error) {
    console.error('[TICKETS POST]', error)
    return NextResponse.json({ error: 'Error al crear ticket' }, { status: 500 })
  }
}
