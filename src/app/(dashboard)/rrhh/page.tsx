'use client'

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { motion } from 'framer-motion'
import { useRouter } from 'next/navigation'
import {
  ClipboardList, ChevronRight, CheckCircle, AlertCircle, Clock, Search,
  AlertTriangle, X, Pencil, Calendar, Settings2, ChevronDown, ChevronUp,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { Avatar } from '@/components/ui/avatar'
import { useThemeStore } from '@/store/theme-store'
import { getRoleLabel } from '@/lib/role-labels'
import { argentinaDayKey, argentinaDateKeyToDayStart, argentinaTimeToInstant } from '@/lib/timezone'
import { timeAgo } from '@/lib/utils'
import { invalidateFichaje } from '@/lib/asistencia-query-keys'
import type { Asistencia } from '@/types'
import toast from 'react-hot-toast'

function mesActual() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

function formatHora(dt: string | null): string {
  if (!dt) return '—'
  return new Date(dt).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })
}

function horasTrabajadas(entrada: string | null, salida: string | null): string {
  if (!entrada || !salida) return '—'
  const ms = new Date(salida).getTime() - new Date(entrada).getTime()
  return `${Math.floor(ms / 3_600_000)}h ${Math.floor((ms % 3_600_000) / 60_000)}m`
}

// Weekdays (Mon–Fri) elapsed in `mes` (YYYY-MM) up to today (or the whole
// month if it already ended) — the denominator for "días sin fichar".
// Purely informational: never writes anything, just surfaces the gap that
// the presentismo % otherwise hides (a day with no record doesn't count
// against anyone today).
function weekdaysElapsed(mes: string): number {
  const [y, m] = mes.split('-').map(Number)
  const monthStart = new Date(y, m - 1, 1)
  const monthEnd   = new Date(y, m, 0)
  const today      = new Date()
  const end        = today < monthEnd ? today : monthEnd
  let count = 0
  for (const d = new Date(monthStart); d <= end; d.setDate(d.getDate() + 1)) {
    const day = d.getDay()
    if (day !== 0 && day !== 6) count++
  }
  return count
}

interface EmpleadoRow {
  userId:     string
  name:       string
  role:       string
  avatarUrl:  string | null
  presentes:  number
  ausentes:   number
  tardanzas:  number
  sinFichar:  number
  pct:        number
  records:    Asistencia[]
  lastSeenAt: string | null
}

// Estado de HOY de un empleado, para el vistazo rápido de RRHH — separado
// de los totales del mes (que ya muestra la fila), porque "¿quién fichó
// hoy?" es la pregunta del día a día ahora que todo el equipo ficha, no
// sólo Técnico.
function hoyStatus(records: Asistencia[]): { label: string; tone: 'good' | 'warn' | 'danger' | 'neutral' } {
  // argentinaDayKey, no toISOString (siempre UTC) — ver src/lib/timezone.ts.
  const hoyKey = argentinaDayKey()
  const r = records.find(r => r.fecha.slice(0, 10) === hoyKey)
  if (!r) return { label: 'Sin fichar hoy', tone: 'neutral' }
  if (r.ausente) return { label: 'Ausente hoy', tone: 'danger' }
  if (!r.horaEntrada) return { label: 'Sin fichar hoy', tone: 'neutral' }
  if (r.tardanza) return { label: `Tardanza · ${formatHora(r.horaEntrada)}`, tone: 'warn' }
  if (!r.horaSalida) return { label: `En jornada · ${formatHora(r.horaEntrada)}`, tone: 'good' }
  return { label: `Completo · ${formatHora(r.horaEntrada)}-${formatHora(r.horaSalida)}`, tone: 'good' }
}
const TONE_STYLES: Record<string, { bg: string; color: string }> = {
  good:    { bg: 'rgba(16,185,129,0.12)', color: '#059669' },
  warn:    { bg: 'rgba(245,158,11,0.12)', color: '#b45309' },
  danger:  { bg: 'rgba(239,68,68,0.12)',  color: '#dc2626' },
  neutral: { bg: 'rgba(148,163,184,0.12)', color: '#64748b' },
}

