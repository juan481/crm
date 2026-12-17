'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft, Calendar, ChevronLeft, ChevronRight, Settings2, Download,
  AlertTriangle, Copy, Plus, Trash2, Users, Clock, Building2, ArrowLeftRight,
  Pencil, ExternalLink, ShieldAlert, CheckCircle2,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { daysUntilDateOnly, argentinaDayKey } from '@/lib/timezone'
import { sanitizePdfText } from '@/lib/pdf-text'
import {
  OBJETIVO_COLORS,
  buildTurnoInstants,
  evaluarConflictoHorario,
  type LegajoFranja,
} from '@/lib/legajos-turnos'
import toast from 'react-hot-toast'

interface VigiladorOpt {
  id: string
  nombre: string
  apellido: string
  dni: string
  carnetVencimiento: string | null
  lugarTrabajo: string | null
}

interface ObjetivoRow {
  id: string
  nombre: string
  color: string
  empresaId: string | null
  empresa: { id: string; name: string; city: string | null } | null
  franjas: LegajoFranja[]
}

interface EmpresaOpt {
  id: string
  name: string
  city: string | null
  isCliente: boolean
}

interface TurnoCellItem {
  id: string
  vigiladorId: string
  objetivoId: string | null
  objetivo: { id: string; nombre: string; color: string } | null
  fecha: string
  horaEntrada: string | null
  horaSalida: string | null
  fila: number
  lugarTrabajo: string | null
  observaciones: string | null
  vigilador: {
    id: string
    nombre: string
    apellido: string
    carnetVencimiento: string | null
    activo: boolean
  }
}

const DOW_LABELS = ['LUNES', 'MARTES', 'MIÉRCOLES', 'JUEVES', 'VIERNES', 'SÁBADO', 'DOMINGO']

function mesActual(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function shiftMes(mes: string, delta: number): string {
  const [y, m] = mes.split('-').map(Number)
  const d = new Date(y, m - 1 + delta, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function enumerateWeeks(startKey: string, endKey: string): string[][] {
  if (!startKey || !endKey) return []
  const [sy, sm, sd] = startKey.split('-').map(Number)
  const [ey, em, ed] = endKey.split('-').map(Number)
  const cur = new Date(Date.UTC(sy, sm - 1, sd))
  const end = new Date(Date.UTC(ey, em - 1, ed))
  const days: string[] = []
  while (cur <= end && days.length < 49) {
    days.push(cur.toISOString().slice(0, 10))
    cur.setUTCDate(cur.getUTCDate() + 1)
  }
  const weeks: string[][] = []
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7))
  return weeks
}

function prevDayKey(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number)
  const prev = new Date(Date.UTC(y, m - 1, d - 1))
  return prev.toISOString().slice(0, 10)
}

function rangeDateKeys(fromKey: string, toKey: string): string[] {
  if (!toKey || toKey <= fromKey) return [fromKey]
  const [fy, fm, fd] = fromKey.split('-').map(Number)
  const [ty, tm, td] = toKey.split('-').map(Number)
  const cur = new Date(Date.UTC(fy, fm - 1, fd))
  const end = new Date(Date.UTC(ty, tm - 1, td))
  const out: string[] = []
  while (cur <= end && out.length < 31) {
    out.push(cur.toISOString().slice(0, 10))
    cur.setUTCDate(cur.getUTCDate() + 1)
  }
  return out
}

function hoursBetween(entIso: string | null, salIso: string | null, fallbackFranja?: LegajoFranja): number {
  if (entIso && salIso) {
    const h = (new Date(salIso).getTime() - new Date(entIso).getTime()) / 3_600_000
    if (h > 0) return Math.round(h * 10) / 10
  }
  if (!fallbackFranja) return 8
  const [eh, em] = fallbackFranja.horaEntrada.split(':').map(Number)
  const [sh, sm] = fallbackFranja.horaSalida.split(':').map(Number)
  const eMin = eh * 60 + em
  let sMin = sh * 60 + sm
  if (sMin <= eMin) sMin += 24 * 60
  return Math.round(((sMin - eMin) / 60) * 10) / 10
}

function primarySurnameKey(apellido: string): string {
  return apellido.trim().split(/\s+/)[0]?.toUpperCase() ?? ''
}

function shortDisplayName(
  v: { id: string; nombre: string; apellido: string },
  duplicateLastNames: Set<string>,
): string {
  const base = primarySurnameKey(v.apellido)
  if (!duplicateLastNames.has(base)) return v.apellido.trim().toUpperCase()
  const firstWord = v.nombre.trim().split(/\s+/)[0]?.toUpperCase() ?? ''
  return firstWord && firstWord !== 'SIN' ? `${base} ${firstWord}` : v.apellido.trim().toUpperCase()
}

const FRANJA_PRESETS: { label: string; franjas: LegajoFranja[] }[] = [
  {
    label: '8 hs (06-14 / 14-22 / 22-06)',
    franjas: [
      { fila: 1, horaEntrada: '06:00', horaSalida: '14:00', puesto: null },
      { fila: 2, horaEntrada: '14:00', horaSalida: '22:00', puesto: null },
      { fila: 3, horaEntrada: '22:00', horaSalida: '06:00', puesto: null },
    ],
  },
  {
    label: '6 hs (01-07 / 07-13 / 13-19 / 19-01)',
    franjas: [
      { fila: 1, horaEntrada: '01:00', horaSalida: '07:00', puesto: null },
      { fila: 2, horaEntrada: '07:00', horaSalida: '13:00', puesto: null },
      { fila: 3, horaEntrada: '13:00', horaSalida: '19:00', puesto: null },
      { fila: 4, horaEntrada: '19:00', horaSalida: '01:00', puesto: null },
    ],
  },
  {
    label: '6 hs (02-08 / 08-14 / 14-20 / 20-02)',
    franjas: [
      { fila: 1, horaEntrada: '02:00', horaSalida: '08:00', puesto: null },
      { fila: 2, horaEntrada: '08:00', horaSalida: '14:00', puesto: null },
      { fila: 3, horaEntrada: '14:00', horaSalida: '20:00', puesto: null },
      { fila: 4, horaEntrada: '20:00', horaSalida: '02:00', puesto: null },
    ],
  },
]

