import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser, canAccess } from '@/lib/auth'
import { roleHasModule } from '@/lib/module-access'
import { cotizacionScopeWhere } from '@/lib/cotizacion-access'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    const payload = await getCurrentUser()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (!canAccess(payload.role, 'SELLER') && !(await roleHasModule(payload.orgId, payload.role, 'cotizaciones'))) return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })

    const { searchParams } = req.nextUrl
    const search = searchParams.get('search') ?? ''
    const page   = Math.max(1, Number(searchParams.get('page')  ?? 1))
    const limit  = Math.min(100, Math.max(1, Number(searchParams.get('limit') ?? 20)))
    const skip   = (page - 1) * limit

    const db = prisma as any

    const empresaIdFilter = searchParams.get('empresaId') ?? ''
    const andClauses: Record<string, unknown>[] = []
    const cotScope = await cotizacionScopeWhere(db, payload)
    if (cotScope) andClauses.push(cotScope)

    if (search.length >= 2) {
      andClauses.push({
        OR: [
          { ref:           { contains: search, mode: 'insensitive' } },
          { recipientName: { contains: search, mode: 'insensitive' } },
          { empresa: { name: { contains: search, mode: 'insensitive' } } },
        ],
      })
    }

    const where: Record<string, unknown> = {
      organizationId: payload.orgId,
      ...(empresaIdFilter && { empresaId: empresaIdFilter }),
      ...(andClauses.length > 0 && { AND: andClauses }),
    }

    const [raw, total] = await Promise.all([
      db.cotizacion.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        select: {
          id:            true,
          ref:           true,
          recipientName: true,
          recipientEmail:true,
          total:         true,
          discount:      true,
          finalTotal:    true,
          ivaDiscriminado: true,
          currency:      true,
          status:        true,
          createdAt:     true,
          notes:         true,
          items:         true,
          empresaId:     true,
          empresa: { select: { id: true, name: true } },
          user:    { select: { id: true, name: true } },
        },
      }),
      db.cotizacion.count({ where }),
    ])

    const cotIds = raw.map((c: any) => c.id)
    const facturas = cotIds.length > 0
      ? await db.invoice.findMany({
          where: { organizationId: payload.orgId, cotizacionId: { in: cotIds } },
          select: { id: true, numeroInterno: true, cotizacionId: true },
        })
      : []
    const facturaByCotId = new Map<string, { id: string; numeroInterno: string | null }>()
    for (const f of facturas) {
      if (f.cotizacionId && !facturaByCotId.has(f.cotizacionId)) {
        facturaByCotId.set(f.cotizacionId, { id: f.id, numeroInterno: f.numeroInterno ?? null })
      }
    }

    const data = raw.map((c: any) => ({
      ...c,
      createdAt: c.createdAt.toISOString(),
      facturaEmitida: facturaByCotId.get(c.id) ?? null,
    }))

    return NextResponse.json({ data, total, page, limit, totalPages: Math.ceil(total / limit) })
  } catch (error) {
    console.error('[COTIZACIONES GET]', error)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
