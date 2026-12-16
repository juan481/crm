import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { argentinaDayKey } from '@/lib/timezone'
import { usuariosVisibles } from '@/lib/equipo'
import { indicadores, tareasVencidas, ticketsVencidos, agendaEntre, contactadosDelDia } from '@/lib/actividad'

export const dynamic = 'force-dynamic'

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/

// Centro de gestión diaria (Mi día) — pedido de Abba, dic. 2026.
//   ?desde=YYYY-MM-DD&hasta=YYYY-MM-DD  rango del calendario (máx. ~6 semanas)
//   ?ver=yo | equipo | <userId>         de quién (equipo/otro: sólo si lo supervisa)
export async function GET(req: NextRequest) {
  try {
    const payload = await getCurrentUser()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

    const db = prisma as any
    const sp = req.nextUrl.searchParams
    const hoy = argentinaDayKey()
    let desde = sp.get('desde') ?? hoy
    let hasta = sp.get('hasta') ?? hoy
    if (!DAY_KEY.test(desde) || !DAY_KEY.test(hasta)) return NextResponse.json({ error: 'Fechas inválidas' }, { status: 400 })
    if (hasta < desde) [desde, hasta] = [hasta, desde]
    if ((new Date(hasta).getTime() - new Date(desde).getTime()) / 86_400_000 > 45) {
      return NextResponse.json({ error: 'Rango demasiado largo (máx. 45 días)' }, { status: 400 })
    }

    const visibles = await usuariosVisibles(db, payload)
    const ver = sp.get('ver') ?? 'yo'
    let userIds: string[]
    if (ver === 'yo') userIds = [payload.userId]
    else if (ver === 'equipo') userIds = visibles.ids
    else {
      if (!visibles.ids.includes(ver)) return NextResponse.json({ error: 'No tenés a cargo a esa persona' }, { status: 403 })
      userIds = [ver]
    }

    const [ind, vencidas, ticketsSla, agenda, personas, contactados] = await Promise.all([
      indicadores(db, payload.orgId, userIds, hoy),
      tareasVencidas(db, payload.orgId, userIds, hoy),
      ticketsVencidos(db, payload.orgId, userIds),
      agendaEntre(db, payload.orgId, userIds, desde, hasta),
      db.user.findMany({ where: { id: { in: visibles.ids } }, select: { id: true, name: true, role: true, area: true }, orderBy: { name: 'asc' } }),
      contactadosDelDia(db, payload.orgId, userIds, hoy),
    ])

    const nombres = new Map(personas.map((p: any) => [p.id, p]))
    const equipo = (ver === 'equipo')
      ? userIds.map(id => ({ user: nombres.get(id) ?? { id, name: '—' }, ...ind.porPersona[id] }))
          .sort((a: any, b: any) => b.tareasVencidas - a.tareasVencidas || String(a.user.name).localeCompare(String(b.user.name)))
      : null

    return NextResponse.json({
      hoy,
      ver,
      // Personas que puede ver (para el selector "Ver: yo / equipo / X").
      // Si sólo se ve a sí mismo, no hay selector.
      personas: visibles.ids.length > 1 ? personas : [],
      indicadores: ind.total,
      equipo,
      vencidas,
      ticketsVencidos: ticketsSla,
      agenda,
      contactados,
    })
  } catch (error) {
    console.error('[MI DIA RESUMEN]', error)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
