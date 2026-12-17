import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { roleHasModule } from '@/lib/module-access'
import { prisma } from '@/lib/db'
import { isValidHoraStr, isValidDateKey } from '@/lib/asistencia-turnos'
import { buildTurnoInstants, evaluarConflictoHorario } from '@/lib/legajos-turnos'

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
    const [vigilador, org] = await Promise.all([
      db.vigilador.findFirst({ where: { id: params.id, organizationId: payload.orgId }, select: { id: true } }),
      db.organization.findUnique({ where: { id: payload.orgId }, select: { descansoMinimoHoras: true } }),
    ])
    if (!vigilador) return NextResponse.json({ error: 'Legajo no encontrado' }, { status: 404 })

    const { fecha, horaEntrada, horaSalida, lugarTrabajo, observaciones, fila, objetivoId } = await req.json()
    if (!fecha || !isValidDateKey(fecha)) return NextResponse.json({ error: 'Fecha inválida' }, { status: 400 })
    if (horaEntrada && !isValidHoraStr(horaEntrada)) return NextResponse.json({ error: 'Hora de entrada inválida (formato HH:MM)' }, { status: 400 })
    if (horaSalida && !isValidHoraStr(horaSalida)) return NextResponse.json({ error: 'Hora de salida inválida (formato HH:MM)' }, { status: 400 })

    const { fechaDayStart, entradaInstant, salidaInstant } = buildTurnoInstants(fecha, horaEntrada, horaSalida)

    if (entradaInstant && salidaInstant) {
      const minD = new Date(fechaDayStart); minD.setUTCDate(minD.getUTCDate() - 2)
      const maxD = new Date(fechaDayStart); maxD.setUTCDate(maxD.getUTCDate() + 2)
      const existing = await db.vigiladorTurno.findMany({
        where: { organizationId: payload.orgId, vigiladorId: params.id, fecha: { gte: minD, lte: maxD } },
        include: { objetivo: { select: { nombre: true } } },
      })
      const check = evaluarConflictoHorario({
        candEntrada: entradaInstant,
        candSalida: salidaInstant,
        existingTurnos: existing.map((t: any) => ({
          id: t.id,
          vigiladorId: t.vigiladorId,
          horaEntrada: t.horaEntrada,
          horaSalida: t.horaSalida,
          objetivoNombre: t.objetivo?.nombre ?? null,
          lugarTrabajo: t.lugarTrabajo ?? null,
        })),
        pisoDescansoHoras: org?.descansoMinimoHoras ?? 8,
      })
      if (!check.ok) {
        return NextResponse.json({ error: check.reason, kind: check.kind }, { status: 409 })
      }
    }

    let validObjetivoId: string | null = null
    if (typeof objetivoId === 'string' && objetivoId.trim()) {
      const obj = await db.objetivoSeguridad.findFirst({ where: { id: objetivoId.trim(), organizationId: payload.orgId }, select: { id: true } })
      if (obj) validObjetivoId = obj.id
    }

    const turno = await db.vigiladorTurno.create({
      data: {
        vigiladorId: params.id,
        organizationId: payload.orgId,
        objetivoId: validObjetivoId,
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
