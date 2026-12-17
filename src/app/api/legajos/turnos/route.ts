import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { roleHasModule } from '@/lib/module-access'
import { prisma } from '@/lib/db'
import { isValidDateKey } from '@/lib/asistencia-turnos'
import {
  sanitizeLegajosFranjas,
  buildTurnoInstants,
  formatHoraAR,
  type LegajoFranja,
} from '@/lib/legajos-turnos'

export const dynamic = 'force-dynamic'

/**
 * Calcula la ventana Lunes → Domingo completa que cubre todas las semanas del
 * mes `YYYY-MM` (ej. para `2026-12`, va del lunes `2026-11-30` al domingo
 * `2027-01-03`, calcando la grilla impresa real de semanas completas).
 */
function monthCalendarBounds(mes: string): { startKey: string; endKey: string; startDate: Date; endDate: Date } {
  const m = /^(\d{4})-(\d{2})$/.exec(mes)
  const now = new Date()
  const year = m ? Number(m[1]) : now.getUTCFullYear()
  const month = m ? Number(m[2]) : now.getUTCMonth() + 1

  const firstOfMonth = new Date(Date.UTC(year, month - 1, 1))
  const lastOfMonth = new Date(Date.UTC(year, month, 0))

  // Lunes = 1 ... Domingo = 7
  const firstDow = firstOfMonth.getUTCDay() === 0 ? 7 : firstOfMonth.getUTCDay()
  const lastDow = lastOfMonth.getUTCDay() === 0 ? 7 : lastOfMonth.getUTCDay()

  const startDate = new Date(firstOfMonth)
  startDate.setUTCDate(startDate.getUTCDate() - (firstDow - 1))

  const endDate = new Date(lastOfMonth)
  endDate.setUTCDate(endDate.getUTCDate() + (7 - lastDow))

  return {
    startKey: startDate.toISOString().slice(0, 10),
    endKey: endDate.toISOString().slice(0, 10),
    startDate,
    endDate,
  }
}

function inferFila(
  turno: { fila: number | null; horaEntrada: Date | null; horaSalida: Date | null },
  franjas: LegajoFranja[],
): number {
  if (turno.fila != null && franjas.some((f) => f.fila === turno.fila)) return turno.fila
  const ent = formatHoraAR(turno.horaEntrada)
  const sal = formatHoraAR(turno.horaSalida)
  const match = franjas.find((f) => f.horaEntrada === ent && f.horaSalida === sal)
  return match?.fila ?? franjas[0]?.fila ?? 1
}

export async function GET(req: NextRequest) {
  try {
    const payload = await getCurrentUser()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (!(await roleHasModule(payload.orgId, payload.role, 'legajos'))) {
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })
    }

    const now = new Date()
    const defaultMes = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
    const mes = req.nextUrl.searchParams.get('mes') || defaultMes
    const { startKey, endKey, startDate, endDate } = monthCalendarBounds(mes)

    const db = prisma as any
    const [org, vigiladores, rawTurnos] = await Promise.all([
      db.organization.findUnique({
        where: { id: payload.orgId },
        select: { legajosFranjas: true, name: true, crmName: true },
      }),
      db.vigilador.findMany({
        where: { organizationId: payload.orgId, activo: true },
        select: {
          id: true,
          nombre: true,
          apellido: true,
          dni: true,
          carnetVencimiento: true,
          lugarTrabajo: true,
        },
        orderBy: [{ apellido: 'asc' }, { nombre: 'asc' }],
      }),
      db.vigiladorTurno.findMany({
        where: {
          organizationId: payload.orgId,
          fecha: { gte: startDate, lte: endDate },
        },
        include: {
          vigilador: {
            select: { id: true, nombre: true, apellido: true, carnetVencimiento: true, activo: true },
          },
        },
        orderBy: [{ fecha: 'asc' }, { createdAt: 'asc' }],
      }),
    ])

    const franjas = sanitizeLegajosFranjas(org?.legajosFranjas)

    const turnos = rawTurnos.map((t: any) => ({
      id: t.id,
      vigiladorId: t.vigiladorId,
      fecha: t.fecha.toISOString().slice(0, 10),
      horaEntrada: t.horaEntrada ? t.horaEntrada.toISOString() : null,
      horaSalida: t.horaSalida ? t.horaSalida.toISOString() : null,
      fila: inferFila(t, franjas),
      lugarTrabajo: t.lugarTrabajo ?? null,
      observaciones: t.observaciones ?? null,
      vigilador: {
        id: t.vigilador.id,
        nombre: t.vigilador.nombre,
        apellido: t.vigilador.apellido,
        carnetVencimiento: t.vigilador.carnetVencimiento ? t.vigilador.carnetVencimiento.toISOString() : null,
        activo: t.vigilador.activo,
      },
    }))

    return NextResponse.json({
      data: {
        mes,
        startKey,
        endKey,
        orgName: org?.name || org?.crmName || 'Legajos',
        franjas,
        vigiladores: vigiladores.map((v: any) => ({
          ...v,
          carnetVencimiento: v.carnetVencimiento ? v.carnetVencimiento.toISOString() : null,
        })),
        turnos,
      },
    })
  } catch (error) {
    console.error('[LEGAJOS TURNOS GRID GET]', error)
    return NextResponse.json({ error: 'Error al cargar la grilla de turnos' }, { status: 500 })
  }
}

