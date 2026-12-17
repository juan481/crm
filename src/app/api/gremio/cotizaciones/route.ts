import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUserAny } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { createWithSequence } from '@/lib/sequence'
import { computeQuoteTotals, sanitizeIvaPct, DEFAULT_IVA_PCT } from '@/lib/quote-totals'
import { resolveOrCreateGremioCliente, type GremioClienteInput } from '@/lib/gremio-clientes'

export const dynamic = 'force-dynamic'

export interface GremioCotizacionLine {
  kind: 'PRODUCT' | 'CUSTOM'
  productId: string | null
  sku: string | null
  name: string
  quantity: number
  ivaPct: number
  precioGremio: number
  precioPublico: number
  unitPrice: number
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

export async function GET() {
  try {
    const payload = await getCurrentUserAny()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (payload.role !== 'GREMIO') return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })

    const db = prisma as any
    const cotizaciones = await db.gremioCotizacion.findMany({
      where: { organizationId: payload.orgId, userId: payload.userId },
      include: {
        gremioCliente: { select: { id: true, nombre: true, localidad: true, telefono: true, email: true } },
        pedido: { select: { id: true, number: true, status: true } },
      },
      orderBy: { createdAt: 'desc' },
    })

    return NextResponse.json({ data: cotizaciones })
  } catch (error) {
    console.error('[GREMIO COTIZACIONES GET]', error)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const payload = await getCurrentUserAny()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (payload.role !== 'GREMIO') return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })

    const body = await req.json().catch(() => null)
    if (!body) return NextResponse.json({ error: 'Body inválido' }, { status: 400 })

    const rawItems: { productId: string; quantity: number }[] = Array.isArray(body.items) ? body.items : []
    const rawCustom: { name: string; unitPrice: number; quantity?: number; ivaPct?: number }[] = Array.isArray(body.customItems) ? body.customItems : []

    if (rawItems.length === 0 && rawCustom.length === 0) {
      return NextResponse.json({ error: 'Agregá al menos un producto o concepto para cotizar' }, { status: 400 })
    }

    const db = prisma as any

    // 1. Resolver o dar de alta el cliente del técnico (obligatorio para cotizar).
    const clienteRes = await resolveOrCreateGremioCliente(db, payload.orgId, payload.userId, {
      gremioClienteId: typeof body.gremioClienteId === 'string' ? body.gremioClienteId : null,
      nuevoCliente: (body.nuevoCliente as GremioClienteInput | null) ?? null,
    })
    if (!clienteRes.ok) {
      return NextResponse.json({ error: clienteRes.error }, { status: clienteRes.status })
    }
    const cliente = clienteRes.cliente

    // 2. Parámetros de precio del técnico.
    const basePriceMode = body.basePriceMode === 'GREMIO' ? 'GREMIO' : 'PUBLICO'
    const rawMargen = Number(body.margenPct)
    const margenPct = Number.isFinite(rawMargen) ? Math.max(-90, Math.min(500, round2(rawMargen))) : 0
    const factor = 1 + margenPct / 100
    const ivaDiscriminado = body.ivaDiscriminado !== false
    const validityDays = Math.max(1, Math.min(180, Math.floor(Number(body.validityDays)) || 15))
    const notes = typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : null

    // 3. Resolver productos reales de catálogo server-side (nunca confiar precios del cliente).
    const productIds = Array.from(new Set(rawItems.map((i) => i.productId).filter(Boolean)))
    const products = productIds.length > 0
      ? await db.product.findMany({
          where: { id: { in: productIds }, organizationId: payload.orgId, active: true, price: { gt: 0 } },
          select: { id: true, sku: true, name: true, price: true, precioGremio: true, ivaPct: true, currency: true },
        })
      : []
    const productById = new Map<string, any>(products.map((p: any) => [p.id, p]))

    const lines: GremioCotizacionLine[] = []
    let currency = typeof body.currency === 'string' && body.currency.trim() ? body.currency.trim() : 'USD'
    let totalCostoGremio = 0

    for (const raw of rawItems) {
      const p = productById.get(raw.productId)
      if (!p) continue
      const quantity = Math.max(1, Math.floor(Number(raw.quantity)) || 1)
      const precioGremio = p.precioGremio ?? p.price
      const precioPublico = p.price
      const base = basePriceMode === 'GREMIO' ? precioGremio : precioPublico
      const unitPrice = round2(base * factor)
      const ivaPct = p.ivaPct == null ? DEFAULT_IVA_PCT : sanitizeIvaPct(p.ivaPct)
      currency = p.currency || currency
      totalCostoGremio += precioGremio * quantity
      lines.push({
        kind: 'PRODUCT',
        productId: p.id,
        sku: p.sku ?? null,
        name: p.name,
        quantity,
        ivaPct,
        precioGremio,
        precioPublico,
        unitPrice,
      })
    }

    for (const c of rawCustom) {
      const name = typeof c?.name === 'string' ? c.name.trim() : ''
      const unitPrice = round2(Number(c?.unitPrice) || 0)
      const quantity = Math.max(1, Math.floor(Number(c?.quantity)) || 1)
      if (!name || unitPrice <= 0) continue
      const ivaPct = c?.ivaPct == null ? DEFAULT_IVA_PCT : sanitizeIvaPct(c.ivaPct)
      lines.push({
        kind: 'CUSTOM',
        productId: null,
        sku: null,
        name,
        quantity,
        ivaPct,
        precioGremio: 0,
        precioPublico: unitPrice,
        unitPrice,
      })
    }

    if (lines.length === 0) {
      return NextResponse.json({ error: 'Ningún producto seleccionado está disponible para cotizar' }, { status: 400 })
    }

    const totals = computeQuoteTotals(
      lines.map((l) => ({ price: l.unitPrice, quantity: l.quantity, ivaPct: l.ivaPct })),
      0,
      ivaDiscriminado,
    )

    const cotizacion = await createWithSequence<any>(db, 'gremioCotizacion', payload.orgId, (number) =>
      db.gremioCotizacion.create({
        data: {
          number,
          organizationId: payload.orgId,
          userId: payload.userId,
          gremioClienteId: cliente.id,
          clienteNombre: cliente.nombre,
          clienteContacto: cliente.contacto ?? null,
          clienteTelefono: cliente.telefono ?? null,
          clienteEmail: cliente.email ?? null,
          clienteLocalidad: cliente.localidad ?? null,
          items: lines,
          basePriceMode,
          margenPct,
          ivaDiscriminado,
          currency,
          subtotalNeto: totals.neto,
          ivaTotal: totals.ivaTotal,
          totalCliente: totals.total,
          totalCostoGremio: round2(totalCostoGremio),
          validityDays,
          notes,
          status: 'ENVIADA',
        },
        include: {
          gremioCliente: true,
        },
      }),
    )

    return NextResponse.json({ data: cotizacion }, { status: 201 })
  } catch (error) {
    console.error('[GREMIO COTIZACIONES POST]', error)
    return NextResponse.json({ error: 'Error al generar la cotización' }, { status: 500 })
  }
}
