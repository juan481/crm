import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUserAny } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { createWithSequence } from '@/lib/sequence'
import { findUserByEmail } from '@/lib/users'
import { getPluginConfig } from '@/lib/plugins'
import { notifyGremioOrder } from '@/lib/gremio-notify'

export const dynamic = 'force-dynamic'

// Convierte una GremioCotizacion en un Pedido mayorista real hacia la
// organización (ej. Abba), vinculando el cliente del técnico (`gremioClienteId`)
// y dejando trazabilidad (`pedidoId`) en la cotización.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const payload = await getCurrentUserAny()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (payload.role !== 'GREMIO') return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })

    const db = prisma as any
    const cotizacion = await db.gremioCotizacion.findFirst({
      where: { id: params.id, organizationId: payload.orgId, userId: payload.userId },
      include: { gremioCliente: { select: { id: true, nombre: true, localidad: true } } },
    })
    if (!cotizacion) return NextResponse.json({ error: 'Cotización no encontrada' }, { status: 404 })
    if (cotizacion.pedidoId) {
      return NextResponse.json({ error: 'Esta cotización ya tiene un pedido generado' }, { status: 400 })
    }

    const body = await req.json().catch(() => ({}))
    const extraNotes = typeof body?.notes === 'string' && body.notes.trim() ? body.notes.trim() : null

    const rawLines = Array.isArray(cotizacion.items) ? cotizacion.items : []
    const catalogLines = rawLines.filter((l: any) => l?.productId)
    if (catalogLines.length === 0) {
      return NextResponse.json({ error: 'La cotización no incluye productos del catálogo para pedir' }, { status: 400 })
    }

    const productIds = Array.from(new Set(catalogLines.map((l: any) => l.productId)))
    const products = await db.product.findMany({
      where: { id: { in: productIds }, organizationId: payload.orgId, active: true, price: { gt: 0 } },
      select: { id: true, sku: true, name: true, price: true, precioGremio: true, currency: true },
    })
    const productById = new Map<string, any>(products.map((p: any) => [p.id, p]))

    const itemsData: { productId: string; sku: string | null; name: string; precioGremio: number; precioPublico: number; quantity: number }[] = []
    let totalGremio = 0
    let totalPublico = 0
    let currency = cotizacion.currency || 'USD'

    for (const l of catalogLines) {
      const product = productById.get(l.productId)
      if (!product) continue
      const quantity = Math.max(1, Math.floor(Number(l.quantity)) || 1)
      const precioGremio = product.precioGremio ?? product.price
      const precioPublico = product.price
      currency = product.currency || currency
      totalGremio += precioGremio * quantity
      totalPublico += precioPublico * quantity
      itemsData.push({ productId: product.id, sku: product.sku, name: product.name, precioGremio, precioPublico, quantity })
    }

    if (itemsData.length === 0) {
      return NextResponse.json({ error: 'Ningún producto de la cotización sigue activo en el catálogo' }, { status: 400 })
    }

    const ahorro = totalPublico - totalGremio
    const config = (await getPluginConfig(payload.orgId, 'gremio-portal')) as
      | { assigneeEmail?: string; notifyEmail?: string }
      | null
    const assignee = config?.assigneeEmail ? await findUserByEmail(payload.orgId, config.assigneeEmail) : null
    const buyer = await db.user.findUnique({ where: { id: payload.userId }, select: { name: true, email: true } })

    const notesParts = [
      `Origen: Cotización Gremio #${String(cotizacion.number).padStart(3, '0')} (${cotizacion.clienteNombre})`,
      extraNotes,
    ].filter(Boolean)

    const pedido = await createWithSequence<any>(db, 'pedido', payload.orgId, (number) =>
      db.pedido.create({
        data: {
          number,
          organizationId: payload.orgId,
          userId: payload.userId,
          assignedToId: assignee?.id ?? null,
          gremioClienteId: cotizacion.gremioClienteId,
          totalGremio,
          totalPublico,
          ahorro,
          currency,
          notes: notesParts.join(' — ') || null,
          items: { create: itemsData },
        },
        include: { items: true },
      }),
    )

    await db.gremioCotizacion.update({
      where: { id: cotizacion.id },
      data: { pedidoId: pedido.id, status: 'ACEPTADA' },
    })

    notifyGremioOrder({
      pedidoId: pedido.id,
      number: pedido.number,
      buyerName: buyer?.name ?? payload.email,
      buyerEmail: buyer?.email ?? payload.email,
      clienteNombre: cotizacion.gremioCliente?.nombre ?? cotizacion.clienteNombre,
      clienteLocalidad: cotizacion.gremioCliente?.localidad ?? cotizacion.clienteLocalidad,
      items: itemsData,
      totalGremio,
      totalPublico,
      ahorro,
      currency,
      notifyEmail: config?.notifyEmail,
      notes: pedido.notes,
    })

    return NextResponse.json({ data: pedido }, { status: 201 })
  } catch (error) {
    console.error('[GREMIO COTIZACION -> PEDIDO]', error)
    return NextResponse.json({ error: 'Error al generar el pedido' }, { status: 500 })
  }
}
