import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { roleHasModule } from '@/lib/module-access'
import { argentinaDayKey } from '@/lib/timezone'
import { usuariosVisibles, puedeConfigurarEquipo } from '@/lib/equipo'
import { AREAS, areaLabel } from '@/lib/areas'
import { rangoDiaAR } from '@/lib/actividad'
import { MAX_DIAS, sumarDias, diasEntre, fotosDelRango, agregar } from '@/lib/reportes-agregado'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/

// Reportes de productividad — histórico de las fotos diarias (pedido de
// Abba, dic. 2026).
//   ?desde&hasta        rango (máx. 31 días, hasta ayer)
//   ?userId=            una persona (tiene que estar a cargo del que mira)
//   ?area=              un sector
//   ?comparar=1         + mismo largo de período inmediatamente anterior
// Cada uno ve sólo a quien tiene a cargo (usuariosVisibles); la dirección
// (SUPER_ADMIN) ve toda la organización y los totales generales.
export async function GET(req: NextRequest) {
  try {
    const payload = await getCurrentUser()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (!(await roleHasModule(payload.orgId, payload.role, 'reportes'))) {
      return NextResponse.json({ error: 'Sin permiso para Reportes' }, { status: 403 })
    }

    const db = prisma as any
    const sp = req.nextUrl.searchParams
    const ayer = sumarDias(argentinaDayKey(), -1)
    let desde = sp.get('desde') ?? sumarDias(ayer, -6)
    let hasta = sp.get('hasta') ?? ayer
    if (!DAY_KEY.test(desde) || !DAY_KEY.test(hasta)) return NextResponse.json({ error: 'Fechas inválidas' }, { status: 400 })
    if (hasta < desde) [desde, hasta] = [hasta, desde]
    if (hasta > ayer) hasta = ayer
    if (desde > hasta) desde = hasta
    const dias = diasEntre(desde, hasta)
    if (dias.length > MAX_DIAS) return NextResponse.json({ error: `Rango demasiado largo (máx. ${MAX_DIAS} días)` }, { status: 400 })

    const visibles = await usuariosVisibles(db, payload)
    const userId = sp.get('userId') || null
    const area = sp.get('area') || null
    if (userId && !visibles.ids.includes(userId)) return NextResponse.json({ error: 'No tenés a cargo a esa persona' }, { status: 403 })

    const visiblesSet = new Set(visibles.ids)
    const incluye = (p: { id: string; area: string | null; areaLabel: string }) =>
      visiblesSet.has(p.id) &&
      (!userId || p.id === userId) &&
      (!area || p.area === area || p.areaLabel === areaLabel(area))

    // Tope de tiempo compartido entre el período y el de comparación: si
    // hay muchos días por reconstruir, se devuelve lo que se llegó a armar y
    // `incompleto` avisa que conviene recargar (lo generado ya quedó guardado).
    const limite = Date.now() + 40_000
    const fotos = await fotosDelRango(db, payload.orgId, dias, limite)
    const actual = agregar(fotos, incluye)

    let incompleto = fotos.length < dias.length
    let anterior = null
    if (sp.get('comparar') === '1') {
      const prevHasta = sumarDias(desde, -1)
      const prevDesde = sumarDias(prevHasta, -(dias.length - 1))
      const prevDias = diasEntre(prevDesde, prevHasta)
      const prevFotos = await fotosDelRango(db, payload.orgId, prevDias, limite)
      if (prevFotos.length < prevDias.length) incompleto = true
      const a = agregar(prevFotos, incluye)
      anterior = { desde: prevDesde, hasta: prevHasta, total: a.total, org: visibles.todaLaOrg ? a.org : null }
    }

    // Derivaciones entre sectores del período (sólo dirección): cuántas
    // salen y llegan a cada área, y cuánto tardan en resolverse los tickets
    // derivados (desde la derivación hasta resolvedAt).
    let derivaciones = null
    if (visibles.todaLaOrg) {
      const { desde: d0 } = rangoDiaAR(desde)
      const { hasta: h1 } = rangoDiaAR(hasta)
      const rows = await db.ticketDerivacion.findMany({
        where: { organizationId: payload.orgId, createdAt: { gte: d0, lt: h1 } },
        select: { deArea: true, aArea: true, createdAt: true, ticket: { select: { resolvedAt: true } } },
      })
      const porArea: Record<string, { area: string; label: string; enviadas: number; recibidas: number; resueltas: number; horasResolucion: number }> = {}
      const fila = (a: string) => (porArea[a] ??= { area: a, label: areaLabel(a), enviadas: 0, recibidas: 0, resueltas: 0, horasResolucion: 0 })
      for (const r of rows) {
        if (r.deArea) fila(r.deArea).enviadas++
        const f = fila(r.aArea)
        f.recibidas++
        if (r.ticket?.resolvedAt && new Date(r.ticket.resolvedAt) > new Date(r.createdAt)) {
          f.resueltas++
          f.horasResolucion += (new Date(r.ticket.resolvedAt).getTime() - new Date(r.createdAt).getTime()) / 3_600_000
        }
      }
      derivaciones = {
        total: rows.length,
        porArea: Object.values(porArea).map(f => ({
          ...f,
          promedioHorasResolucion: f.resueltas ? Math.round((f.horasResolucion / f.resueltas) * 10) / 10 : null,
        })).sort((a, b) => b.recibidas - a.recibidas),
      }
    }

    const [personas, org] = await Promise.all([
      db.user.findMany({ where: { id: { in: visibles.ids } }, select: { id: true, name: true, area: true, role: true }, orderBy: { name: 'asc' } }),
      db.organization.findUnique({ where: { id: payload.orgId }, select: { reporteUmbralMinutos: true } }),
    ])

    return NextResponse.json({
      desde, hasta, dias: dias.length,
      filtros: { userId, area },
      personasDisponibles: personas,
      areas: AREAS,
      umbralMinutos: org?.reporteUmbralMinutos ?? null,
      puedeConfigurar: puedeConfigurarEquipo(payload.role),
      verOrg: visibles.todaLaOrg,
      actual: { ...actual, org: visibles.todaLaOrg ? actual.org : null },
      anterior,
      derivaciones,
      incompleto,
    })
  } catch (error) {
    console.error('[REPORTES GET]', error)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