export default function LegajosTurnosRotativosPage() {
  const router = useRouter()
  const qc = useQueryClient()
  const [mes, setMes] = useState(mesActual())
  const [selectedObjId, setSelectedObjId] = useState<string>('__FIRST__')
  const [vigFilter, setVigFilter] = useState('')
  const [downloadingPdf, setDownloadingPdf] = useState(false)

  // Modal edición de celda
  const [editingCell, setEditingCell] = useState<{ objetivoId: string | null; fecha: string; fila: number } | null>(null)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [repeatUntil, setRepeatUntil] = useState('')
  const [cellLugar, setCellLugar] = useState('')
  const [cellObs, setCellObs] = useState('')
  const [vigSearch, setVigSearch] = useState('')
  const [savingCell, setSavingCell] = useState(false)

  // Modal Mover / Reemplazar vigilador entre objetivos
  const [moveModalTurno, setMoveModalTurno] = useState<TurnoCellItem | null>(null)
  const [reemplazoVigId, setReemplazoVigId] = useState('')
  const [moveToTarget, setMoveToTarget] = useState(false)
  const [targetObjId, setTargetObjId] = useState('')
  const [targetFecha, setTargetFecha] = useState('')
  const [targetFila, setTargetFila] = useState<number>(1)
  const [moveObs, setMoveObs] = useState('')
  const [savingMove, setSavingMove] = useState(false)

  // Modal Crear / Editar Objetivo (empresa + color + franjas)
  const [objModalOpen, setObjModalOpen] = useState(false)
  const [editingObj, setEditingObj] = useState<ObjetivoRow | null>(null)
  const [objNombre, setObjNombre] = useState('')
  const [objColor, setObjColor] = useState<string>(OBJETIVO_COLORS[0])
  const [objEmpresaId, setObjEmpresaId] = useState('')
  const [objFranjas, setObjFranjas] = useState<LegajoFranja[]>(FRANJA_PRESETS[0].franjas)
  const [savingObj, setSavingObj] = useState(false)

  // Modal Configuración de descanso mínimo
  const [restModalOpen, setRestModalOpen] = useState(false)
  const [restHoursDraft, setRestHoursDraft] = useState('8')
  const [savingRest, setSavingRest] = useState(false)

  const { data, isLoading } = useQuery({
    queryKey: ['legajos-turnos-grid', mes],
    queryFn: async () => {
      const res = await fetch(`/api/legajos/turnos?mes=${mes}`)
      if (!res.ok) throw new Error('Error al cargar turnos rotativos')
      return res.json()
    },
    staleTime: 30_000,
  })

  const { data: empresasResp } = useQuery({
    queryKey: ['legajos-objetivos-empresas'],
    queryFn: async () => {
      const res = await fetch('/api/legajos/objetivos')
      if (!res.ok) return { data: { empresas: [] } }
      return res.json()
    },
    enabled: objModalOpen,
    staleTime: 60_000,
  })
  const empresasOpts: EmpresaOpt[] = empresasResp?.data?.empresas ?? []

  const gridData = data?.data
  const objetivos: ObjetivoRow[] = gridData?.objetivos ?? []
  const fallbackFranjas: LegajoFranja[] = gridData?.franjas ?? []
  const descansoMinimoHoras: number = gridData?.descansoMinimoHoras ?? 8
  const vigiladores: VigiladorOpt[] = gridData?.vigiladores ?? []
  const turnos: TurnoCellItem[] = gridData?.turnos ?? []

  // Resolver objetivo activo en pantalla ('ALL' = vista comparativa de todos los objetivos)
  const activeObjView: string = useMemo(() => {
    if (selectedObjId === 'ALL') return 'ALL'
    if (objetivos.length === 0) return 'NONE'
    if (selectedObjId !== '__FIRST__' && objetivos.some((o) => o.id === selectedObjId)) {
      return selectedObjId
    }
    return objetivos[0].id
  }, [selectedObjId, objetivos])

  const currentObjetivo = objetivos.find((o) => o.id === activeObjView) ?? null

  // Bloques a renderizar: si elige un objetivo puntual → 1 bloque; si elige 'ALL' → todos los objetivos activos
  const visibleSections: { objetivo: ObjetivoRow | null; franjas: LegajoFranja[] }[] = useMemo(() => {
    if (objetivos.length === 0) return [{ objetivo: null, franjas: fallbackFranjas }]
    if (activeObjView === 'ALL') return objetivos.map((o) => ({ objetivo: o, franjas: o.franjas }))
    const found = objetivos.find((o) => o.id === activeObjView) ?? objetivos[0]
    return [{ objetivo: found, franjas: found.franjas }]
  }, [objetivos, activeObjView, fallbackFranjas])

  const weeks = useMemo(
    () => enumerateWeeks(gridData?.startKey ?? '', gridData?.endKey ?? ''),
    [gridData?.startKey, gridData?.endKey],
  )

  const duplicateLastNames = useMemo(() => {
    const counts = new Map<string, number>()
    for (const v of vigiladores) {
      const k = primarySurnameKey(v.apellido)
      counts.set(k, (counts.get(k) ?? 0) + 1)
    }
    const dups = new Set<string>()
    counts.forEach((n, k) => { if (n > 1) dups.add(k) })
    return dups
  }, [vigiladores])

  // Mapa `objIdOrNull|YYYY-MM-DD|fila` → turnos asignados
  const byCell = useMemo(() => {
    const map = new Map<string, TurnoCellItem[]>()
    for (const t of turnos) {
      const objKey = t.objetivoId ?? '__NULL__'
      const k = `${objKey}|${t.fecha}|${t.fila}`
      const arr = map.get(k) ?? []
      arr.push(t)
      map.set(k, arr)
    }
    return map
  }, [turnos])

  const hoyKey = argentinaDayKey()
  const [mesYear, mesNum] = mes.split('-').map(Number)
  const mesLabel = new Date(mesYear, mesNum - 1, 1).toLocaleDateString('es-AR', { month: 'long', year: 'numeric' })

  // Días sin cubrir en el objetivo seleccionado
  const diasSinCubrir = useMemo(() => {
    const sec = visibleSections[0]
    if (!sec || visibleSections.length !== 1 || sec.franjas.length === 0) return []
    const objKey = sec.objetivo?.id ?? '__NULL__'
    const daysInMonth = weeks.flat().filter((d) => d.startsWith(mes))
    return daysInMonth.filter((d) =>
      sec.franjas.some((f) => (byCell.get(`${objKey}|${d}|${f.fila}`)?.length ?? 0) === 0),
    )
  }, [visibleSections, weeks, mes, byCell])

  // Carnets vencidos asignados este mes
  const carnetsVencidosAsignados = useMemo(() => {
    const seen = new Map<string, { id: string; nombre: string; apellido: string; vence: string }>()
    for (const t of turnos) {
      if (!t.fecha.startsWith(mes)) continue
      if (currentObjetivo && t.objetivoId !== currentObjetivo.id) continue
      const vence = t.vigilador.carnetVencimiento
      if (vence && daysUntilDateOnly(vence) < 0 && !seen.has(t.vigiladorId)) {
        seen.set(t.vigiladorId, {
          id: t.vigiladorId,
          nombre: t.vigilador.nombre,
          apellido: t.vigilador.apellido,
          vence,
        })
      }
    }
    return Array.from(seen.values())
  }, [turnos, mes, currentObjetivo])

  // Resumen mensual de horas y objetivos por vigilador
  const resumenPorVigilador = useMemo(() => {
    const totals = new Map<
      string,
      {
        id: string
        label: string
        guardias: number
        horas: number
        carnetVencido: boolean
        porObjetivo: Map<string, { nombre: string; color: string; guardias: number }>
      }
    >()
    for (const v of vigiladores) {
      totals.set(v.id, {
        id: v.id,
        label: `${v.apellido}, ${v.nombre}`,
        guardias: 0,
        horas: 0,
        carnetVencido: !!v.carnetVencimiento && daysUntilDateOnly(v.carnetVencimiento) < 0,
        porObjetivo: new Map(),
      })
    }
    for (const t of turnos) {
      if (!t.fecha.startsWith(mes)) continue
      if (currentObjetivo && t.objetivoId !== currentObjetivo.id) continue
      const row = totals.get(t.vigiladorId)
      if (!row) continue
      row.guardias += 1
      row.horas = Math.round((row.horas + hoursBetween(t.horaEntrada, t.horaSalida)) * 10) / 10
      if (t.objetivo) {
        const ob = row.porObjetivo.get(t.objetivo.id) ?? { nombre: t.objetivo.nombre, color: t.objetivo.color, guardias: 0 }
        ob.guardias += 1
        row.porObjetivo.set(t.objetivo.id, ob)
      }
    }
    return Array.from(totals.values())
  }, [turnos, vigiladores, mes, currentObjetivo])

  // ── Acciones Edición de Celda ──
  const openCellEditor = (objetivoId: string | null, fecha: string, fila: number) => {
    const objKey = objetivoId ?? '__NULL__'
    const current = byCell.get(`${objKey}|${fecha}|${fila}`) ?? []
    setEditingCell({ objetivoId, fecha, fila })
    setSelectedIds(current.map((c) => c.vigiladorId))
    setRepeatUntil('')
    setCellLugar(current[0]?.lugarTrabajo ?? '')
    setCellObs(current[0]?.observaciones ?? '')
    setVigSearch('')
  }

  const editingObjetivo = editingCell?.objetivoId
    ? objetivos.find((o) => o.id === editingCell.objetivoId) ?? null
    : null
  const editingFranjas = editingObjetivo ? editingObjetivo.franjas : fallbackFranjas
  const editingFranja = editingCell ? editingFranjas.find((f) => f.fila === editingCell.fila) ?? null : null

  // Evaluación en vivo de disponibilidad (superposición y descanso mínimo) para cada vigilador en el modal de celda
  const liveAvailabilityByVig = useMemo(() => {
    const map = new Map<string, { ok: true } | { ok: false; kind: string; reason: string }>()
    if (!editingCell || !editingFranja) return map
    const { entradaInstant, salidaInstant } = buildTurnoInstants(
      editingCell.fecha,
      editingFranja.horaEntrada,
      editingFranja.horaSalida,
    )
    if (!entradaInstant || !salidaInstant) return map

    const objKey = editingCell.objetivoId ?? '__NULL__'
    const currentCellTurnos = byCell.get(`${objKey}|${editingCell.fecha}|${editingCell.fila}`) ?? []
    const ignoreIds = new Set(currentCellTurnos.map((t) => t.id))

    for (const v of vigiladores) {
      const vigTurnos = turnos
        .filter((t) => t.vigiladorId === v.id)
        .map((t) => ({
          id: t.id,
          vigiladorId: t.vigiladorId,
          horaEntrada: t.horaEntrada,
          horaSalida: t.horaSalida,
          objetivoNombre: t.objetivo?.nombre ?? null,
          lugarTrabajo: t.lugarTrabajo ?? null,
        }))
      const res = evaluarConflictoHorario({
        candEntrada: entradaInstant,
        candSalida: salidaInstant,
        existingTurnos: vigTurnos,
        ignoreTurnoIds: ignoreIds,
        pisoDescansoHoras: descansoMinimoHoras,
      })
      map.set(v.id, res)
    }
    return map
  }, [editingCell, editingFranja, byCell, vigiladores, turnos, descansoMinimoHoras])

  const copyFromPrevDay = () => {
    if (!editingCell) return
    const objKey = editingCell.objetivoId ?? '__NULL__'
    const prev = byCell.get(`${objKey}|${prevDayKey(editingCell.fecha)}|${editingCell.fila}`) ?? []
    if (prev.length === 0) {
      toast('El día anterior está vacío en esta franja')
      return
    }
    setSelectedIds(prev.map((c) => c.vigiladorId))
  }

  const toggleVigSelection = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const handleSaveCell = async (clearCell = false) => {
    if (!editingCell) return
    setSavingCell(true)
    try {
      const fechas = clearCell ? [editingCell.fecha] : rangeDateKeys(editingCell.fecha, repeatUntil)
      const res = await fetch('/api/legajos/turnos', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          objetivoId: editingCell.objetivoId,
          fechas,
          fila: editingCell.fila,
          vigiladorIds: clearCell ? [] : selectedIds,
          lugarTrabajo: cellLugar || null,
          observaciones: cellObs || null,
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        toast.error(json.error ?? 'Conflicto de horario o descanso')
        return
      }
      toast.success(
        clearCell
          ? 'Celda vaciada'
          : fechas.length > 1
            ? `Turno asignado en ${fechas.length} días`
            : 'Turno actualizado',
      )
      qc.invalidateQueries({ queryKey: ['legajos-turnos-grid', mes] })
      setEditingCell(null)
    } catch {
      toast.error('Error de conexión')
    } finally {
      setSavingCell(false)
    }
  }

  // ── Acciones Mover / Reemplazar entre objetivos ──
  const openMoveModal = (turno: TurnoCellItem) => {
    setEditingCell(null)
    setMoveModalTurno(turno)
    setReemplazoVigId('')
    const otherObj = objetivos.find((o) => o.id !== turno.objetivoId) ?? objetivos[0] ?? null
    setMoveToTarget(Boolean(otherObj && otherObj.id !== turno.objetivoId))
    setTargetObjId(otherObj?.id ?? '')
    setTargetFecha(turno.fecha)
    setTargetFila(otherObj?.franjas[0]?.fila ?? 1)
    setMoveObs('')
  }

  // Disponibilidad en vivo para quién puede REEMPLAZAR en el turno origen
  const replacementCandidates = useMemo(() => {
    if (!moveModalTurno || !moveModalTurno.horaEntrada || !moveModalTurno.horaSalida) return []
    const candEntrada = new Date(moveModalTurno.horaEntrada)
    const candSalida = new Date(moveModalTurno.horaSalida)
    return vigiladores
      .filter((v) => v.id !== moveModalTurno.vigiladorId)
      .map((v) => {
        const vigTurnos = turnos
          .filter((t) => t.vigiladorId === v.id)
          .map((t) => ({
            id: t.id,
            vigiladorId: t.vigiladorId,
            horaEntrada: t.horaEntrada,
            horaSalida: t.horaSalida,
            objetivoNombre: t.objetivo?.nombre ?? null,
            lugarTrabajo: t.lugarTrabajo ?? null,
          }))
        const check = evaluarConflictoHorario({
          candEntrada,
          candSalida,
          existingTurnos: vigTurnos,
          pisoDescansoHoras: descansoMinimoHoras,
        })
        return { vig: v, check }
      })
      .sort((a, b) => Number(b.check.ok) - Number(a.check.ok))
  }, [moveModalTurno, vigiladores, turnos, descansoMinimoHoras])

  // Validación en vivo del destino si se mueve al vigilador a otro objetivo
  const targetMoveCheck = useMemo(() => {
    if (!moveModalTurno || !moveToTarget) return { ok: true as const }
    const destObj = objetivos.find((o) => o.id === targetObjId) ?? null
    const destFranjas = destObj ? destObj.franjas : fallbackFranjas
    const franja = destFranjas.find((f) => f.fila === targetFila)
    if (!franja || !targetFecha) return { ok: true as const }
    const { entradaInstant, salidaInstant } = buildTurnoInstants(targetFecha, franja.horaEntrada, franja.horaSalida)
    if (!entradaInstant || !salidaInstant) return { ok: true as const }

    const vigTurnos = turnos
      .filter((t) => t.vigiladorId === moveModalTurno.vigiladorId)
      .map((t) => ({
        id: t.id,
        vigiladorId: t.vigiladorId,
        horaEntrada: t.horaEntrada,
        horaSalida: t.horaSalida,
        objetivoNombre: t.objetivo?.nombre ?? null,
        lugarTrabajo: t.lugarTrabajo ?? null,
      }))
    return evaluarConflictoHorario({
      candEntrada: entradaInstant,
      candSalida: salidaInstant,
      existingTurnos: vigTurnos,
      ignoreTurnoIds: new Set([moveModalTurno.id]),
      pisoDescansoHoras: descansoMinimoHoras,
    })
  }, [moveModalTurno, moveToTarget, objetivos, targetObjId, fallbackFranjas, targetFila, targetFecha, turnos, descansoMinimoHoras])

  const handleConfirmMove = async () => {
    if (!moveModalTurno) return
    setSavingMove(true)
    try {
      const res = await fetch('/api/legajos/turnos/mover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          turnoId: moveModalTurno.id,
          moveToTarget,
          targetObjetivoId: moveToTarget ? (targetObjId || null) : null,
          targetFecha: moveToTarget ? targetFecha : null,
          targetFila: moveToTarget ? targetFila : null,
          reemplazoVigiladorId: reemplazoVigId || null,
          observaciones: moveObs || null,
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        toast.error(json.error ?? 'No se pudo realizar el movimiento')
        return
      }
      toast.success('Movimiento / reemplazo aplicado')
      qc.invalidateQueries({ queryKey: ['legajos-turnos-grid', mes] })
      setMoveModalTurno(null)
    } catch {
      toast.error('Error de conexión')
    } finally {
      setSavingMove(false)
    }
  }

  // ── Acciones ABM de Objetivos (Empresa + Color + Franjas) ──
  const openNewObjetivo = () => {
    setEditingObj(null)
    setObjNombre('')
    const usedColors = new Set(objetivos.map((o) => o.color))
    const freeColor = OBJETIVO_COLORS.find((c) => !usedColors.has(c)) ?? OBJETIVO_COLORS[0]
    setObjColor(freeColor)
    setObjEmpresaId('')
    setObjFranjas(FRANJA_PRESETS[0].franjas.map((f) => ({ ...f })))
    setObjModalOpen(true)
  }

  const openEditObjetivo = (o: ObjetivoRow) => {
    setEditingObj(o)
    setObjNombre(o.nombre)
    setObjColor(o.color)
    setObjEmpresaId(o.empresaId ?? '')
    setObjFranjas(o.franjas.map((f) => ({ ...f })))
    setObjModalOpen(true)
  }

  const handleSaveObjetivo = async () => {
    if (!objNombre.trim()) {
      toast.error('Ingresá el nombre del objetivo')
      return
    }
    setSavingObj(true)
    try {
      const url = editingObj ? `/api/legajos/objetivos/${editingObj.id}` : '/api/legajos/objetivos'
      const method = editingObj ? 'PATCH' : 'POST'
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nombre: objNombre.trim(),
          color: objColor,
          empresaId: objEmpresaId || null,
          franjas: objFranjas,
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        toast.error(json.error ?? 'Error al guardar objetivo')
        return
      }
      toast.success(editingObj ? 'Objetivo actualizado' : 'Objetivo creado')
      qc.invalidateQueries({ queryKey: ['legajos-turnos-grid', mes] })
      if (!editingObj && json.data?.id) setSelectedObjId(json.data.id)
      setObjModalOpen(false)
    } catch {
      toast.error('Error de conexión')
    } finally {
      setSavingObj(false)
    }
  }

  const handleSaveRestConfig = async () => {
    setSavingRest(true)
    try {
      const res = await fetch('/api/legajos/turnos', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ descansoMinimoHoras: Number(restHoursDraft) }),
      })
      if (!res.ok) { toast.error('No se pudo guardar'); return }
      toast.success('Regla de descanso actualizada')
      qc.invalidateQueries({ queryKey: ['legajos-turnos-grid', mes] })
      setRestModalOpen(false)
    } catch {
      toast.error('Error de conexión')
    } finally {
      setSavingRest(false)
    }
  }

  const handleDownloadPdf = async () => {
    setDownloadingPdf(true)
    try {
      const { jsPDF } = await import('jspdf')
      const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
      const pw = 297
      const ph = 210
      const mg = 10
      const horColW = 33
      const dayColW = (pw - mg * 2 - horColW) / 7

      const sec = visibleSections[0]
      const titleSuffix = sec?.objetivo ? ` — ${sec.objetivo.nombre.toUpperCase()}` : ''
      doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(15, 23, 42)
      doc.text(sanitizePdfText(`TURNOS ROTATIVOS${titleSuffix} (${mesLabel.toUpperCase()})`), mg, 12)
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(100, 116, 139)
      doc.text(sanitizePdfText(gridData?.orgName ?? ''), pw - mg, 12, { align: 'right' })

      let y = 16
      const pdfFranjas = sec?.franjas ?? fallbackFranjas
      const objKey = sec?.objetivo?.id ?? '__NULL__'

      for (const week of weeks) {
        const blockH = 7 + pdfFranjas.length * 7 + 3
        if (y + blockH > ph - 10) {
          doc.addPage()
          y = 14
        }

        doc.setFillColor(226, 232, 240)
        doc.rect(mg, y, pw - mg * 2, 7, 'F')
        doc.setDrawColor(148, 163, 184)
        doc.rect(mg, y, horColW, 7)
        doc.setFont('helvetica', 'bold'); doc.setFontSize(7); doc.setTextColor(30, 41, 59)
        doc.text('HORARIO', mg + horColW / 2, y + 4.7, { align: 'center' })

        week.forEach((dKey, idx) => {
          const x = mg + horColW + idx * dayColW
          doc.rect(x, y, dayColW, 7)
          const [, mo, da] = dKey.split('-')
          const label = dKey.startsWith(mes) ? `${DOW_LABELS[idx]} ${da}` : `${DOW_LABELS[idx]} ${da}/${mo}`
          doc.text(sanitizePdfText(label), x + dayColW / 2, y + 4.7, { align: 'center' })
        })
        y += 7

        for (const f of pdfFranjas) {
          doc.setFillColor(248, 250, 252)
          doc.rect(mg, y, horColW, 7, 'FD')
          doc.setFont('helvetica', 'bold'); doc.setFontSize(6.8); doc.setTextColor(30, 41, 59)
          const hText = `${f.horaEntrada.replace(':', '.')} A ${f.horaSalida.replace(':', '.')}`
          doc.text(hText, mg + horColW / 2, y + (f.puesto ? 3.2 : 4.6), { align: 'center' })
          if (f.puesto) {
            doc.setFont('helvetica', 'normal'); doc.setFontSize(5.5); doc.setTextColor(100, 116, 139)
            doc.text(sanitizePdfText(f.puesto).slice(0, 22), mg + horColW / 2, y + 5.8, { align: 'center' })
          }

          week.forEach((dKey, idx) => {
            const x = mg + horColW + idx * dayColW
            doc.rect(x, y, dayColW, 7)
            const cellItems = byCell.get(`${objKey}|${dKey}|${f.fila}`) ?? []
            if (cellItems.length > 0) {
              const names = cellItems
                .map((c) => shortDisplayName(c.vigilador, duplicateLastNames))
                .join(' - ')
              doc.setFont('helvetica', cellItems.length === 1 && f.puesto ? 'bold' : 'normal')
              doc.setFontSize(6.2)
              doc.setTextColor(15, 23, 42)
              const fit = (doc.splitTextToSize(sanitizePdfText(names), dayColW - 2) as string[])[0] ?? ''
              doc.text(fit, x + dayColW / 2, y + 4.5, { align: 'center' })
            }
          })
          y += 7
        }
        y += 3
      }

      const slug = sec?.objetivo ? `_${sanitizePdfText(sec.objetivo.nombre).replace(/\s+/g, '_')}` : ''
      doc.save(`Turnos_Rotativos${slug}_${mes}.pdf`)
    } catch {
      toast.error('No se pudo exportar el PDF')
    } finally {
      setDownloadingPdf(false)
    }
  }

  const filteredVigiladoresModal = vigSearch.trim()
    ? vigiladores.filter((v) =>
        `${v.apellido} ${v.nombre} ${v.dni}`.toLowerCase().includes(vigSearch.trim().toLowerCase()),
      )
    : vigiladores

  const currentCellAssignedTurnos = editingCell
    ? byCell.get(`${editingCell.objetivoId ?? '__NULL__'}|${editingCell.fecha}|${editingCell.fila}`) ?? []
    : []

  const destObjetivoInMove = objetivos.find((o) => o.id === targetObjId) ?? null
  const destFranjasInMove = destObjetivoInMove ? destObjetivoInMove.franjas : fallbackFranjas

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => router.push('/legajos')}
            className="flex items-center gap-1.5 text-xs font-medium"
            style={{ color: 'var(--color-text-muted)' }}
          >
            <ArrowLeft size={14} /> Volver a Legajos
          </button>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl gradient-bg flex items-center justify-center shrink-0">
              <Calendar size={18} className="text-white" />
            </div>
            <div>
              <h1 className="text-2xl font-bold capitalize" style={{ color: 'var(--color-text)' }}>
                Turnos por objetivo — {mesLabel}
              </h1>
              <p className="text-sm" style={{ color: 'var(--color-text-muted)' }}>
                Control multi-objetivo con colores, reemplazos rápidos y bloqueo por superposición o descanso menor a {descansoMinimoHoras} hs
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center rounded-xl border overflow-hidden" style={{ background: 'var(--color-surface)', borderColor: 'var(--color-border)' }}>
            <button
              type="button"
              onClick={() => setMes((m) => shiftMes(m, -1))}
              className="p-2 hover:bg-[var(--color-surface-raised)]"
              style={{ color: 'var(--color-text-muted)' }}
              title="Mes anterior"
            >
              <ChevronLeft size={16} />
            </button>
            <input
              type="month"
              value={mes}
              onChange={(e) => e.target.value && setMes(e.target.value)}
              className="px-2 py-1.5 text-sm outline-none bg-transparent"
              style={{ color: 'var(--color-text)' }}
            />
            <button
              type="button"
              onClick={() => setMes((m) => shiftMes(m, 1))}
              className="p-2 hover:bg-[var(--color-surface-raised)]"
              style={{ color: 'var(--color-text-muted)' }}
              title="Mes siguiente"
            >
              <ChevronRight size={16} />
            </button>
          </div>

          <select
            value={vigFilter}
            onChange={(e) => setVigFilter(e.target.value)}
            className="rounded-xl px-3 py-2 text-sm border outline-none"
            style={{ background: 'var(--color-surface)', borderColor: 'var(--color-border)', color: 'var(--color-text)' }}
          >
            <option value="">Todos los vigiladores</option>
            {vigiladores.map((v) => (
              <option key={v.id} value={v.id}>{v.apellido}, {v.nombre}</option>
            ))}
          </select>

          <Button
            variant="secondary"
            size="sm"
            onClick={() => { setRestHoursDraft(String(descansoMinimoHoras)); setRestModalOpen(true) }}
          >
            <Settings2 size={14} className="mr-1.5" /> Descanso ({descansoMinimoHoras} hs)
          </Button>
          {activeObjView !== 'ALL' && (
            <Button variant="secondary" size="sm" onClick={handleDownloadPdf} loading={downloadingPdf}>
              <Download size={14} className="mr-1.5" /> PDF Planilla
            </Button>
          )}
        </div>
      </div>

      {/* Barra de Objetivos con Colores + vínculo a Empresas */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          {objetivos.length > 1 && (
            <button
              type="button"
              onClick={() => setSelectedObjId('ALL')}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold border transition-all"
              style={{
                background: activeObjView === 'ALL' ? 'var(--color-primary)' : 'var(--color-surface)',
                borderColor: activeObjView === 'ALL' ? 'var(--color-primary)' : 'var(--color-border)',
                color: activeObjView === 'ALL' ? '#ffffff' : 'var(--color-text-muted)',
              }}
            >
              Todos los objetivos ({objetivos.length})
            </button>
          )}

          {objetivos.map((o) => {
            const active = activeObjView === o.id
            return (
              <div
                key={o.id}
                className="inline-flex items-center rounded-xl border overflow-hidden transition-all"
                style={{
                  background: active ? `${o.color}18` : 'var(--color-surface)',
                  borderColor: active ? o.color : 'var(--color-border)',
                }}
              >
                <button
                  type="button"
                  onClick={() => setSelectedObjId(o.id)}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold"
                  style={{ color: 'var(--color-text)' }}
                >
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: o.color }} />
                  <span>{o.nombre}</span>
                </button>
                <button
                  type="button"
                  onClick={() => openEditObjetivo(o)}
                  className="px-2 py-2 hover:bg-[var(--color-surface-raised)]"
                  style={{ color: 'var(--color-text-subtle)' }}
                  title="Configurar objetivo, empresa, color y horarios"
                >
                  <Pencil size={12} />
                </button>
              </div>
            )
          })}

          <Button size="sm" variant="secondary" onClick={openNewObjetivo}>
            <Plus size={14} className="mr-1" /> Nuevo objetivo
          </Button>
        </div>

        {currentObjetivo?.empresa && (
          <Link
            href={`/empresas/${currentObjetivo.empresa.id}`}
            className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-xl border"
            style={{
              background: 'var(--color-surface)',
              borderColor: 'var(--color-border)',
              color: 'var(--color-text-muted)',
            }}
          >
            <Building2 size={13} style={{ color: currentObjetivo.color }} />
            Empresa: <b style={{ color: 'var(--color-text)' }}>{currentObjetivo.empresa.name}</b>
            <ExternalLink size={11} />
          </Link>
        )}
      </div>

      {/* Avisos operativos */}
      {(carnetsVencidosAsignados.length > 0 || diasSinCubrir.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {carnetsVencidosAsignados.length > 0 && (
            <div
              className="rounded-2xl p-3.5 flex items-start gap-3"
              style={{ background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.25)' }}
            >
              <AlertTriangle size={17} className="text-red-500 shrink-0 mt-0.5" />
              <div className="text-xs space-y-1">
                <p className="font-semibold text-red-500">
                  {carnetsVencidosAsignados.length} vigilador{carnetsVencidosAsignados.length !== 1 ? 'es' : ''} asignado{carnetsVencidosAsignados.length !== 1 ? 's' : ''} con credencial vencida:
                </p>
                <div className="flex flex-wrap gap-x-3 gap-y-1">
                  {carnetsVencidosAsignados.map((v) => (
                    <Link key={v.id} href={`/legajos/${v.id}`} className="underline font-medium" style={{ color: 'var(--color-text)' }}>
                      {v.apellido}, {v.nombre}
                    </Link>
                  ))}
                </div>
              </div>
            </div>
          )}

          {diasSinCubrir.length > 0 && (
            <div
              className="rounded-2xl p-3.5 flex items-start gap-3"
              style={{ background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.25)' }}
            >
              <Clock size={17} className="text-amber-500 shrink-0 mt-0.5" />
              <div className="text-xs space-y-0.5">
                <p className="font-semibold text-amber-500">
                  {diasSinCubrir.length} día{diasSinCubrir.length !== 1 ? 's' : ''} en {currentObjetivo?.nombre ?? 'este mes'} con turnos sin cubrir:
                </p>
                <p style={{ color: 'var(--color-text-muted)' }}>
                  {diasSinCubrir.slice(0, 10).map((d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`).join(', ')}
                  {diasSinCubrir.length > 10 ? ` (+${diasSinCubrir.length - 10} más)` : ''}
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Grillas semanales */}
      {isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-44 rounded-2xl animate-pulse" style={{ background: 'var(--color-surface)' }} />
          ))}
        </div>
      ) : (
        <div className="space-y-4">
          {weeks.map((week, wIdx) => (
            <div
              key={week[0] ?? wIdx}
              className="rounded-2xl overflow-x-auto"
              style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
            >
              <table className="w-full text-xs border-collapse min-w-[940px]">
                <thead>
                  <tr style={{ background: 'var(--color-surface-raised)', borderBottom: '1px solid var(--color-border)' }}>
                    <th
                      className="px-3 py-2.5 text-left font-bold uppercase tracking-wider w-44"
                      style={{ color: 'var(--color-text-muted)', borderRight: '1px solid var(--color-border)' }}
                    >
                      Horario / Objetivo
                    </th>
                    {week.map((dKey, idx) => {
                      const inMonth = dKey.startsWith(mes)
                      const isToday = dKey === hoyKey
                      const [, mo, da] = dKey.split('-')
                      return (
                        <th
                          key={dKey}
                          className="px-2 py-2.5 text-center font-bold uppercase tracking-wide"
                          style={{
                            color: isToday ? 'var(--color-primary)' : inMonth ? 'var(--color-text)' : 'var(--color-text-subtle)',
                            borderRight: idx < 6 ? '1px solid var(--color-border)' : undefined,
                          }}
                        >
                          {DOW_LABELS[idx]} {inMonth ? da : `${da}/${mo}`}
                        </th>
                      )
                    })}
                  </tr>
                </thead>
                <tbody>
                  {visibleSections.map((sec) => {
                    const objColor = sec.objetivo?.color ?? '#3b82f6'
                    const objKey = sec.objetivo?.id ?? '__NULL__'

                    return sec.franjas.map((f, fIdx) => (
                      <tr
                        key={`${objKey}-${f.fila}`}
                        style={{ borderBottom: '1px solid var(--color-border)' }}
                      >
                        <td
                          className="px-3 py-2.5 font-semibold whitespace-nowrap relative"
                          style={{
                            background: 'var(--color-surface-raised)',
                            color: 'var(--color-text)',
                            borderRight: '1px solid var(--color-border)',
                            borderLeft: `4px solid ${objColor}`,
                          }}
                        >
                          {sec.objetivo && (activeObjView === 'ALL' || fIdx === 0) && (
                            <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide mb-0.5" style={{ color: objColor }}>
                              <span>{sec.objetivo.nombre}</span>
                            </div>
                          )}
                          <div>{f.horaEntrada} a {f.horaSalida}</div>
                          {f.puesto && (
                            <div className="text-[10px] font-normal" style={{ color: 'var(--color-text-subtle)' }}>
                              {f.puesto}
                            </div>
                          )}
                        </td>

                        {week.map((dKey, idx) => {
                          const inMonth = dKey.startsWith(mes)
                          const items = byCell.get(`${objKey}|${dKey}|${f.fila}`) ?? []
                          const matchesFilter = !vigFilter || items.some((i) => i.vigiladorId === vigFilter)
                          const dimmed = (!!vigFilter && !matchesFilter) || (!inMonth && items.length === 0)
                          const hasExpired = items.some(
                            (i) => i.vigilador.carnetVencimiento && daysUntilDateOnly(i.vigilador.carnetVencimiento) < 0,
                          )

                          return (
                            <td
                              key={dKey}
                              onClick={() => openCellEditor(sec.objetivo?.id ?? null, dKey, f.fila)}
                              className="px-2 py-2 text-center cursor-pointer transition-colors hover:bg-[var(--color-primary)]/10 align-middle"
                              style={{
                                borderRight: idx < 6 ? '1px solid var(--color-border)' : undefined,
                                opacity: dimmed ? 0.30 : 1,
                                background: items.length > 0 ? `${objColor}10` : undefined,
                              }}
                              title="Clic para asignar, mover o reemplazar vigiladores"
                            >
                              {items.length === 0 ? (
                                <span className="text-[11px]" style={{ color: 'var(--color-text-subtle)' }}>—</span>
                              ) : (
                                <div className="flex items-center justify-center gap-1 flex-wrap">
                                  <span
                                    className={`text-[11px] leading-tight ${
                                      items.length === 1 && f.puesto ? 'font-bold' : 'font-medium'
                                    }`}
                                    style={{ color: 'var(--color-text)' }}
                                  >
                                    {items.map((c) => shortDisplayName(c.vigilador, duplicateLastNames)).join(' - ')}
                                  </span>
                                  {hasExpired && (
                                    <span className="inline-block w-1.5 h-1.5 rounded-full bg-red-500 shrink-0" title="Credencial vencida" />
                                  )}
                                </div>
                              )}
                            </td>
                          )
                        })}
                      </tr>
                    ))
                  })}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}

      {/* Resumen mensual de guardias, horas y objetivos por vigilador */}
      {!isLoading && resumenPorVigilador.length > 0 && (
        <div className="surface rounded-2xl p-4 space-y-3" style={{ border: '1px solid var(--color-border)' }}>
          <div className="flex items-center gap-2">
            <Users size={15} style={{ color: 'var(--color-primary)' }} />
            <h2 className="text-sm font-bold" style={{ color: 'var(--color-text)' }}>
              Resumen por vigilador ({mesLabel}{currentObjetivo ? ` · ${currentObjetivo.nombre}` : ''})
            </h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {resumenPorVigilador.map((r) => (
              <Link
                key={r.id}
                href={`/legajos/${r.id}`}
                className="rounded-xl p-3 flex items-center justify-between gap-2 transition-colors hover:border-[var(--color-primary)]/50 border"
                style={{ background: 'var(--color-surface-raised)', borderColor: 'var(--color-border)' }}
              >
                <div className="min-w-0 space-y-1">
                  <p className="text-xs font-semibold truncate flex items-center gap-1.5" style={{ color: 'var(--color-text)' }}>
                    {r.label}
                    {r.carnetVencido && <span className="w-2 h-2 rounded-full bg-red-500 shrink-0" title="Carnet vencido" />}
                  </p>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[11px]" style={{ color: 'var(--color-text-subtle)' }}>
                      {r.guardias} guardia{r.guardias !== 1 ? 's' : ''}
                    </span>
                    {Array.from(r.porObjetivo.values()).map((ob) => (
                      <span
                        key={ob.nombre}
                        className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full"
                        style={{ background: `${ob.color}20`, color: ob.color }}
                      >
                        <span className="w-1.5 h-1.5 rounded-full" style={{ background: ob.color }} />
                        {ob.guardias}
                      </span>
                    ))}
                  </div>
                </div>
                <span className="text-xs font-bold shrink-0" style={{ color: 'var(--color-primary)' }}>
                  {r.horas} hs
                </span>
              </Link>
            ))}
          </div>
        </div>
      )}

      {/* Modal Edición de Celda (con disponibilidad y descansos en vivo + acceso a Mover/Reemplazar) */}
      <Modal
        open={!!editingCell}
        onClose={() => setEditingCell(null)}
        title={
          editingCell && editingFranja
            ? `${editingObjetivo ? `${editingObjetivo.nombre} · ` : ''}${editingCell.fecha.split('-').reverse().join('/')} (${editingFranja.horaEntrada} a ${editingFranja.horaSalida})`
            : 'Asignar turno'
        }
      >
        <div className="space-y-3">
          {/* Acciones rápidas de Mover / Reemplazar para los que ya están en esta celda */}
          {currentCellAssignedTurnos.length > 0 && (
            <div className="rounded-xl p-2.5 space-y-1.5" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)' }}>
              <p className="text-[11px] font-semibold" style={{ color: 'var(--color-text-muted)' }}>
                Reemplazar o mover a otro objetivo:
              </p>
              <div className="flex flex-wrap gap-1.5">
                {currentCellAssignedTurnos.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => openMoveModal(t)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1.5 rounded-lg border transition-colors hover:border-[var(--color-primary)]"
                    style={{ background: 'var(--color-surface)', borderColor: 'var(--color-border)', color: 'var(--color-text)' }}
                  >
                    <ArrowLeftRight size={12} style={{ color: 'var(--color-primary)' }} />
                    {t.vigilador.apellido}, {t.vigilador.nombre}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium" style={{ color: 'var(--color-text-muted)' }}>
              Seleccionados: <b style={{ color: 'var(--color-text)' }}>{selectedIds.length}</b>
            </span>
            <button
              type="button"
              onClick={copyFromPrevDay}
              className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-lg"
              style={{ background: 'var(--color-surface-raised)', color: 'var(--color-primary)' }}
            >
              <Copy size={12} /> Copiar día anterior
            </button>
          </div>

          <Input
            placeholder="Buscar vigilador..."
            value={vigSearch}
            onChange={(e) => setVigSearch(e.target.value)}
          />

          <div
            className="max-h-60 overflow-y-auto divide-y rounded-xl border"
            style={{ borderColor: 'var(--color-border)' }}
          >
            {filteredVigiladoresModal.map((v) => {
              const checked = selectedIds.includes(v.id)
              const vencido = !!v.carnetVencimiento && daysUntilDateOnly(v.carnetVencimiento) < 0
              const avail = liveAvailabilityByVig.get(v.id) ?? { ok: true as const }
              const blocked = !avail.ok && !checked

              return (
                <label
                  key={v.id}
                  className={`flex items-start justify-between gap-2 px-3 py-2 text-xs ${
                    blocked ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer hover:bg-[var(--color-surface-raised)]'
                  }`}
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={blocked}
                      onChange={() => !blocked && toggleVigSelection(v.id)}
                      className="rounded mt-0.5"
                    />
                    <div className="min-w-0">
                      <p className="font-medium truncate" style={{ color: 'var(--color-text)' }}>
                        {v.apellido}, {v.nombre}
                      </p>
                      {!avail.ok && (
                        <p className="text-[10px] text-red-400 leading-snug mt-0.5">
                          {avail.reason}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {vencido && (
                      <span className="text-[10px] font-semibold text-amber-500">Carnet venc.</span>
                    )}
                    {avail.ok ? (
                      <span className="text-[10px] font-semibold text-emerald-500">Libre</span>
                    ) : (
                      <span className="text-[10px] font-semibold text-red-500">
                        {avail.kind === 'SUPERPOSICION' ? 'Ocupado' : 'En descanso'}
                      </span>
                    )}
                  </div>
                </label>
              )
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            <Input
              label="Repetir hasta inclusive (opcional)"
              type="date"
              min={editingCell?.fecha}
              value={repeatUntil}
              onChange={(e) => setRepeatUntil(e.target.value)}
            />
            <Input
              label="Puesto / Referencia (opcional)"
              placeholder={editingFranja?.puesto ?? editingObjetivo?.nombre ?? 'Puesto'}
              value={cellLugar}
              onChange={(e) => setCellLugar(e.target.value)}
            />
          </div>
          <Input
            label="Observaciones (opcional)"
            value={cellObs}
            onChange={(e) => setCellObs(e.target.value)}
            placeholder="Guardia extra, cobertura, etc."
          />
        </div>

        <ModalFooter>
          <Button variant="danger" onClick={() => handleSaveCell(true)} loading={savingCell}>
            Vaciar celda
          </Button>
          <Button variant="secondary" onClick={() => setEditingCell(null)}>Cancelar</Button>
          <Button onClick={() => handleSaveCell(false)} loading={savingCell}>Guardar</Button>
        </ModalFooter>
      </Modal>

      {/* Modal Mover / Reemplazar Vigilador entre Objetivos */}
      <Modal
        open={!!moveModalTurno}
        onClose={() => setMoveModalTurno(null)}
        title={
          moveModalTurno
            ? `Mover o reemplazar — ${moveModalTurno.vigilador.apellido}, ${moveModalTurno.vigilador.nombre}`
            : 'Mover o reemplazar'
        }
      >
        {moveModalTurno && (
          <div className="space-y-3.5">
            <div className="rounded-xl p-3 text-xs" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)' }}>
              <span style={{ color: 'var(--color-text-muted)' }}>Turno actual: </span>
              <b style={{ color: 'var(--color-text)' }}>
                {moveModalTurno.objetivo?.nombre ?? 'Objetivo'} · {moveModalTurno.fecha.split('-').reverse().join('/')}
              </b>
            </div>

            {/* 1. Quién lo reemplaza en el puesto que deja */}
            <div>
              <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--color-text)' }}>
                1. ¿Quién queda cubriendo este puesto? (opcional si sólo se traslada)
              </label>
              <select
                value={reemplazoVigId}
                onChange={(e) => setReemplazoVigId(e.target.value)}
                className="w-full rounded-xl px-3 py-2.5 text-xs border outline-none"
                style={{ background: 'var(--color-surface)', borderColor: 'var(--color-border)', color: 'var(--color-text)' }}
              >
                <option value="">Nadie (dejar sin reemplazo)</option>
                {replacementCandidates.map(({ vig, check }) => (
                  <option key={vig.id} value={vig.id} disabled={!check.ok}>
                    {check.ok ? '🟢 ' : '🔴 '}
                    {vig.apellido}, {vig.nombre}
                    {!check.ok ? ` — ${check.reason}` : ' (Disponible)'}
                  </option>
                ))}
              </select>
            </div>

            {/* 2. Mover al vigilador a otro objetivo/horario */}
            <div className="space-y-2.5 pt-2 border-t" style={{ borderColor: 'var(--color-border)' }}>
              <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer" style={{ color: 'var(--color-text)' }}>
                <input
                  type="checkbox"
                  checked={moveToTarget}
                  onChange={(e) => setMoveToTarget(e.target.checked)}
                  className="rounded"
                />
                2. Trasladar a {moveModalTurno.vigilador.apellido} a otro objetivo / horario
              </label>

              {moveToTarget && (
                <div className="space-y-2.5 pl-1">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--color-text-muted)' }}>
                        Objetivo destino
                      </label>
                      <select
                        value={targetObjId}
                        onChange={(e) => {
                          const id = e.target.value
                          setTargetObjId(id)
                          const ob = objetivos.find((o) => o.id === id)
                          if (ob?.franjas[0]) setTargetFila(ob.franjas[0].fila)
                        }}
                        className="w-full rounded-xl px-3 py-2 text-xs border outline-none"
                        style={{ background: 'var(--color-surface)', borderColor: 'var(--color-border)', color: 'var(--color-text)' }}
                      >
                        {objetivos.map((o) => (
                          <option key={o.id} value={o.id}>{o.nombre}</option>
                        ))}
                      </select>
                    </div>
                    <Input
                      label="Fecha destino"
                      type="date"
                      value={targetFecha}
                      onChange={(e) => setTargetFecha(e.target.value)}
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--color-text-muted)' }}>
                      Horario en destino
                    </label>
                    <select
                      value={targetFila}
                      onChange={(e) => setTargetFila(Number(e.target.value))}
                      className="w-full rounded-xl px-3 py-2 text-xs border outline-none"
                      style={{ background: 'var(--color-surface)', borderColor: 'var(--color-border)', color: 'var(--color-text)' }}
                    >
                      {destFranjasInMove.map((f) => (
                        <option key={f.fila} value={f.fila}>
                          {f.horaEntrada} a {f.horaSalida}{f.puesto ? ` (${f.puesto})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  {targetMoveCheck.ok ? (
                    <div className="flex items-center gap-1.5 text-xs text-emerald-500 font-medium">
                      <CheckCircle2 size={14} /> Horario y descanso mínimo cumplidos en destino
                    </div>
                  ) : (
                    <div className="flex items-start gap-2 rounded-xl p-2.5 text-xs text-red-400" style={{ background: 'rgba(239,68,68,0.10)' }}>
                      <ShieldAlert size={15} className="shrink-0 mt-0.5" />
                      <span>{targetMoveCheck.reason}</span>
                    </div>
                  )}
                </div>
              )}
            </div>

            <Input
              label="Motivo / Observación (opcional)"
              placeholder="Cobertura por franco, ausencia, refuerzo..."
              value={moveObs}
              onChange={(e) => setMoveObs(e.target.value)}
            />
          </div>
        )}
        <ModalFooter>
          <Button variant="secondary" onClick={() => setMoveModalTurno(null)}>Cancelar</Button>
          <Button
            onClick={handleConfirmMove}
            loading={savingMove}
            disabled={(moveToTarget && !targetMoveCheck.ok) || (!moveToTarget && !reemplazoVigId)}
          >
            Confirmar cambio
          </Button>
        </ModalFooter>
      </Modal>

      {/* Modal Crear / Editar Objetivo de Seguridad */}
      <Modal
        open={objModalOpen}
        onClose={() => setObjModalOpen(false)}
        title={editingObj ? `Configurar objetivo — ${editingObj.nombre}` : 'Nuevo objetivo de seguridad'}
      >
        <div className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium mb-1" style={{ color: 'var(--color-text-muted)' }}>
              Vincular con Empresa del CRM (opcional)
            </label>
            <select
              value={objEmpresaId}
              onChange={(e) => {
                const id = e.target.value
                setObjEmpresaId(id)
                const emp = empresasOpts.find((x) => x.id === id)
                if (emp && !objNombre.trim()) setObjNombre(emp.name)
              }}
              className="w-full rounded-xl px-3 py-2.5 text-xs border outline-none"
              style={{ background: 'var(--color-surface)', borderColor: 'var(--color-border)', color: 'var(--color-text)' }}
            >
              <option value="">Sin vincular / definir después</option>
              {empresasOpts.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}{e.city ? ` (${e.city})` : ''}{e.isCliente ? ' · Cliente' : ''}
                </option>
              ))}
            </select>
          </div>

          <Input
            label="Nombre visible del objetivo *"
            placeholder="Ej. Petrosurco, Hotel Howard Johnson, Terrenos La Loma"
            value={objNombre}
            onChange={(e) => setObjNombre(e.target.value)}
          />

          <div>
            <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--color-text-muted)' }}>
              Color identificatorio
            </label>
            <div className="flex items-center gap-2 flex-wrap">
              {OBJETIVO_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setObjColor(c)}
                  className="w-7 h-7 rounded-full transition-transform"
                  style={{
                    background: c,
                    outline: objColor === c ? `3px solid ${c}` : 'none',
                    outlineOffset: '2px',
                    transform: objColor === c ? 'scale(1.1)' : 'scale(1)',
                  }}
                />
              ))}
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t" style={{ borderColor: 'var(--color-border)' }}>
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-semibold" style={{ color: 'var(--color-text)' }}>
                Franjas horarias de este objetivo
              </span>
              <div className="flex items-center gap-1 flex-wrap">
                {FRANJA_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => setObjFranjas(p.franjas.map((f) => ({ ...f })))}
                    className="text-[10px] font-semibold px-2 py-1 rounded-lg border"
                    style={{ background: 'var(--color-surface-raised)', borderColor: 'var(--color-border)', color: 'var(--color-text-muted)' }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            {objFranjas.map((f, idx) => (
              <div key={f.fila} className="flex items-center gap-2">
                <input
                  type="time"
                  value={f.horaEntrada}
                  onChange={(e) =>
                    setObjFranjas((prev) => prev.map((r, i) => (i === idx ? { ...r, horaEntrada: e.target.value } : r)))
                  }
                  className="px-2.5 py-2 rounded-xl text-xs border"
                  style={{ background: 'var(--color-surface-raised)', borderColor: 'var(--color-border)', color: 'var(--color-text)' }}
                />
                <span className="text-xs" style={{ color: 'var(--color-text-subtle)' }}>a</span>
                <input
                  type="time"
                  value={f.horaSalida}
                  onChange={(e) =>
                    setObjFranjas((prev) => prev.map((r, i) => (i === idx ? { ...r, horaSalida: e.target.value } : r)))
                  }
                  className="px-2.5 py-2 rounded-xl text-xs border"
                  style={{ background: 'var(--color-surface-raised)', borderColor: 'var(--color-border)', color: 'var(--color-text)' }}
                />
                <Input
                  placeholder="Puesto / nota (opcional)"
                  value={f.puesto ?? ''}
                  onChange={(e) =>
                    setObjFranjas((prev) => prev.map((r, i) => (i === idx ? { ...r, puesto: e.target.value } : r)))
                  }
                  className="flex-1"
                />
                {objFranjas.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setObjFranjas((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-2 hover:text-red-400"
                    style={{ color: 'var(--color-text-subtle)' }}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            ))}
            <button
              type="button"
              onClick={() => {
                const nextFila = objFranjas.reduce((m, f) => Math.max(m, f.fila), 0) + 1
                setObjFranjas((prev) => [...prev, { fila: nextFila, horaEntrada: '22:00', horaSalida: '06:00', puesto: '' }])
              }}
              className="inline-flex items-center gap-1 text-xs font-semibold"
              style={{ color: 'var(--color-primary)' }}
            >
              <Plus size={13} /> Agregar fila / puesto
            </button>
          </div>
        </div>
        <ModalFooter>
          <Button variant="secondary" onClick={() => setObjModalOpen(false)}>Cancelar</Button>
          <Button onClick={handleSaveObjetivo} loading={savingObj}>Guardar objetivo</Button>
        </ModalFooter>
      </Modal>

      {/* Modal Regla de Descanso Mínimo */}
      <Modal
        open={restModalOpen}
        onClose={() => setRestModalOpen(false)}
        title="Control de descanso mínimo entre turnos"
        size="sm"
      >
        <div className="space-y-3">
          <p className="text-xs leading-relaxed" style={{ color: 'var(--color-text-muted)' }}>
            El sistema bloquea superposiciones de horario y exige que cada vigilador tenga al menos la misma cantidad de horas de descanso que duró su turno anterior, con este piso mínimo:
          </p>
          <Input
            label="Piso mínimo de descanso (horas)"
            type="number"
            min={0}
            max={24}
            value={restHoursDraft}
            onChange={(e) => setRestHoursDraft(e.target.value)}
          />
        </div>
        <ModalFooter>
          <Button variant="secondary" onClick={() => setRestModalOpen(false)}>Cancelar</Button>
          <Button onClick={handleSaveRestConfig} loading={savingRest}>Guardar</Button>
        </ModalFooter>
      </Modal>
    </div>
  )
}
