import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { roleHasModule } from '@/lib/module-access'
import { prisma } from '@/lib/db'
import { isValidDateKey } from '@/lib/asistencia-turnos'
import {
  sanitizeLegajosFranjas,
  buildTurnoInstants,
  evaluarConflictoHorario,
} from '@/lib/legajos-turnos'

export const dynamic = 'force-dynamic'

/**
 * Movimiento o reemplazo rápido de un vigilador desde un turno existente:
 *  - Modo "MOVER": saca al vigilador de `turnoId` y lo asigna a `(targetObjetivoId, targetFecha, targetFila)`.
 *    Opcionalmente deja a `reemplazoVigiladorId` cubriendo el turno original `turnoId`.
 *  - Modo "REEMPLAZAR" (sin destino nuevo): reemplaza en `turnoId` al vigilador original por `reemplazoVigiladorId`.
 *
 * Todo en una sola transacción, validando que ni el vigilador movido ni su
 * reemplazo tengan superposición ni incumplan el descanso mínimo.
 */
export async function POST(req: NextRequest) {
  try {
    const payload = await getCurrentUser()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (!(await roleHasModule(payload.orgId, payload.role, 'legajos'))) {
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })
    }

    const body = await req.json().catch(() => null)
    if (!body || typeof body.turnoId !== 'string' || !body.turnoId.trim()) {
      return NextResponse.json({ error: 'Falta el turno de origen' }, { status: 400 })
    }

    const db = prisma as any
    const [org, sourceTurno] = await Promise.all([
      db.organization.findUnique({
        where: { id: payload.orgId },
        select: { legajosFranjas: true, descansoMinimoHoras: true },
      }),
      db.vigiladorTurno.findFirst({
        where: { id: body.turnoId.trim(), organizationId: payload.orgId },
        include: {
          vigilador: { select: { id: true, nombre: true, apellido: true } },
          objetivo: { select: { id: true, nombre: true } },
        },
      }),
    ])

    if (!sourceTurno) {
      return NextResponse.json({ error: 'El turno original no existe' }, { status: 404 })
    }

    const piso = org?.descansoMinimoHoras ?? 8
    const moveToAnotherTarget = Boolean(body.moveToTarget)
    const reemplazoId = typeof body.reemplazoVigiladorId === 'string' && body.reemplazoVigiladorId.trim()
      ? body.reemplazoVigiladorId.trim()
      : null

    if (!moveToAnotherTarget && !reemplazoId) {
      return NextResponse.json({ error: 'Elegí un objetivo de destino o un vigilador de reemplazo' }, { status: 400 })
    }

    let targetObj: { id: string; nombre: string; franjas: unknown } | null = null
    let targetFechaKey = ''
    let targetFila = 1
    let targetInstants: { fechaDayStart: Date; entradaInstant: Date | null; salidaInstant: Date | null } | null = null
    let targetPuesto: string | null = null

    if (moveToAnotherTarget) {
      targetFechaKey = typeof body.targetFecha === 'string' && isValidDateKey(body.targetFecha)
        ? body.targetFecha
        : sourceTurno.fecha.toISOString().slice(0, 10)
      targetFila = Math.max(1, Math.floor(Number(body.targetFila)) || 1)
      const targetObjId = typeof body.targetObjetivoId === 'string' && body.targetObjetivoId.trim()
        ? body.targetObjetivoId.trim()
        : null

      if (targetObjId) {
        targetObj = await db.objetivoSeguridad.findFirst({
          where: { id: targetObjId, organizationId: payload.orgId },
          select: { id: true, nombre: true, franjas: true },
        })
        if (!targetObj) return NextResponse.json({ error: 'Objetivo de destino no encontrado' }, { status: 404 })
      }

      const franjas = sanitizeLegajosFranjas(targetObj ? targetObj.franjas : org?.legajosFranjas)
      const franja = franjas.find((f) => f.fila === targetFila)
      if (!franja) return NextResponse.json({ error: 'Franja de destino no encontrada' }, { status: 400 })

      targetPuesto = franja.puesto ?? targetObj?.nombre ?? null
      targetInstants = buildTurnoInstants(targetFechaKey, franja.horaEntrada, franja.horaSalida)

      // Validar horario y descanso del vigilador que se mueve (ignorando `sourceTurno.id`, porque sale de ahí)
      if (targetInstants.entradaInstant && targetInstants.salidaInstant) {
        const minD = new Date(targetInstants.fechaDayStart); minD.setUTCDate(minD.getUTCDate() - 2)
        const maxD = new Date(targetInstants.fechaDayStart); maxD.setUTCDate(maxD.getUTCDate() + 2)
        const others = await db.vigiladorTurno.findMany({
          where: {
            organizationId: payload.orgId,
            vigiladorId: sourceTurno.vigiladorId,
            fecha: { gte: minD, lte: maxD },
          },
          include: { objetivo: { select: { nombre: true } } },
        })

        const check = evaluarConflictoHorario({
          candEntrada: targetInstants.entradaInstant,
          candSalida: targetInstants.salidaInstant,
          existingTurnos: others.map((t: any) => ({
            id: t.id,
            vigiladorId: t.vigiladorId,
            horaEntrada: t.horaEntrada,
            horaSalida: t.horaSalida,
            objetivoNombre: t.objetivo?.nombre ?? null,
            lugarTrabajo: t.lugarTrabajo ?? null,
          })),
          ignoreTurnoIds: new Set([sourceTurno.id]),
          pisoDescansoHoras: piso,
        })
        if (!check.ok) {
          return NextResponse.json(
            { error: `${sourceTurno.vigilador.apellido}, ${sourceTurno.vigilador.nombre}: ${check.reason}`, kind: check.kind },
            { status: 409 },
          )
        }
      }
    }

    // Validar al vigilador de reemplazo en el puesto original `sourceTurno`
    let reemplazoVig: { id: string; nombre: string; apellido: string } | null = null
    if (reemplazoId) {
      if (reemplazoId === sourceTurno.vigiladorId) {
        return NextResponse.json({ error: 'El reemplazo no puede ser la misma persona' }, { status: 400 })
      }
      reemplazoVig = await db.vigilador.findFirst({
        where: { id: reemplazoId, organizationId: payload.orgId },
        select: { id: true, nombre: true, apellido: true },
      })
      if (!reemplazoVig) return NextResponse.json({ error: 'Vigilador de reemplazo no encontrado' }, { status: 404 })

      if (sourceTurno.horaEntrada && sourceTurno.horaSalida) {
        const minD = new Date(sourceTurno.fecha); minD.setUTCDate(minD.getUTCDate() - 2)
        const maxD = new Date(sourceTurno.fecha); maxD.setUTCDate(maxD.getUTCDate() + 2)
        const repOthers = await db.vigiladorTurno.findMany({
          where: {
            organizationId: payload.orgId,
            vigiladorId: reemplazoVig.id,
            fecha: { gte: minD, lte: maxD },
          },
          include: { objetivo: { select: { nombre: true } } },
        })
        const checkRep = evaluarConflictoHorario({
          candEntrada: new Date(sourceTurno.horaEntrada),
          candSalida: new Date(sourceTurno.horaSalida),
          existingTurnos: repOthers.map((t: any) => ({
            id: t.id,
            vigiladorId: t.vigiladorId,
            horaEntrada: t.horaEntrada,
            horaSalida: t.horaSalida,
            objetivoNombre: t.objetivo?.nombre ?? null,
            lugarTrabajo: t.lugarTrabajo ?? null,
          })),
          pisoDescansoHoras: piso,
        })
        if (!checkRep.ok) {
          return NextResponse.json(
            { error: `Reemplazo (${reemplazoVig.apellido}, ${reemplazoVig.nombre}): ${checkRep.reason}`, kind: checkRep.kind },
            { status: 409 },
          )
        }
      }
    }

    const obs = typeof body.observaciones === 'string' && body.observaciones.trim() ? body.observaciones.trim() : null

    await db.$transaction(async (tx: any) => {
      if (reemplazoVig) {
        // El turno original pasa al vigilador de reemplazo
        await tx.vigiladorTurno.update({
          where: { id: sourceTurno.id },
          data: {
            vigiladorId: reemplazoVig.id,
            observaciones: obs ?? `Reemplazo de ${sourceTurno.vigilador.apellido}, ${sourceTurno.vigilador.nombre}`,
          },
        })
      } else {
        // Se retira del turno original sin reemplazo
        await tx.vigiladorTurno.delete({ where: { id: sourceTurno.id } })
      }

      if (moveToAnotherTarget && targetInstants) {
        await tx.vigiladorTurno.create({
          data: {
            vigiladorId: sourceTurno.vigiladorId,
            organizationId: payload.orgId,
            objetivoId: targetObj ? targetObj.id : null,
            fecha: targetInstants.fechaDayStart,
            horaEntrada: targetInstants.entradaInstant,
            horaSalida: targetInstants.salidaInstant,
            fila: targetFila,
            lugarTrabajo: targetPuesto,
            observaciones: obs ?? (sourceTurno.objetivo?.nombre ? `Movido desde ${sourceTurno.objetivo.nombre}` : 'Movimiento de objetivo'),
            creadoPorId: payload.userId,
          },
        })
      }
    })

    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('[LEGAJOS TURNOS MOVER POST]', error)
    return NextResponse.json({ error: 'Error al realizar el movimiento' }, { status: 500 })
  }
}
