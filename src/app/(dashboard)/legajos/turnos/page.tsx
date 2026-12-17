'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft, Calendar, ChevronLeft, ChevronRight, Settings2, Download,
  AlertTriangle, Copy, Plus, Trash2, Users, Clock,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { daysUntilDateOnly, argentinaDayKey } from '@/lib/timezone'
import { sanitizePdfText } from '@/lib/pdf-text'
import type { LegajoFranja } from '@/lib/legajos-turnos'
import toast from 'react-hot-toast'

interface VigiladorOpt {
  id: string
  nombre: string
  apellido: string
  dni: string
  carnetVencimiento: string | null
  lugarTrabajo: string | null
}

interface TurnoCellItem {
  id: string
  vigiladorId: string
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
  for (let i = 0; i < days.length; i += 7) {
    weeks.push(days.slice(i, i + 7))
  }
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

function hoursForFranja(f: LegajoFranja): number {
  const [eh, em] = f.horaEntrada.split(':').map(Number)
  const [sh, sm] = f.horaSalida.split(':').map(Number)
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

export default function LegajosTurnosRotativosPage() {
  const router = useRouter()
  const qc = useQueryClient()
  const [mes, setMes] = useState(mesActual())
  const [vigFilter, setVigFilter] = useState('')
  const [downloadingPdf, setDownloadingPdf] = useState(false)

  // Modal edición de celda
  const [editingCell, setEditingCell] = useState<{ fecha: string; fila: number } | null>(null)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [repeatUntil, setRepeatUntil] = useState('')
  const [cellLugar, setCellLugar] = useState('')
  const [cellObs, setCellObs] = useState('')
  const [vigSearch, setVigSearch] = useState('')
  const [savingCell, setSavingCell] = useState(false)

  // Modal configuración de filas / franjas
  const [configOpen, setConfigOpen] = useState(false)
  const [franjasDraft, setFranjasDraft] = useState<LegajoFranja[]>([])
  const [savingConfig, setSavingConfig] = useState(false)

  const { data, isLoading } = useQuery({
    queryKey: ['legajos-turnos-grid', mes],
    queryFn: async () => {
      const res = await fetch(`/api/legajos/turnos?mes=${mes}`)
      if (!res.ok) throw new Error('Error al cargar turnos rotativos')
      return res.json()
    },
    staleTime: 30_000,
  })

  const gridData = data?.data
  const franjas: LegajoFranja[] = gridData?.franjas ?? []
  const vigiladores: VigiladorOpt[] = gridData?.vigiladores ?? []
  const turnos: TurnoCellItem[] = gridData?.turnos ?? []
  const weeks = useMemo(
    () => enumerateWeeks(gridData?.startKey ?? '', gridData?.endKey ?? ''),
    [gridData?.startKey, gridData?.endKey],
  )

  // Detectar apellidos repetidos (ej. 3 González) para mostrar "GONZÁLEZ MAXIMILIANO" / "GONZÁLEZ LUCIANO".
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

  // Mapa `YYYY-MM-DD|fila` → turnos asignados
  const byCell = useMemo(() => {
    const map = new Map<string, TurnoCellItem[]>()
    for (const t of turnos) {
      const k = `${t.fecha}|${t.fila}`
      const arr = map.get(k) ?? []
      arr.push(t)
      map.set(k, arr)
    }
    return map
  }, [turnos])

  const hoyKey = argentinaDayKey()
  const [mesYear, mesNum] = mes.split('-').map(Number)
  const mesLabel = new Date(mesYear, mesNum - 1, 1).toLocaleDateString('es-AR', { month: 'long', year: 'numeric' })

  // Días dentro del mes seleccionado que tienen alguna franja sin cubrir
  const diasSinCubrir = useMemo(() => {
    if (franjas.length === 0) return []
    const daysInMonth = weeks.flat().filter((d) => d.startsWith(mes))
    return daysInMonth.filter((d) =>
      franjas.some((f) => (byCell.get(`${d}|${f.fila}`)?.length ?? 0) === 0),
    )
  }, [weeks, mes, franjas, byCell])

  // Vigiladores con carnet vencido que tienen turnos este mes
  const carnetsVencidosAsignados = useMemo(() => {
    const seen = new Map<string, { id: string; nombre: string; apellido: string; vence: string }>()
    for (const t of turnos) {
      if (!t.fecha.startsWith(mes)) continue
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
  }, [turnos, mes])

  // Resumen de guardias y horas en el mes por vigilador
  const resumenPorVigilador = useMemo(() => {
    const franjaHours = new Map<number, number>(franjas.map((f) => [f.fila, hoursForFranja(f)]))
    const totals = new Map<string, { id: string; label: string; guardias: number; horas: number; carnetVencido: boolean }>()
    for (const v of vigiladores) {
      totals.set(v.id, {
        id: v.id,
        label: `${v.apellido}, ${v.nombre}`,
        guardias: 0,
        horas: 0,
        carnetVencido: !!v.carnetVencimiento && daysUntilDateOnly(v.carnetVencimiento) < 0,
      })
    }
    for (const t of turnos) {
      if (!t.fecha.startsWith(mes)) continue
      const row = totals.get(t.vigiladorId) ?? {
        id: t.vigiladorId,
        label: `${t.vigilador.apellido}, ${t.vigilador.nombre}`,
        guardias: 0,
        horas: 0,
        carnetVencido: !!t.vigilador.carnetVencimiento && daysUntilDateOnly(t.vigilador.carnetVencimiento) < 0,
      }
      row.guardias += 1
      row.horas += franjaHours.get(t.fila) ?? 8
      totals.set(t.vigiladorId, row)
    }
    return Array.from(totals.values()).filter((r) => r.guardias > 0 || vigiladores.some((v) => v.id === r.id))
  }, [turnos, vigiladores, franjas, mes])

  const openCellEditor = (fecha: string, fila: number) => {
    const current = byCell.get(`${fecha}|${fila}`) ?? []
    setEditingCell({ fecha, fila })
    setSelectedIds(current.map((c) => c.vigiladorId))
    setRepeatUntil('')
    setCellLugar(current[0]?.lugarTrabajo ?? '')
    setCellObs(current[0]?.observaciones ?? '')
    setVigSearch('')
  }

  const copyFromPrevDay = () => {
    if (!editingCell) return
    const prev = byCell.get(`${prevDayKey(editingCell.fecha)}|${editingCell.fila}`) ?? []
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
          fechas,
          fila: editingCell.fila,
          vigiladorIds: clearCell ? [] : selectedIds,
          lugarTrabajo: cellLugar || null,
          observaciones: cellObs || null,
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        toast.error(json.error ?? 'Error al guardar turno')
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

  const openFranjasConfig = () => {
    setFranjasDraft(franjas.map((f) => ({ ...f })))
    setConfigOpen(true)
  }

  const addFranjaRow = () => {
    const nextFila = franjasDraft.reduce((m, f) => Math.max(m, f.fila), 0) + 1
    setFranjasDraft((prev) => [...prev, { fila: nextFila, horaEntrada: '22:00', horaSalida: '06:00', puesto: '' }])
  }

  const handleSaveFranjas = async () => {
    setSavingConfig(true)
    try {
      const res = await fetch('/api/legajos/turnos', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ franjas: franjasDraft }),
      })
      const json = await res.json()
      if (!res.ok) {
        toast.error(json.error ?? 'Error al guardar franjas')
        return
      }
      toast.success('Franjas horarias actualizadas')
      qc.invalidateQueries({ queryKey: ['legajos-turnos-grid', mes] })
      setConfigOpen(false)
    } catch {
      toast.error('Error de conexión')
    } finally {
      setSavingConfig(false)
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

      doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(15, 23, 42)
      doc.text(sanitizePdfText(`TURNOS ROTATIVOS — ${mesLabel.toUpperCase()}`), mg, 12)
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(100, 116, 139)
      doc.text(sanitizePdfText(gridData?.orgName ?? ''), pw - mg, 12, { align: 'right' })

      let y = 16
      for (const week of weeks) {
        const blockH = 7 + franjas.length * 7 + 3
        if (y + blockH > ph - 10) {
          doc.addPage()
          y = 14
        }

        // Cabecera de semana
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

        // Filas horarias
        for (const f of franjas) {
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
            const cellItems = byCell.get(`${dKey}|${f.fila}`) ?? []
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

      doc.save(`Turnos_Rotativos_${mes}.pdf`)
    } catch {
      toast.error('No se pudo exportar el PDF')
    } finally {
      setDownloadingPdf(false)
    }
  }

  const editingFranja = editingCell ? franjas.find((f) => f.fila === editingCell.fila) : null
  const filteredVigiladoresModal = vigSearch.trim()
    ? vigiladores.filter((v) =>
        `${v.apellido} ${v.nombre} ${v.dni}`.toLowerCase().includes(vigSearch.trim().toLowerCase()),
      )
    : vigiladores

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
                Turnos rotativos — {mesLabel}
              </h1>
              <p className="text-sm" style={{ color: 'var(--color-text-muted)' }}>
                Tocá cualquier celda para asignar o modificar vigiladores (dupla o guardia individual)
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

          <Button variant="secondary" size="sm" onClick={openFranjasConfig}>
            <Settings2 size={14} className="mr-1.5" /> Franjas / Puestos
          </Button>
          <Button variant="secondary" size="sm" onClick={handleDownloadPdf} loading={downloadingPdf}>
            <Download size={14} className="mr-1.5" /> PDF Planilla
          </Button>
        </div>
      </div>

      {/* Avisos operativos: carnets vencidos en grilla + días con turnos sin completar */}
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
                  {carnetsVencidosAsignados.length} vigilador{carnetsVencidosAsignados.length !== 1 ? 'es' : ''} asignado{carnetsVencidosAsignados.length !== 1 ? 's' : ''} en este mes con credencial vencida:
                </p>
                <div className="flex flex-wrap gap-x-3 gap-y-1">
                  {carnetsVencidosAsignados.map((v) => (
                    <Link
                      key={v.id}
                      href={`/legajos/${v.id}`}
                      className="underline font-medium"
                      style={{ color: 'var(--color-text)' }}
                    >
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
                  {diasSinCubrir.length} día{diasSinCubrir.length !== 1 ? 's' : ''} del mes con franjas pendientes de completar:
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

      {/* Grilla semanal calcada de la planilla de Abba */}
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
              <table className="w-full text-xs border-collapse min-w-[920px]">
                <thead>
                  <tr style={{ background: 'var(--color-surface-raised)', borderBottom: '1px solid var(--color-border)' }}>
                    <th
                      className="px-3 py-2.5 text-left font-bold uppercase tracking-wider w-40"
                      style={{ color: 'var(--color-text-muted)', borderRight: '1px solid var(--color-border)' }}
                    >
                      Horario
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
                            color: isToday
                              ? 'var(--color-primary)'
                              : inMonth
                                ? 'var(--color-text)'
                                : 'var(--color-text-subtle)',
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
                  {franjas.map((f, fIdx) => (
                    <tr
                      key={f.fila}
                      style={{ borderBottom: fIdx < franjas.length - 1 ? '1px solid var(--color-border)' : undefined }}
                    >
                      <td
                        className="px-3 py-2.5 font-semibold whitespace-nowrap"
                        style={{
                          background: 'var(--color-surface-raised)',
                          color: 'var(--color-text)',
                          borderRight: '1px solid var(--color-border)',
                        }}
                      >
                        <div>{f.horaEntrada} a {f.horaSalida}</div>
                        {f.puesto && (
                          <div className="text-[10px] font-normal" style={{ color: 'var(--color-text-subtle)' }}>
                            {f.puesto}
                          </div>
                        )}
                      </td>

                      {week.map((dKey, idx) => {
                        const inMonth = dKey.startsWith(mes)
                        const items = byCell.get(`${dKey}|${f.fila}`) ?? []
                        const matchesFilter = !vigFilter || items.some((i) => i.vigiladorId === vigFilter)
                        const dimmed = (!!vigFilter && !matchesFilter) || (!inMonth && items.length === 0)
                        const hasExpired = items.some(
                          (i) => i.vigilador.carnetVencimiento && daysUntilDateOnly(i.vigilador.carnetVencimiento) < 0,
                        )

                        return (
                          <td
                            key={dKey}
                            onClick={() => openCellEditor(dKey, f.fila)}
                            className="px-2 py-2 text-center cursor-pointer transition-colors hover:bg-[var(--color-primary)]/10 align-middle"
                            style={{
                              borderRight: idx < 6 ? '1px solid var(--color-border)' : undefined,
                              opacity: dimmed ? 0.32 : 1,
                              background: vigFilter && matchesFilter ? 'rgba(99,102,241,0.10)' : undefined,
                            }}
                            title="Clic para editar este turno"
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
                                  <span
                                    className="inline-block w-1.5 h-1.5 rounded-full bg-red-500 shrink-0"
                                    title="Credencial vencida"
                                  />
                                )}
                              </div>
                            )}
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}

      {/* Resumen mensual de guardias y horas por vigilador */}
      {!isLoading && resumenPorVigilador.length > 0 && (
        <div className="surface rounded-2xl p-4 space-y-3" style={{ border: '1px solid var(--color-border)' }}>
          <div className="flex items-center gap-2">
            <Users size={15} style={{ color: 'var(--color-primary)' }} />
            <h2 className="text-sm font-bold" style={{ color: 'var(--color-text)' }}>
              Resumen del mes ({mesLabel})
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
                <div className="min-w-0">
                  <p className="text-xs font-semibold truncate flex items-center gap-1.5" style={{ color: 'var(--color-text)' }}>
                    {r.label}
                    {r.carnetVencido && <span className="w-2 h-2 rounded-full bg-red-500 shrink-0" title="Carnet vencido" />}
                  </p>
                  <p className="text-[11px]" style={{ color: 'var(--color-text-subtle)' }}>
                    {r.guardias} guardia{r.guardias !== 1 ? 's' : ''}
                  </p>
                </div>
                <span className="text-xs font-bold shrink-0" style={{ color: 'var(--color-primary)' }}>
                  {r.horas} hs
                </span>
              </Link>
            ))}
          </div>
        </div>
      )}

      {/* Modal edición de celda */}
      <Modal
        open={!!editingCell}
        onClose={() => setEditingCell(null)}
        title={
          editingCell && editingFranja
            ? `Turno ${editingCell.fecha.split('-').reverse().join('/')} · ${editingFranja.horaEntrada} a ${editingFranja.horaSalida}`
            : 'Asignar turno'
        }
      >
        <div className="space-y-3">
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
            className="max-h-56 overflow-y-auto divide-y rounded-xl border"
            style={{ borderColor: 'var(--color-border)' }}
          >
            {filteredVigiladoresModal.map((v) => {
              const checked = selectedIds.includes(v.id)
              const vencido = !!v.carnetVencimiento && daysUntilDateOnly(v.carnetVencimiento) < 0
              return (
                <label
                  key={v.id}
                  className="flex items-center justify-between gap-2 px-3 py-2 text-xs cursor-pointer hover:bg-[var(--color-surface-raised)]"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleVigSelection(v.id)}
                      className="rounded"
                    />
                    <span className="font-medium truncate" style={{ color: 'var(--color-text)' }}>
                      {v.apellido}, {v.nombre}
                    </span>
                  </div>
                  {vencido && (
                    <span className="text-[10px] font-semibold text-red-500 shrink-0">Carnet vencido</span>
                  )}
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
              label="Objetivo / Lugar (opcional)"
              placeholder={editingFranja?.puesto ?? 'Sitio / puesto'}
              value={cellLugar}
              onChange={(e) => setCellLugar(e.target.value)}
            />
          </div>
          <Input
            label="Observaciones (opcional)"
            value={cellObs}
            onChange={(e) => setCellObs(e.target.value)}
            placeholder="Reemplazo, guardia de fiestas, etc."
          />
        </div>

        <ModalFooter>
          <Button
            variant="danger"
            onClick={() => handleSaveCell(true)}
            loading={savingCell}
          >
            Vaciar celda
          </Button>
          <Button variant="secondary" onClick={() => setEditingCell(null)}>Cancelar</Button>
          <Button onClick={() => handleSaveCell(false)} loading={savingCell}>Guardar</Button>
        </ModalFooter>
      </Modal>

      {/* Modal configuración de filas / franjas horarias */}
      <Modal
        open={configOpen}
        onClose={() => setConfigOpen(false)}
        title="Franjas horarias y puestos de la grilla"
      >
        <div className="space-y-3">
          <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
            Podés definir varias filas con el mismo horario (por ejemplo, una fila 22:00 a 06:00 para dupla y otra para guardia individual).
          </p>
          <div className="space-y-2">
            {franjasDraft.map((f, idx) => (
              <div key={f.fila} className="flex items-center gap-2">
                <input
                  type="time"
                  value={f.horaEntrada}
                  onChange={(e) =>
                    setFranjasDraft((prev) => prev.map((r, i) => (i === idx ? { ...r, horaEntrada: e.target.value } : r)))
                  }
                  className="px-2.5 py-2 rounded-xl text-xs border"
                  style={{ background: 'var(--color-surface-raised)', borderColor: 'var(--color-border)', color: 'var(--color-text)' }}
                />
                <span className="text-xs" style={{ color: 'var(--color-text-subtle)' }}>a</span>
                <input
                  type="time"
                  value={f.horaSalida}
                  onChange={(e) =>
                    setFranjasDraft((prev) => prev.map((r, i) => (i === idx ? { ...r, horaSalida: e.target.value } : r)))
                  }
                  className="px-2.5 py-2 rounded-xl text-xs border"
                  style={{ background: 'var(--color-surface-raised)', borderColor: 'var(--color-border)', color: 'var(--color-text)' }}
                />
                <Input
                  placeholder="Etiqueta / Puesto (opcional)"
                  value={f.puesto ?? ''}
                  onChange={(e) =>
                    setFranjasDraft((prev) => prev.map((r, i) => (i === idx ? { ...r, puesto: e.target.value } : r)))
                  }
                  className="flex-1"
                />
                {franjasDraft.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setFranjasDraft((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-2 hover:text-red-400"
                    style={{ color: 'var(--color-text-subtle)' }}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={addFranjaRow}
            className="inline-flex items-center gap-1 text-xs font-semibold"
            style={{ color: 'var(--color-primary)' }}
          >
            <Plus size={13} /> Agregar fila / puesto
          </button>
        </div>
        <ModalFooter>
          <Button variant="secondary" onClick={() => setConfigOpen(false)}>Cancelar</Button>
          <Button onClick={handleSaveFranjas} loading={savingConfig}>Guardar franjas</Button>
        </ModalFooter>
      </Modal>
    </div>
  )
}
