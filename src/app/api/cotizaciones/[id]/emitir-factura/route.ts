import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { puedeVerFacturacion } from '@/lib/finance-access'
import { cotizacionScopeWhere } from '@/lib/cotizacion-access'
import { prisma } from '@/lib/db'
import { emitirFacturaDesdeCotizacion } from '@/lib/facturacion'
import { getOfficialUsdRate } from '@/lib/exchange-rate'
import type { Role } from '@/types'

export const dynamic = 'force-dynamic'

// POST /api/cotizaciones/[id]/emitir-factura — genera la factura de venta
// (registro + numeración interna, sin CAE). Body opcional: { dueDate, tipo }.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const payload = await getCurrentUser()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    // Mismo criterio que el resto del módulo Facturación (ADMIN+, o cualquier
    // rol con `facturas` habilitado, como ADMINISTRATIVO).
    if (!(await puedeVerFacturacion(payload.orgId, payload.role as Role))) {
      return NextResponse.json({ error: 'Sin permisos para emitir facturas' }, { status: 403 })
    }

    const db = prisma as any
    const cotScope = await cotizacionScopeWhere(db, payload)
    if (cotScope) {
      const visible = await db.cotizacion.findFirst({
        where: { id: params.id, organizationId: payload.orgId, AND: [cotScope] },
        select: { id: true },
      })
      if (!visible) return NextResponse.json({ error: 'Cotización no encontrada' }, { status: 404 })
    }

    const body = await req.json().catch(() => ({}))
    const dueDate = body?.dueDate && !isNaN(Date.parse(body.dueDate)) ? new Date(body.dueDate) : null

    // TC BNA vendedor del día (pedido de Abba: la factura siempre sale en
    // ARS) — se resuelve ACÁ, antes de abrir la transacción, porque pegarle
    // a dolarapi.com desde dentro de un $transaction de Prisma dejaría la
    // conexión abierta más de lo necesario. Está cacheado 30 min
    // (getOfficialUsdRate), así que esto casi nunca pega afuera de verdad.
    // Si la cotización termina siendo ARS, este valor simplemente no se usa.
    const tcVendedor = await getOfficialUsdRate().then((r) => r.venta).catch(() => null)

    const result = await db.$transaction(async (tx: any) => {
      const r = await emitirFacturaDesdeCotizacion(tx, params.id, payload.orgId, {
        dueDate,
        tipo: typeof body?.tipo === 'string' ? body.tipo : 'FACTURA',
        tcVendedor,
      })
      if (!r.ok) throw Object.assign(new Error(r.error), { status: r.status })
      return r
    })

    return NextResponse.json({ data: result }, { status: 201 })
  } catch (error: any) {
    if (error?.status) return NextResponse.json({ error: error.message }, { status: error.status })
    if (error?.code === 'P2002') {
      return NextResponse.json({ error: 'Se emitió otra factura al mismo tiempo — probá de nuevo.' }, { status: 409 })
    }
    console.error('[EMITIR FACTURA]', error)
    return NextResponse.json({ error: 'Error al emitir la factura' }, { status: 500 })
  }
}
