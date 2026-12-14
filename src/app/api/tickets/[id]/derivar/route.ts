import { NextRequest, NextResponse } from 'next/server'
import { waitUntil } from '@vercel/functions'
import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { roleHasModule } from '@/lib/module-access'
import { esArea, areaLabel, areaPorRol } from '@/lib/areas'
import { sendEmail, buildEmailHtml, resolveOrgSmtpConfig, isOrgEmailConfigured } from '@/lib/email'

interface Params { params: { id: string } }

// Derivaciones internas entre sectores (Abba, dic. 2026): un ticket pasa de
// un área a otra (ej. Seguridad física → Comercial) con una nota, opcional-
// mente a una persona puntual. Cada paso queda en TicketDerivacion — así se
// mide cuántas derivaciones hace cada área y cuánto tardan en resolverse.
// El cliente NO recibe nada: es un movimiento interno.

export async function GET(_: NextRequest, { params }: Params) {
  try {
    const payload = await getCurrentUser()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    const db = prisma as any
    const ticket = await db.ticket.findFirst({ where: { id: params.id, organizationId: payload.orgId }, select: { id: true } })
    if (!ticket) return NextResponse.json({ error: 'Ticket no encontrado' }, { status: 404 })
    const rows = await db.ticketDerivacion.findMany({
      where: { ticketId: params.id, organizationId: payload.orgId },
      orderBy: { createdAt: 'asc' },
      select: { id: true, deArea: true, aArea: true, aUserId: true, nota: true, createdAt: true, autor: { select: { id: true, name: true } } },
    })
    const ids = rows.map((r: any) => r.aUserId).filter(Boolean)
    const users = ids.length ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : []
    const nombre = new Map(users.map((u: any) => [u.id, u.name]))
    return NextResponse.json({
      data: rows.map((r: any) => ({
        ...r,
        deAreaLabel: r.deArea ? areaLabel(r.deArea) : null,
        aAreaLabel: areaLabel(r.aArea),
        aUserName: r.aUserId ? nombre.get(r.aUserId) ?? null : null,
      })),
    })
  } catch (error) {
    console.error('[TICKET DERIVAR GET]', error)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const payload = await getCurrentUser()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (payload.role === 'HR' && !(await roleHasModule(payload.orgId, payload.role, 'tickets')))
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })

    const db = prisma as any
    const ticket = await db.ticket.findFirst({
      where: { id: params.id, organizationId: payload.orgId },
      select: { id: true, number: true, title: true, assignedToId: true, areaOrigen: true, areaDestino: true, collaborators: { select: { userId: true } } },
    })
    if (!ticket) return NextResponse.json({ error: 'Ticket no encontrado' }, { status: 404 })
    // Mismo límite que el PATCH: un Técnico sólo mueve tickets suyos.
    if (payload.role === 'TECHNICIAN' && ticket.assignedToId !== payload.userId
      && !ticket.collaborators.some((c: { userId: string }) => c.userId === payload.userId)) {
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })
    }

    const body = await req.json().catch(() => ({}))
    const aArea = body?.aArea
    if (!esArea(aArea)) return NextResponse.json({ error: 'Elegí el sector al que lo derivás' }, { status: 400 })
    const nota = typeof body?.nota === 'string' ? body.nota.trim().slice(0, 2000) || null : null

    let aUserId: string | null = null
    let destinatario: { id: string; name: string; email: string } | null = null
    if (body?.aUserId) {
      destinatario = await db.user.findFirst({
        where: { id: String(body.aUserId), organizationId: payload.orgId, status: 'ACTIVE' },
        select: { id: true, name: true, email: true },
      })
      if (!destinatario) return NextResponse.json({ error: 'Esa persona no está en la organización' }, { status: 400 })
      aUserId = destinatario.id
    }

    // Sector de origen: el último destino, o el que lo creó / quien deriva.
    const autor = await db.user.findUnique({ where: { id: payload.userId }, select: { area: true, role: true, name: true } })
    const areaAutor = autor?.area ?? areaPorRol(autor?.role ?? '')
    const deArea = ticket.areaDestino ?? ticket.areaOrigen ?? areaAutor ?? null
    if (deArea === aArea && !aUserId) return NextResponse.json({ error: 'El ticket ya está en ese sector' }, { status: 400 })

    const [derivacion] = await db.$transaction([
      db.ticketDerivacion.create({
        data: { ticketId: ticket.id, organizationId: payload.orgId, deArea, aArea, aUserId, nota, autorId: payload.userId },
      }),
      db.ticket.update({
        where: { id: ticket.id },
        data: {
          areaDestino: aArea,
          ...(ticket.areaOrigen ? {} : { areaOrigen: deArea }),
          ...(aUserId ? { assignedToId: aUserId } : {}),
        },
      }),
    ])

    // Aviso por mail a quien lo recibe (si se eligió una persona).
    if (destinatario?.email && destinatario.id !== payload.userId) {
      waitUntil((async () => {
        const org = await db.organization.findUnique({
          where: { id: payload.orgId },
          select: {
            name: true, crmName: true, primaryColor: true, secondaryColor: true,
            smtpHost: true, smtpPort: true, smtpUser: true, smtpPass: true, smtpFrom: true,
            smtpProvider: true, sesRegion: true, sesAccessKeyId: true, sesSecretKey: true, sesFrom: true, sesConfigSet: true,
          },
        })
        if (!isOrgEmailConfigured(org)) return
        const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/$/, '')
        const num = String(ticket.number).padStart(4, '0')
        const html = buildEmailHtml(
          `Te derivaron el ticket #${num}`,
          `Hola ${destinatario!.name},\n\n${autor?.name ?? 'Alguien'} te derivó el ticket "${ticket.title}"` +
          `${deArea ? ` desde ${areaLabel(deArea)}` : ''} hacia ${areaLabel(aArea)}.` +
          (nota ? `\n\nNota: ${nota}` : '') +
          (appUrl ? `\n\n<a href="${appUrl}/tickets/${ticket.id}">Abrir el ticket →</a>` : ''),
          org?.name || org?.crmName || 'CRM',
          org?.primaryColor || '#6366f1',
          org?.secondaryColor || '#8b5cf6',
        )
        await sendEmail({ to: destinatario!.email, subject: `Te derivaron el ticket #${num}: ${ticket.title}`, html, smtpConfig: resolveOrgSmtpConfig(org) })
      })().catch(err => console.error('[TICKET DERIVAR EMAIL]', err)))
    }

    return NextResponse.json({ data: derivacion })
  } catch (error) {
    console.error('[TICKET DERIVAR POST]', error)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
