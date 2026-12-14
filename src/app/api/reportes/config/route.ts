import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { puedeConfigurarEquipo } from '@/lib/equipo'

export const dynamic = 'force-dynamic'

// Referencia de tiempo registrado por persona y día (minutos). Sólo la
// dirección (SUPER_ADMIN) la define; null la apaga. Es orientativa: el
// reporte nunca la trata como incumplimiento automático.
export async function PATCH(req: NextRequest) {
  try {
    const payload = await getCurrentUser()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (!puedeConfigurarEquipo(payload.role)) return NextResponse.json({ error: 'Sólo la dirección puede cambiar la referencia' }, { status: 403 })

    const body = await req.json().catch(() => ({}))
    const raw = body?.umbralMinutos
    let umbral: number | null = null
    if (raw !== null && raw !== undefined && raw !== '') {
      const n = Math.round(Number(raw))
      if (!Number.isFinite(n) || n < 15 || n > 720) {
        return NextResponse.json({ error: 'La referencia tiene que estar entre 15 minutos y 12 horas' }, { status: 400 })
      }
      umbral = n
    }

    await (prisma as any).organization.update({ where: { id: payload.orgId }, data: { reporteUmbralMinutos: umbral } })
    return NextResponse.json({ data: { umbralMinutos: umbral } })
  } catch (error) {
    console.error('[REPORTES CONFIG]', error)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
