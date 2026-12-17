import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { roleHasModule } from '@/lib/module-access'
import { prisma } from '@/lib/db'
import { isValidDateKey } from '@/lib/asistencia-turnos'
import {
  sanitizeLegajosFranjas,
  buildTurnoInstants,
  formatHoraAR,
  evaluarConflictoHorario,
  type LegajoFranja,
} from '@/lib/legajos-turnos'

export const dynamic = 'force-dynamic'

function monthCalendarBounds(mes: string): {
  startKey: string
  endKey: string
  startDate: Date
  endDate: Date
  queryFromDate: Date
  queryToDate: Date
} {
  const m = /^(\d{4})-(\d{2})$/.exec(mes)
  const now = new Date()
  const year = m ? Number(m[1]) : now.getUTCFullYear()
  const month = m ? Number(m[2]) : now.getUTCMonth() + 1

  const firstOfMonth = new Date(Date.UTC(year, month - 1, 1))
  const lastOfMonth = new Date(Date.UTC(year, month, 0))

  const firstDow = firstOfMonth.getUTCDay() === 0 ? 7 : firstOfMonth.getUTCDay()
  const lastDow = lastOfMonth.getUTCDay() === 0 ? 7 : lastOfMonth.getUTCDay()

  const startDate = new Date(firstOfMonth)
  startDate.setUTCDate(startDate.getUTCDate() - (firstDow - 1))

  const endDate = new Date(lastOfMonth)
  endDate.setUTCDate(endDate.getUTCDate() + (7 - lastDow))

  // Buffer de ±1 día para que el cálculo en vivo de descanso mínimo en los
  // bordes de la grilla (lunes de la primera semana / domingo de la última)
  // vea también la guardia de la noche previa o de la mañana siguiente.
  const queryFromDate = new Date(startDate)
  queryFromDate.setUTCDate(queryFromDate.getUTCDate() - 1)
  const queryToDate = new Date(endDate)
  queryToDate.setUTCDate(queryToDate.getUTCDate() + 1)

  return {
    startKey: startDate.toISOString().slice(0, 10),
    endKey: endDate.toISOString().slice(0, 10),
    startDate,
    endDate,
    queryFromDate,
    queryToDate,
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
    const { startKey, endKey, queryFromDate, queryToDate } = monthCalendarBounds(mes)

    const db = prisma as any
    const [org, rawObjetivos, vigiladores, rawTurnos] = await Promise.all([
      db.organization.findUnique({
        where: { id: payload.orgId },
        select: { legajosFranjas: true, descansoMinimoHoras: true, name: true, crmName: true },
      }),
      db.objetivoSeguridad.findMany({
        where: { organizationId: payload.orgId, activo: true },
        include: {
          empresa: { select: { id: true, name: true, city: true } },
        },
        orderBy: { createdAt: 'asc' },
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
          fecha: { gte: queryFromDate, lte: queryToDate },
        },
        include: {
          vigilador: {
            select: { id: true, nombre: true, apellido: true, carnetVencimiento: true, activo: true },
          },
          objetivo: {
            select: { id: true, nombre: true, color: true },
          },
        },
        orderBy: [{ fecha: 'asc' }, { createdAt: 'asc' }],
      }),
    ])

    const defaultFranjas = sanitizeLegajosFranjas(org?.legajosFranjas)
    const objetivos = rawObjetivos.map((o: any) => ({
      id: o.id,
      nombre: o.nombre,
      color: o.color,
      empresaId: o.empresaId,
      empresa: o.empresa ?? null,
      franjas: sanitizeLegajosFranjas(o.franjas),
    }))
    const franjasByObj = new Map<string, LegajoFranja[]>(objetivos.map((o: any) => [o.id, o.franjas]))

    const turnos = rawTurnos.map((t: any) => {
      const targetFranjas = (t.objetivoId && franjasByObj.get(t.objetivoId)) || defaultFranjas
      return {
        id: t.id,
        vigiladorId: t.vigiladorId,
        objetivoId: t.objetivoId ?? null,
        objetivo: t.objetivo ?? null,
        fecha: t.fecha.toISOString().slice(0, 10),
        horaEntrada: t.horaEntrada ? t.horaEntrada.toISOString() : null,
        horaSalida: t.horaSalida ? t.horaSalida.toISOString() : null,
        fila: inferFila(t, targetFranjas),
        lugarTrabajo: t.lugarTrabajo ?? null,
        observaciones: t.observaciones ?? null,
        vigilador: {
          id: t.vigilador.id,
          nombre: t.vigilador.nombre,
          apellido: t.vigilador.apellido,
          carnetVencimiento: t.vigilador.carnetVencimiento ? t.vigilador.carnetVencimiento.toISOString() : null,
          activo: t.vigilador.activo,
        },
      }
    })

    return NextResponse.json({
      data: {
        mes,
        startKey,
        endKey,
        orgName: org?.name || org?.crmName || 'Legajos',
        descansoMinimoHoras: org?.descansoMinimoHoras ?? 8,
        franjas: defaultFranjas,
        objetivos,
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
    const fechas = Array.from(new Set(fechasInput.filter((f) => isValidDateKey(f)))).sort().slice(0, 35)
    if (fechas.length === 0) {
      return NextResponse.json({ error: 'Fecha inválida' }, { status: 400 })
    }

    const objetivoId = typeof body.objetivoId === 'string' && body.objetivoId.trim() ? body.objetivoId.trim() : null
    const fila = Math.max(1, Math.floor(Number(body.fila)) || 1)
    const rawIds: string[] = Array.isArray(body.vigiladorIds) ? body.vigiladorIds : []
    const vigiladorIds = Array.from(new Set(rawIds.filter((x) => typeof x === 'string' && x.trim())))

    const db = prisma as any
    const [org, objetivo] = await Promise.all([
      db.organization.findUnique({
        where: { id: payload.orgId },
        select: { legajosFranjas: true, descansoMinimoHoras: true },
      }),
      objetivoId
        ? db.objetivoSeguridad.findFirst({
            where: { id: objetivoId, organizationId: payload.orgId },
            select: { id: true, nombre: true, franjas: true },
          })
        : Promise.resolve(null),
    ])

    if (objetivoId && !objetivo) {
      return NextResponse.json({ error: 'Objetivo no encontrado' }, { status: 404 })
    }

    const franjas = sanitizeLegajosFranjas(objetivo ? objetivo.franjas : org?.legajosFranjas)
    const franja = franjas.find((f) => f.fila === fila)
    if (!franja) {
      return NextResponse.json({ error: 'Franja horaria no encontrada' }, { status: 400 })
    }

    const validVigs = vigiladorIds.length > 0
      ? await db.vigilador.findMany({
          where: { id: { in: vigiladorIds }, organizationId: payload.orgId },
          select: { id: true, nombre: true, apellido: true },
        })
      : []
    if (validVigs.length !== vigiladorIds.length) {
      return NextResponse.json({ error: 'Uno o más vigiladores no pertenecen a esta organización' }, { status: 400 })
    }
    const vigNameById = new Map<string, string>(validVigs.map((v: any) => [v.id, `${v.apellido}, ${v.nombre}`]))

    const isFirstMatchingHorario = franjas.find((f) => f.horaEntrada === franja.horaEntrada && f.horaSalida === franja.horaSalida)?.fila === fila
    const targetSlots = fechas.map((fKey) => ({
      fKey,
      ...buildTurnoInstants(fKey, franja.horaEntrada, franja.horaSalida),
    }))

    // Identificar qué filas existentes de ESTA celda se van a reemplazar (para
    // ignorarlas al validar conflictos de horario de quien ya estaba en esta celda).
    const cellDates = targetSlots.map((s) => s.fechaDayStart)
    const toReplace = await db.vigiladorTurno.findMany({
      where: {
        organizationId: payload.orgId,
        objetivoId: objetivo ? objetivo.id : null,
        fecha: { in: cellDates },
        fila,
      },
      select: { id: true },
    })
    const ignoreIds = new Set<string>(toReplace.map((r: any) => r.id))

    // Validar superposición y descanso mínimo para cada vigilador seleccionado
    // contra TODOS sus otros turnos (de cualquier objetivo) en la ventana ±2 días.
    if (vigiladorIds.length > 0) {
      const minDate = new Date(targetSlots[0].fechaDayStart)
      minDate.setUTCDate(minDate.getUTCDate() - 2)
      const maxDate = new Date(targetSlots[targetSlots.length - 1].fechaDayStart)
      maxDate.setUTCDate(maxDate.getUTCDate() + 2)

      const existingTurnos = await db.vigiladorTurno.findMany({
        where: {
          organizationId: payload.orgId,
          vigiladorId: { in: vigiladorIds },
          fecha: { gte: minDate, lte: maxDate },
        },
        include: {
          objetivo: { select: { nombre: true } },
        },
      })

      const piso = org?.descansoMinimoHoras ?? 8

      for (const vigId of vigiladorIds) {
        const vigExisting = existingTurnos
          .filter((t: any) => t.vigiladorId === vigId)
          .map((t: any) => ({
            id: t.id,
            vigiladorId: t.vigiladorId,
            horaEntrada: t.horaEntrada,
            horaSalida: t.horaSalida,
            objetivoNombre: t.objetivo?.nombre ?? null,
            lugarTrabajo: t.lugarTrabajo ?? null,
          }))

        // Acumulamos también los propios turnos nuevos de este lote (si se repite varios días)
        const virtualBatch = [...vigExisting]
        for (const slot of targetSlots) {
          if (!slot.entradaInstant || !slot.salidaInstant) continue
          const check = evaluarConflictoHorario({
            candEntrada: slot.entradaInstant,
            candSalida: slot.salidaInstant,
            existingTurnos: virtualBatch,
            ignoreTurnoIds: ignoreIds,
            pisoDescansoHoras: piso,
          })
          if (!check.ok) {
            const label = vigNameById.get(vigId) ?? 'El vigilador'
            return NextResponse.json(
              { error: `${label} (${slot.fKey.split('-').reverse().join('/')}): ${check.reason}`, kind: check.kind },
              { status: 409 },
            )
          }
          virtualBatch.push({
            id: `batch-${slot.fKey}`,
            vigiladorId: vigId,
            horaEntrada: slot.entradaInstant,
            horaSalida: slot.salidaInstant,
            objetivoNombre: objetivo?.nombre ?? franja.puesto ?? 'este objetivo',
            lugarTrabajo: franja.puesto ?? null,
          })
        }
      }
    }

    const lugarTrabajo = typeof body.lugarTrabajo === 'string' && body.lugarTrabajo.trim()
      ? body.lugarTrabajo.trim()
      : franja.puesto ?? objetivo?.nombre ?? null
    const observaciones = typeof body.observaciones === 'string' && body.observaciones.trim()
      ? body.observaciones.trim()
      : null

    await db.$transaction(async (tx: any) => {
      for (const slot of targetSlots) {
        await tx.vigiladorTurno.deleteMany({
          where: {
            organizationId: payload.orgId,
            objetivoId: objetivo ? objetivo.id : null,
            fecha: slot.fechaDayStart,
            OR: isFirstMatchingHorario && slot.entradaInstant && slot.salidaInstant
              ? [{ fila }, { fila: null, horaEntrada: slot.entradaInstant, horaSalida: slot.salidaInstant }]
              : [{ fila }],
          },
        })

        for (const vigId of vigiladorIds) {
          await tx.vigiladorTurno.create({
            data: {
              vigiladorId: vigId,
              organizationId: payload.orgId,
              objetivoId: objetivo ? objetivo.id : null,
              fecha: slot.fechaDayStart,
              horaEntrada: slot.entradaInstant,
              horaSalida: slot.salidaInstant,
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

export async function PATCH(req: NextRequest) {
  try {
    const payload = await getCurrentUser()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (!(await roleHasModule(payload.orgId, payload.role, 'legajos'))) {
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })
    }

    const body = await req.json().catch(() => null)
    if (!body) return NextResponse.json({ error: 'Body inválido' }, { status: 400 })

    const db = prisma as any
    const data: Record<string, unknown> = {}

    if (Array.isArray(body.franjas)) {
      const franjas = sanitizeLegajosFranjas(body.franjas)
      if (typeof body.objetivoId === 'string' && body.objetivoId.trim()) {
        const obj = await db.objetivoSeguridad.findFirst({
          where: { id: body.objetivoId.trim(), organizationId: payload.orgId },
          select: { id: true },
        })
        if (!obj) return NextResponse.json({ error: 'Objetivo no encontrado' }, { status: 404 })
        await db.objetivoSeguridad.update({
          where: { id: obj.id },
          data: { franjas },
        })
        if (body.descansoMinimoHoras === undefined) {
          return NextResponse.json({ data: franjas })
        }
      } else {
        data.legajosFranjas = franjas
      }
    }

    if (body.descansoMinimoHoras !== undefined) {
      const n = Math.max(0, Math.min(24, Math.floor(Number(body.descansoMinimoHoras)) || 0))
      data.descansoMinimoHoras = n
    }

    if (Object.keys(data).length > 0) {
      await db.organization.update({
        where: { id: payload.orgId },
        data,
      })
    }

    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('[LEGAJOS TURNOS FRANJAS PATCH]', error)
    return NextResponse.json({ error: 'Error al guardar configuración' }, { status: 500 })
  }
}