// Reemplaza la asignación de vigiladores en una celda (fecha + fila) — admite
// 0 (vaciar celda), 1 (guardia individual), 2 (dupla) o más vigiladores.
// También acepta `fechas: string[]` para asignar un rango de días de una sola vez.
export async function PUT(req: NextRequest) {
  try {
    const payload = await getCurrentUser()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (!(await roleHasModule(payload.orgId, payload.role, 'legajos'))) {
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })
    }

    const body = await req.json().catch(() => null)
    if (!body) return NextResponse.json({ error: 'Body inválido' }, { status: 400 })

    const fechasInput: string[] = Array.isArray(body.fechas)
      ? body.fechas
      : typeof body.fecha === 'string'
        ? [body.fecha]
        : []
    const fechas = Array.from(new Set(fechasInput.filter((f) => isValidDateKey(f)))).slice(0, 35)
    if (fechas.length === 0) {
      return NextResponse.json({ error: 'Fecha inválida' }, { status: 400 })
    }

    const fila = Math.max(1, Math.floor(Number(body.fila)) || 1)
    const rawIds: string[] = Array.isArray(body.vigiladorIds) ? body.vigiladorIds : []
    const vigiladorIds = Array.from(new Set(rawIds.filter((x) => typeof x === 'string' && x.trim())))

    const db = prisma as any
    const org = await db.organization.findUnique({
      where: { id: payload.orgId },
      select: { legajosFranjas: true },
    })
    const franjas = sanitizeLegajosFranjas(org?.legajosFranjas)
    const franja = franjas.find((f) => f.fila === fila)
    if (!franja) {
      return NextResponse.json({ error: 'Franja horaria no encontrada' }, { status: 400 })
    }

    if (vigiladorIds.length > 0) {
      const validVigs = await db.vigilador.findMany({
        where: { id: { in: vigiladorIds }, organizationId: payload.orgId },
        select: { id: true },
      })
      if (validVigs.length !== vigiladorIds.length) {
        return NextResponse.json({ error: 'Uno o más vigiladores no pertenecen a esta organización' }, { status: 400 })
      }
    }

    const lugarTrabajo = typeof body.lugarTrabajo === 'string' && body.lugarTrabajo.trim()
      ? body.lugarTrabajo.trim()
      : franja.puesto ?? null
    const observaciones = typeof body.observaciones === 'string' && body.observaciones.trim()
      ? body.observaciones.trim()
      : null

    const isFirstMatchingHorario = franjas.find((f) => f.horaEntrada === franja.horaEntrada && f.horaSalida === franja.horaSalida)?.fila === fila

    await db.$transaction(async (tx: any) => {
      for (const fKey of fechas) {
        const { fechaDayStart, entradaInstant, salidaInstant } = buildTurnoInstants(
          fKey,
          franja.horaEntrada,
          franja.horaSalida,
        )

        // Borrar los turnos existentes de esta celda (y los legacy sin `fila`
        // si coinciden en horario con la primera fila de ese horario).
        await tx.vigiladorTurno.deleteMany({
          where: {
            organizationId: payload.orgId,
            fecha: fechaDayStart,
            OR: isFirstMatchingHorario && entradaInstant && salidaInstant
              ? [{ fila }, { fila: null, horaEntrada: entradaInstant, horaSalida: salidaInstant }]
              : [{ fila }],
          },
        })

        for (const vigId of vigiladorIds) {
          await tx.vigiladorTurno.create({
            data: {
              vigiladorId: vigId,
              organizationId: payload.orgId,
              fecha: fechaDayStart,
              horaEntrada: entradaInstant,
              horaSalida: salidaInstant,
              fila,
              lugarTrabajo,
              observaciones,
              creadoPorId: payload.userId,
            },
          })
        }
      }
    })

    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('[LEGAJOS TURNOS GRID PUT]', error)
    return NextResponse.json({ error: 'Error al guardar los turnos' }, { status: 500 })
  }
}

// Configura las filas/franjas horarias de la grilla rotativa de la organización.
export async function PATCH(req: NextRequest) {
  try {
    const payload = await getCurrentUser()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (!(await roleHasModule(payload.orgId, payload.role, 'legajos'))) {
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })
    }

    const body = await req.json().catch(() => null)
    if (!body || !Array.isArray(body.franjas)) {
      return NextResponse.json({ error: 'Formato de franjas inválido' }, { status: 400 })
    }

    const franjas = sanitizeLegajosFranjas(body.franjas)
    const db = prisma as any
    await db.organization.update({
      where: { id: payload.orgId },
      data: { legajosFranjas: franjas },
    })

    return NextResponse.json({ data: franjas })
  } catch (error) {
    console.error('[LEGAJOS TURNOS FRANJAS PATCH]', error)
    return NextResponse.json({ error: 'Error al guardar configuración de franjas' }, { status: 500 })
  }
}
