import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { roleHasModule } from '@/lib/module-access'
import { prisma } from '@/lib/db'
import { isValidHoraStr, isValidDateKey } from '@/lib/asistencia-turnos'
import { buildTurnoInstants } from '@/lib/legajos-turnos'

export const dynamic = 'force-dynamic'

interface Params { params: { id: string } }

// Turno/asistencia cargado a mano por RRHH — `fecha` es una clave "YYYY-MM-DD"
// y `horaEntrada`/`horaSalida` son "HH:MM" sueltos. Si `horaSalida <= horaEntrada`
// (ej. 22:00 a 06:00), `buildTurnoInstants` corre automáticamente la salida
// al día siguiente en hora Argentina.
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const payload = await getCurrentUser()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (!(await roleHasModule(payload.orgId, payload.role, 'legajos')))
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })

    const db = prisma as any
    const vigilador = await db.vigilador.findFirst({ where: { id: params.id, organizationId: payload.orgId }, select: { id: true } })
    if (!vigilador) return NextResponse.json({ error: 'Legajo no encontrado' }, { status: 404 })

    const { fecha, horaEntrada, horaSalida, lugarTrabajo, observaciones, fila } = await req.json()
    if (!fecha || !isValidDateKey(fecha)) return NextResponse.json({ error: 'Fecha inválida' }, { status: 400 })
    if (horaEntrada && !isValidHoraStr(horaEntrada)) return NextResponse.json({ error: 'Hora de entrada inválida (formato HH:MM)' }, { status: 400 })
    if (horaSalida && !isValidHoraStr(horaSalida)) return NextResponse.json({ error: 'Hora de salida inválida (formato HH:MM)' }, { status: 400 })

    const { fechaDayStart, entradaInstant, salidaInstant } = buildTurnoInstants(fecha, horaEntrada, horaSalida)

    const turno = await db.vigiladorTurno.create({
      data: {
        vigiladorId: params.id,
        organizationId: payload.orgId,
        fecha: fechaDayStart,
        horaEntrada: entradaInstant,
        horaSalida: salidaInstant,
        fila: typeof fila === 'number' && Number.isFinite(fila) ? Math.max(1, Math.floor(fila)) : null,
        lugarTrabajo: lugarTrabajo?.trim() || null,
        observaciones: observaciones?.trim() || null,
        creadoPorId: payload.userId,
      },
    })

    return NextResponse.json({ data: turno }, { status: 201 })
  } catch (error) {
    console.error('[LEGAJO TURNOS POST]', error)
    return NextResponse.json({ error: 'Error al guardar el turno' }, { status: 500 })
  }
}