export default function RrhhPage() {
  const router = useRouter()
  const qc     = useQueryClient()
  const { vertical } = useThemeStore()
  const [mes,    setMes]    = useState(mesActual())
  const [search, setSearch] = useState('')

  // Edit modal
  const [editRecord,  setEditRecord]  = useState<Asistencia | null>(null)
  const [editForm,    setEditForm]    = useState({ ausente: false, tardanza: false, observaciones: '', horaEntrada: '', horaSalida: '', cruzaMedianoche: false })
  const [saving,      setSaving]      = useState(false)

  // Mark absent modal
  const [absenteModal, setAbsenteModal] = useState<{ userId: string; name: string } | null>(null)
  const [absenteDate,  setAbsenteDate]  = useState(argentinaDayKey())
  const [markingAbs,   setMarkingAbs]   = useState(false)

  // Configuración de horario laboral (hora de entrada + tolerancia) — antes
  // era fijo 09:15 para todo el mundo, ahora lo define cada organización.
  const [configOpen, setConfigOpen] = useState(false)
  const [configForm, setConfigForm] = useState({ attendanceStartTime: '09:00', attendanceToleranceMinutes: 15 })
  const [savingConfig, setSavingConfig] = useState(false)

  const { data: configData } = useQuery({
    queryKey: ['asistencia-config'],
    queryFn: async () => {
      const r = await fetch('/api/asistencia/config')
      if (!r.ok) return null
      return ((await r.json()).data ?? null) as { attendanceStartTime: string; attendanceToleranceMinutes: number } | null
    },
    staleTime: 5 * 60 * 1000,
  })

  const openConfig = () => {
    if (configData) setConfigForm(configData)
    setConfigOpen(v => !v)
  }

  const handleSaveConfig = async () => {
    setSavingConfig(true)
    try {
      const res = await fetch('/api/asistencia/config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(configForm),
      })
      const json = await res.json()
      if (!res.ok) { toast.error(json.error ?? 'Error'); return }
      toast.success('Horario laboral actualizado')
      qc.invalidateQueries({ queryKey: ['asistencia-config'] })
      setConfigOpen(false)
    } catch { toast.error('Error de conexión') }
    finally { setSavingConfig(false) }
  }

  const { data, isLoading, isError } = useQuery({
    queryKey: ['asistencia-rrhh', mes],
    queryFn:  async () => {
      const r = await fetch(`/api/asistencia?mes=${mes}`)
      if (!r.ok) throw new Error('Error al cargar asistencia')
      return ((await r.json()).data ?? []) as Asistencia[]
    },
    staleTime: 30_000,
  })

  // Full roster — without this, someone with zero records this month (a
  // no-show nobody flagged) never even appears as a row, not just as a
  // better-than-real percentage.
  const { data: usersData } = useQuery({
    queryKey: ['usuarios-internos'],
    queryFn: async () => {
      const res = await fetch('/api/usuarios')
      if (!res.ok) return { data: [] }
      return res.json()
    },
    staleTime: 5 * 60 * 1000,
  })
  const PORTAL_ROLES = new Set(['GREMIO', 'CLIENTE', 'SUPPORT_EXTERNAL'])
  const roster: Array<{ id: string; name: string; role: string; avatarUrl: string | null; status: string }> =
    (usersData?.data ?? []).filter((u: { status: string; role: string }) => u.status === 'ACTIVE' && !PORTAL_ROLES.has(u.role))

  // "Última vez" visible en el roster sin tener que entrar a cada ficha —
  // pedido explícito de Juan. Un timestamp por persona (su acceso más
  // reciente, sea login o logout); el historial completo sigue viviendo en
  // la ficha individual (rrhh/[userId]).
  const { data: lastSeenData } = useQuery({
    queryKey: ['login-events-latest'],
    queryFn:  async () => {
      const r = await fetch('/api/login-events/latest')
      if (!r.ok) return []
      return ((await r.json()).data ?? []) as Array<{ userId: string; lastSeenAt: string | null }>
    },
    staleTime: 30_000,
  })
  const lastSeenByUser: Record<string, string | null> = {}
  for (const ls of lastSeenData ?? []) lastSeenByUser[ls.userId] = ls.lastSeenAt

  const records = data ?? []
  const totalWeekdays = weekdaysElapsed(mes)

  // Seed one row per active user (so zero-record employees still show up),
  // then fold in whatever attendance records actually exist.
  const byUser: Record<string, EmpleadoRow> = {}
  for (const u of roster) {
    byUser[u.id] = { userId: u.id, name: u.name, role: u.role, avatarUrl: u.avatarUrl, presentes: 0, ausentes: 0, tardanzas: 0, sinFichar: 0, pct: 0, records: [], lastSeenAt: lastSeenByUser[u.id] ?? null }
  }
  for (const r of records) {
    const uid  = r.userId
    const user = r.user
    if (!user) continue
    if (!byUser[uid]) byUser[uid] = { userId: uid, name: user.name, role: user.role, avatarUrl: user.avatarUrl, presentes: 0, ausentes: 0, tardanzas: 0, sinFichar: 0, pct: 0, records: [], lastSeenAt: lastSeenByUser[uid] ?? null }
    byUser[uid].records.push(r)
    if (r.ausente)          byUser[uid].ausentes++
    else if (r.horaEntrada) byUser[uid].presentes++
    if (r.tardanza)         byUser[uid].tardanzas++
  }

  // % sobre días hábiles transcurridos, no sólo sobre días con registro —
  // antes un día sin fichar y sin marcar ausente no restaba nada del %
  // (podía incluso mostrar más presentismo del real). Mismo denominador que
  // ya usa "Sin fichar" (weekdaysElapsed), sólo que ahora también entra en
  // el cálculo del %, no sólo se exhibe aparte. Ver Fase 12 del plan.
  const empleados: EmpleadoRow[] = Object.values(byUser).map(e => ({
    ...e,
    sinFichar: Math.max(0, totalWeekdays - (e.presentes + e.ausentes)),
    pct: totalWeekdays > 0 ? Math.round((e.presentes / totalWeekdays) * 100) : 0,
  })).sort((a, b) => a.name.localeCompare(b.name))

  const filtered = empleados.filter(e => !search || e.name.toLowerCase().includes(search.toLowerCase()))

  const openEdit = (r: Asistencia) => {
    setEditRecord(r)
    // Default del checkbox "cruza medianoche": si el registro YA tiene
    // entrada y salida guardadas en días calendario distintos, arranca
    // marcado — así reabrir un registro que ya cruzaba medianoche no lo
    // "corrige" solo a un mismo día por accidente.
    // Bug real encontrado en auditoría: comparar con .toISOString().slice(0,10)
    // compara el día calendario en UTC, no en Argentina (UTC-3) — un turno
    // de tarde-noche normal (14:00 a 22:00 Argentina) cruza medianoche EN
    // UTC (22:00 Arg = 01:00 UTC del día siguiente) y este checkbox
    // arrancaba marcado por error; al revés, un turno que sí cruza
    // medianoche argentina real (23:30 a 00:30) puede caer el MISMO día en
    // UTC y arrancar desmarcado — exactamente lo opuesto de lo que dice el
    // comentario de arriba. argentinaDayKey compara el día correcto.
    const cruzaMedianoche = !!(r.horaEntrada && r.horaSalida &&
      argentinaDayKey(new Date(r.horaEntrada)) !== argentinaDayKey(new Date(r.horaSalida)))
    setEditForm({
      ausente:       r.ausente,
      tardanza:      r.tardanza,
      observaciones: r.observaciones ?? '',
      horaEntrada:   r.horaEntrada ? new Date(r.horaEntrada).toTimeString().slice(0, 5) : '',
      horaSalida:    r.horaSalida  ? new Date(r.horaSalida).toTimeString().slice(0, 5)  : '',
      cruzaMedianoche,
    })
  }

  const handleSaveEdit = async () => {
    if (!editRecord) return
    setSaving(true)
    try {
      const fecha = editRecord.fecha.slice(0, 10)
      // Bug real de timezone (2026-08-21): `new Date(y, mo-1, d, h, m, 0)`
      // usaba el constructor LOCAL del navegador — corría el horario en el
      // server (Vercel = UTC) y de paso forzaba el MISMO día calendario
      // para entrada y salida, haciendo imposible cargar a mano un turno
      // que cruza medianoche (16 a 00, 00 a 08 — turnos reales de Abba).
      // Ahora se arma con los helpers de timezone.ts, y la salida puede
      // caer al día SIGUIENTE si se marca el checkbox correspondiente.
      const toIso = (timeStr: string, diasExtra = 0) => {
        if (!timeStr) return null
        const [y, mo, d] = fecha.split('-').map(Number)
        const dayStart = diasExtra > 0
          ? argentinaDateKeyToDayStart(`${y}-${String(mo).padStart(2, '0')}-${String(d + diasExtra).padStart(2, '0')}`)
          : argentinaDateKeyToDayStart(fecha)
        const [h, m] = timeStr.split(':').map(Number)
        return argentinaTimeToInstant(dayStart, h, m).toISOString()
      }

      const res  = await fetch(`/api/asistencia/${editRecord.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ausente:       editForm.ausente,
          tardanza:      editForm.tardanza,
          observaciones: editForm.observaciones || null,
          horaEntrada:   toIso(editForm.horaEntrada),
          horaSalida:    toIso(editForm.horaSalida, editForm.cruzaMedianoche ? 1 : 0),
        }),
      })
      const json = await res.json()
      if (!res.ok) { toast.error(json.error ?? 'Error'); return }
      toast.success('Registro actualizado')
      // Bug real encontrado en auditoría: sólo invalidaba la tabla propia
      // de esta pantalla — si el registro editado era el de HOY de esa
      // persona, su propio widget del header quedaba desactualizado.
      invalidateFichaje(qc)
      setEditRecord(null)
    } catch { toast.error('Error de conexión') }
    finally { setSaving(false) }
  }

  const handleMarkAbsent = async () => {
    if (!absenteModal) return
    setMarkingAbs(true)
    try {
      const r = await fetch('/api/asistencia', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: absenteModal.userId, fecha: absenteDate, ausente: true }),
      })
      if (!r.ok) { const j = await r.json(); toast.error(j.error ?? 'Error'); return }
      toast.success(`${absenteModal.name} marcado como ausente`)
      invalidateFichaje(qc)
      setAbsenteModal(null)
    } catch { toast.error('Error de conexión') }
    finally { setMarkingAbs(false) }
  }

  // Mes display
  const [mesYear, mesMes] = mes.split('-')
  const mesLabel = new Date(Number(mesYear), Number(mesMes) - 1, 1).toLocaleDateString('es-AR', { month: 'long', year: 'numeric' })

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl gradient-bg flex items-center justify-center">
            <ClipboardList size={18} className="text-white" />
          </div>
          <div>
            <h1 className="text-2xl font-bold" style={{ color: 'var(--color-text)' }}>RRHH</h1>
            <p className="text-sm capitalize" style={{ color: 'var(--color-text-muted)' }}>Asistencia y presentismo — {mesLabel}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <input type="month" value={mes} onChange={e => setMes(e.target.value)}
            className="px-3 py-2 rounded-xl text-sm border outline-none focus:ring-2 focus:ring-[var(--color-primary)]/30"
            style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
          <button onClick={() => router.push('/rrhh/turnos')}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm border transition-colors"
            style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text-muted)' }}>
            <Clock size={14} /> Turnos y bloques
          </button>
          <button onClick={openConfig}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm border transition-colors"
            style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text-muted)' }}>
            <Settings2 size={14} /> Horario laboral
            {configOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
        </div>
      </div>

      {/* Configuración de horario laboral / tolerancia de tardanza */}
      {configOpen && (
        <div className="rounded-2xl p-4" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
          <p className="text-sm font-semibold mb-1" style={{ color: 'var(--color-text)' }}>Horario laboral</p>
          <p className="text-xs mb-3" style={{ color: 'var(--color-text-muted)' }}>
            Define a qué hora arranca la jornada y cuántos minutos de margen hay antes de marcar tardanza al fichar entrada.
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-xs font-medium mb-1" style={{ color: 'var(--color-text-muted)' }}>Hora de entrada</label>
              <input type="time" value={configForm.attendanceStartTime}
                onChange={e => setConfigForm(f => ({ ...f, attendanceStartTime: e.target.value }))}
                className="px-3 py-2 rounded-xl text-sm border outline-none focus:ring-2 focus:ring-[var(--color-primary)]/30"
                style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1" style={{ color: 'var(--color-text-muted)' }}>Tolerancia (minutos)</label>
              <input type="number" min={0} max={120} value={configForm.attendanceToleranceMinutes}
                onChange={e => setConfigForm(f => ({ ...f, attendanceToleranceMinutes: Number(e.target.value) }))}
                className="w-28 px-3 py-2 rounded-xl text-sm border outline-none focus:ring-2 focus:ring-[var(--color-primary)]/30"
                style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
            </div>
            <Button onClick={handleSaveConfig} loading={savingConfig}>Guardar</Button>
          </div>
          <p className="text-xs mt-3" style={{ color: 'var(--color-text-subtle)' }}>
            Con los valores de arriba, cualquier entrada después de las{' '}
            <b style={{ color: 'var(--color-text-muted)' }}>
              {(() => {
                const [h, m] = configForm.attendanceStartTime.split(':').map(Number)
                const total = (h || 0) * 60 + (m || 0) + (configForm.attendanceToleranceMinutes || 0)
                return `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
              })()}
            </b>{' '}se marca como tardanza.
          </p>
        </div>
      )}

      {/* Search */}
      <div className="relative max-w-xs">
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--color-text-subtle)' }} />
        <input type="text" placeholder="Buscar empleado..."
          value={search} onChange={e => setSearch(e.target.value)}
          className="w-full pl-9 pr-3 py-2 text-sm rounded-xl border outline-none focus:ring-2 focus:ring-[var(--color-primary)]/30"
          style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
      </div>

      {/* Table */}
      {isLoading ? (
        <div className="space-y-3">
          {[...Array(4)].map((_, i) => <div key={i} className="h-16 rounded-2xl animate-pulse" style={{ background: 'var(--color-surface)' }} />)}
        </div>
      ) : isError ? (
        <div className="flex flex-col items-center justify-center py-16 gap-2 rounded-2xl"
          style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
          <AlertCircle size={28} className="text-red-400" />
          <p className="text-sm font-medium" style={{ color: 'var(--color-text-muted)' }}>Error al cargar los registros de asistencia</p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="text-center py-16 rounded-2xl" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
          <ClipboardList size={36} className="mx-auto mb-3" style={{ color: 'var(--color-text-subtle)' }} />
          <p className="text-sm font-medium" style={{ color: 'var(--color-text-muted)' }}>
            {search ? `Sin resultados para "${search}"` : 'Sin registros de asistencia este mes'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map(e => (
            <motion.div key={e.userId} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}
              className="rounded-2xl overflow-hidden"
              style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
              {/* Employee header row */}
              <div className="flex items-center gap-4 px-4 py-3 cursor-pointer hover:bg-[var(--color-surface-raised)] transition-colors"
                onClick={() => router.push(`/rrhh/${e.userId}?mes=${mes}`)}>
                <Avatar name={e.name} src={e.avatarUrl} size="sm" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="font-semibold text-sm" style={{ color: 'var(--color-text)' }}>{e.name}</p>
                    {(() => {
                      const s = hoyStatus(e.records)
                      const t = TONE_STYLES[s.tone]
                      return (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap" style={{ background: t.bg, color: t.color }}>
                          {s.label}
                        </span>
                      )
                    })()}
                  </div>
                  <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                    {getRoleLabel(e.role, vertical)}
                    {' · '}
                    {e.lastSeenAt
                      ? <span title="Último acceso real al sistema (login/logout), no el fichaje">Última vez {timeAgo(e.lastSeenAt)}</span>
                      : <span style={{ color: 'var(--color-text-subtle)' }}>Sin accesos registrados todavía</span>}
                  </p>
                </div>
                <div className="flex items-center gap-6 shrink-0">
                  <div className="text-center hidden sm:block">
                    <p className="text-lg font-bold" style={{ color: '#10b981' }}>{e.presentes}</p>
                    <p className="text-[10px]" style={{ color: 'var(--color-text-subtle)' }}>Presentes</p>
                  </div>
                  <div className="text-center hidden sm:block">
                    <p className="text-lg font-bold" style={{ color: '#ef4444' }}>{e.ausentes}</p>
                    <p className="text-[10px]" style={{ color: 'var(--color-text-subtle)' }}>Ausentes</p>
                  </div>
                  <div className="text-center hidden md:block">
                    <p className="text-lg font-bold" style={{ color: '#f59e0b' }}>{e.tardanzas}</p>
                    <p className="text-[10px]" style={{ color: 'var(--color-text-subtle)' }}>Tardanzas</p>
                  </div>
                  <div className="text-center hidden lg:block" title="Días hábiles de este mes sin ningún registro (ni presente ni ausente marcado) — no afecta el % de presentismo">
                    <p className="text-lg font-bold" style={{ color: e.sinFichar > 0 ? 'var(--color-text-muted)' : '#10b981' }}>{e.sinFichar}</p>
                    <p className="text-[10px]" style={{ color: 'var(--color-text-subtle)' }}>Sin fichar</p>
                  </div>
                  {/* Presentismo bar */}
                  <div className="text-center min-w-[60px]">
                    <p className="text-lg font-bold" style={{ color: 'var(--color-primary)' }}>{e.pct}%</p>
                    <p className="text-[10px]" style={{ color: 'var(--color-text-subtle)' }}>Presentismo</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button onClick={ev => { ev.stopPropagation(); setAbsenteModal({ userId: e.userId, name: e.name }) }}
                      className="p-1.5 rounded-lg hover:bg-red-500/10 hover:text-red-400 transition-colors"
                      style={{ color: 'var(--color-text-muted)' }} title="Marcar ausencia">
                      <AlertTriangle size={14} />
                    </button>
                    <ChevronRight size={16} style={{ color: 'var(--color-text-subtle)' }} />
                  </div>
                </div>
              </div>

              {/* Last 5 records mini table */}
              {e.records.slice(0, 3).map(r => (
                <div key={r.id} className="flex items-center gap-3 px-4 py-2 border-t text-xs"
                  style={{ borderColor: 'var(--color-border)', background: 'var(--color-surface-raised)' }}>
                  <span className="w-20 shrink-0" style={{ color: 'var(--color-text-muted)' }}>
                    {new Date(r.fecha).toLocaleDateString('es-AR', { day: 'numeric', month: 'short' })}
                  </span>
                  {r.ausente ? (
                    <span className="flex items-center gap-1" style={{ color: '#ef4444' }}><AlertCircle size={11} /> Ausente</span>
                  ) : r.horaEntrada ? (
                    <span className="flex items-center gap-1" style={{ color: '#10b981' }}>
                      <CheckCircle size={11} /> {formatHora(r.horaEntrada)} → {formatHora(r.horaSalida)}
                      {r.tardanza && <span className="ml-2" style={{ color: '#f59e0b' }}>Tardanza</span>}
                      <span className="ml-2" style={{ color: 'var(--color-text-subtle)' }}>{horasTrabajadas(r.horaEntrada, r.horaSalida)}</span>
                    </span>
                  ) : <span style={{ color: 'var(--color-text-subtle)' }}>Sin entrada</span>}
                  <button onClick={() => openEdit(r)} className="ml-auto p-1 rounded hover:bg-[var(--color-surface)] transition-colors"
                    style={{ color: 'var(--color-text-subtle)' }}>
                    <Pencil size={11} />
                  </button>
                </div>
              ))}
            </motion.div>
          ))}
        </div>
      )}

      {/* Edit record modal */}
      <Modal open={!!editRecord} onClose={() => setEditRecord(null)} title="Editar registro" size="sm">
        {editRecord && (
          <div className="space-y-4">
            <p className="text-sm" style={{ color: 'var(--color-text-muted)' }}>
              {editRecord.user?.name} — {new Date(editRecord.fecha).toLocaleDateString('es-AR', { day: 'numeric', month: 'long' })}
            </p>
            <div className="grid grid-cols-2 gap-3">
              <Input label="Hora entrada" type="time" value={editForm.horaEntrada}
                onChange={e => setEditForm(f => ({ ...f, horaEntrada: e.target.value }))} />
              <Input label="Hora salida" type="time" value={editForm.horaSalida}
                onChange={e => setEditForm(f => ({ ...f, horaSalida: e.target.value }))} />
            </div>
            <label className="flex items-center gap-2 text-sm cursor-pointer" style={{ color: 'var(--color-text)' }}>
              <input type="checkbox" checked={editForm.cruzaMedianoche}
                onChange={e => setEditForm(f => ({ ...f, cruzaMedianoche: e.target.checked }))} />
              Cruza medianoche (salida al día siguiente)
            </label>
            <div className="flex gap-4">
              {[{ key: 'ausente', label: 'Ausente' }, { key: 'tardanza', label: 'Tardanza' }].map(({ key, label }) => (
                <label key={key} className="flex items-center gap-2 text-sm cursor-pointer" style={{ color: 'var(--color-text)' }}>
                  <input type="checkbox" checked={(editForm as any)[key]}
                    onChange={e => setEditForm(f => ({ ...f, [key]: e.target.checked }))} />
                  {label}
                </label>
              ))}
            </div>
            <div>
              <label className="block text-xs font-medium mb-1" style={{ color: 'var(--color-text-muted)' }}>Observaciones</label>
              <textarea rows={2} value={editForm.observaciones}
                onChange={e => setEditForm(f => ({ ...f, observaciones: e.target.value }))}
                placeholder="Notas adicionales..."
                className="w-full rounded-xl border px-3 py-2.5 text-sm resize-none outline-none focus:ring-2 focus:ring-[var(--color-primary)]/30 transition-all"
                style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
            </div>
            <ModalFooter>
              <Button variant="ghost" onClick={() => setEditRecord(null)}>Cancelar</Button>
              <Button onClick={handleSaveEdit} loading={saving}>Guardar</Button>
            </ModalFooter>
          </div>
        )}
      </Modal>

      {/* Mark absent modal */}
      <Modal open={!!absenteModal} onClose={() => setAbsenteModal(null)} title="Marcar ausencia" size="sm">
        {absenteModal && (
          <div className="space-y-4">
            <p className="text-sm" style={{ color: 'var(--color-text-muted)' }}>
              Marcá una ausencia para <strong>{absenteModal.name}</strong>:
            </p>
            <div>
              <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--color-text-muted)' }}>
                <Calendar size={11} className="inline mr-1" />Fecha
              </label>
              <input type="date" value={absenteDate} onChange={e => setAbsenteDate(e.target.value)}
                className="w-full rounded-xl border px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[var(--color-primary)]/30 transition-all"
                style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }} />
            </div>
            <ModalFooter>
              <Button variant="ghost" onClick={() => setAbsenteModal(null)}>Cancelar</Button>
              <Button variant="danger" leftIcon={<X size={14} />} onClick={handleMarkAbsent} loading={markingAbs}>
                Confirmar ausencia
              </Button>
            </ModalFooter>
          </div>
        )}
      </Modal>
    </div>
  )
}
