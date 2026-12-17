import { NextRequest, NextResponse } from 'next/server'
import { getPlatformAdmin } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { normalizeDomain, isPlatformHost } from '@/lib/app-url'

export const dynamic = 'force-dynamic'

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const admin = await getPlatformAdmin()
    if (!admin) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

    const body = (await req.json().catch(() => null)) as { suspended?: boolean; domain?: string | null } | null
    if (!body || (typeof body.suspended !== 'boolean' && body.domain === undefined)) {
      return NextResponse.json({ error: 'Faltan campos para actualizar (suspended o domain)' }, { status: 400 })
    }

    const db = prisma as any
    const existing = await db.organization.findUnique({ where: { id: params.id }, select: { id: true } })
    if (!existing) return NextResponse.json({ error: 'Organización no encontrada' }, { status: 404 })

    const data: Record<string, unknown> = {}

    if (typeof body.suspended === 'boolean') {
      data.suspended = body.suspended
      data.suspendedAt = body.suspended ? new Date() : null
    }

    if (body.domain !== undefined) {
      const clean = normalizeDomain(body.domain) || null
      if (clean) {
        if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(clean)) {
          return NextResponse.json({ error: 'Formato de dominio inválido (ej. gremio.abbaseguridad.com.ar)' }, { status: 400 })
        }
        if (isPlatformHost(clean)) {
          return NextResponse.json({ error: 'No se puede asignar el dominio principal de JustCRM a una organización' }, { status: 400 })
        }
        const collision = await db.organization.findFirst({
          where: { domain: clean, id: { not: params.id } },
          select: { id: true },
        })
        if (collision) {
          return NextResponse.json({ error: 'Ese dominio ya está asignado a otra organización' }, { status: 400 })
        }
      }
      data.domain = clean
    }

    const org = await db.organization.update({
      where:  { id: params.id },
      data,
      select: { id: true, domain: true, suspended: true, suspendedAt: true },
    })

    return NextResponse.json({ data: org })
  } catch (error) {
    console.error('[ADMIN ORGANIZATION PATCH]', error)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
