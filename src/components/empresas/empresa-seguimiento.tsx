'use client'

// Seguimiento de la empresa: oportunidades (historial completo), tickets y
// tareas. Viene de la vieja ficha de Cliente (/clientes/[id], vista 360°) —
// desde dic. 2026 Clientes vive dentro de Empresas (pedido de Abba) y hay una
// sola ficha. Mismos endpoints y mismo comportamiento que tenía allá.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { TrendingUp, LifeBuoy, CheckSquare, Square, Clock, Plus, Trash2, Target, History } from 'lucide-react'
import toast from 'react-hot-toast'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Modal } from '@/components/ui/modal'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { ClienteActividadReciente } from '@/components/directorio/cliente-actividad-reciente'
import { formatCurrency, formatDate, timeAgo } from '@/lib/utils'
import { useAuthStore } from '@/store/auth-store'
import type { Deal, DealStage, Ticket, Task, TaskPriority } from '@/types'

type Tab = 'actividad' | 'deals' | 'tickets' | 'tareas'

const STAGE_LABELS: Record<DealStage, string> = {
  LEAD: 'Lead', CONTACTADO: 'Contactado', PROPUESTA: 'Propuesta',
  NEGOCIACION: 'Negociación', GANADO: 'Ganado', PERDIDO: 'Perdido',
}

const PRIORITY_OPTIONS = [
  { value: 'BAJA',    label: 'Baja' },
  { value: 'MEDIA',   label: 'Media' },
  { value: 'ALTA',    label: 'Alta' },
  { value: 'URGENTE', label: 'Urgente' },
]

const EMPTY_TASK = { title: '', priority: 'MEDIA' as TaskPriority, dueDate: '', assignedToId: '' }

export function EmpresaSeguimiento({ empresaId }: { empresaId: string }) {
  const router = useRouter()
  const qc = useQueryClient()
  const { user } = useAuthStore()
  const [tab, setTab] = useState<Tab>('actividad')
  const [showTaskForm, setShowTaskForm] = useState(false)
  const [taskForm, setTaskForm] = useState(EMPTY_TASK)
  const [savingTask, setSavingTask] = useState(false)

  const { data: deals = [] } = useQuery<Deal[]>({
    queryKey: ['empresa-deals', empresaId],
    queryFn: async () => {
      const res = await fetch(`/api/deals?empresaId=${empresaId}`)
      if (!res.ok) return []
      return res.json().then((j: any) => j.data ?? [])
    },
  })
  const { data: tickets = [] } = useQuery<Ticket[]>({
    queryKey: ['empresa-tickets', empresaId],
    queryFn: async () => {
      const res = await fetch(`/api/tickets?empresaId=${empresaId}&limit=50`)
      if (!res.ok) return []
      return res.json().then((j: any) => j.data ?? [])
    },
  })
  const { data: tareas = [] } = useQuery<Task[]>({
    queryKey: ['empresa-tareas', empresaId],
    queryFn: async () => {
      const res = await fetch(`/api/tareas?empresaId=${empresaId}&limit=50`)
      if (!res.ok) return []
      return res.json().then((j: any) => j.data ?? [])
    },
  })
  const { data: usersData } = useQuery({
    queryKey: ['usuarios-internos'],
    queryFn: async () => {
      const res = await fetch('/api/usuarios')
      if (!res.ok) return { data: [] }
      return res.json()
    },
    staleTime: 5 * 60 * 1000,
    enabled: showTaskForm,
  })
  const userOptions = [
    { value: '', label: 'Yo mismo' },
    ...((usersData?.data ?? []) as Array<{ id: string; name: string }>).map(u => ({ value: u.id, label: u.name })),
  ]

  const invalidarTareas = () => {
    qc.invalidateQueries({ queryKey: ['empresa-tareas', empresaId] })
    qc.invalidateQueries({ queryKey: ['empresa', empresaId] })
  }

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!taskForm.title.trim()) { toast.error('El título es requerido'); return }
    setSavingTask(true)
    try {
      const res = await fetch('/api/tareas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: taskForm.title.trim(),
          priority: taskForm.priority,
          dueDate: taskForm.dueDate || null,
          assignedToId: taskForm.assignedToId || user?.id,
          empresaId,
        }),
      })
      const json = await res.json()
      if (!res.ok) { toast.error(json.error ?? 'Error al crear'); return }
      toast.success('Tarea creada')
      setTaskForm(EMPTY_TASK)
      setShowTaskForm(false)
      invalidarTareas()
    } catch { toast.error('Error') } finally { setSavingTask(false) }
  }

  const handleToggleTask = async (task: Task) => {
    const res = await fetch(`/api/tareas/${task.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: task.status === 'HECHA' ? 'PENDIENTE' : 'HECHA' }),
    })
    if (res.ok) invalidarTareas()
    else toast.error('Error al actualizar')
  }

  const handleDeleteTask = async (taskId: string) => {
    if (!confirm('¿Eliminar esta tarea?')) return
    const res = await fetch(`/api/tareas/${taskId}`, { method: 'DELETE' })
    if (res.ok) { invalidarTareas(); toast.success('Tarea eliminada') }
    else toast.error('Error al eliminar')
  }

  const activeDeals = deals.filter(d => d.stage !== 'GANADO' && d.stage !== 'PERDIDO')
  const openTickets = tickets.filter(t => t.status === 'ABIERTO' || t.status === 'EN_PROCESO' || t.status === 'ESPERANDO')
  const pendingTareas = tareas.filter(t => t.status !== 'HECHA')

  const TABS: { key: Tab; label: string; icon: React.ReactNode; count?: number }[] = [
    { key: 'actividad', label: 'Actividad reciente', icon: <History size={14} /> },
    { key: 'deals', label: 'Oportunidades', icon: <TrendingUp size={14} />, count: activeDeals.length },
    { key: 'tickets', label: 'Tickets', icon: <LifeBuoy size={14} />, count: openTickets.length },
    { key: 'tareas', label: 'Tareas', icon: <CheckSquare size={14} />, count: pendingTareas.length },
  ]

  return (
    <section aria-label="Seguimiento" className="space-y-3">
      <div role="tablist" aria-label="Seguimiento de la empresa" className="flex gap-1.5 flex-wrap">
        {TABS.map(t => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-medium transition-colors"
            style={tab === t.key
              ? { background: 'var(--color-primary)', color: '#fff' }
              : { background: 'var(--color-surface)', color: 'var(--color-text-muted)', border: '1px solid var(--color-border)' }}>
            {t.icon}{t.label}
            {t.count !== undefined && t.count > 0 && (
              <span className="text-xs font-bold px-1.5 rounded-full"
                style={{ background: tab === t.key ? 'rgba(255,255,255,0.25)' : 'var(--color-surface-raised)' }}>{t.count}</span>
            )}
          </button>
        ))}
      </div>

      {tab === 'actividad' && (
        <ClienteActividadReciente
          empresaId={empresaId}
          onVerActividad={() => document.getElementById('notas')?.scrollIntoView({ behavior: 'smooth' })}
          onVerCotizaciones={() => document.getElementById('cotizaciones')?.scrollIntoView({ behavior: 'smooth' })}
        />
      )}

      {tab === 'deals' && (
        <div className="rounded-2xl overflow-x-auto" style={{ border: '1px solid var(--color-border)' }}>
          <table className="w-full text-sm">
            <thead><tr style={{ background: 'var(--color-surface-raised)', borderBottom: '1px solid var(--color-border)' }}>
              {['Oportunidad', 'Etapa', 'Monto', 'Prob.', 'Responsable'].map(h => <th key={h} scope="col" className="px-4 py-3 text-left text-xs font-semibold" style={{ color: 'var(--color-text-muted)' }}>{h}</th>)}
            </tr></thead>
            <tbody>
              {deals.length === 0 ? <tr><td colSpan={5} className="px-4 py-10 text-center text-sm" style={{ color: 'var(--color-text-muted)' }}>Sin oportunidades</td></tr>
                : deals.map(d => (
                  <tr key={d.id} className="cursor-pointer hover:bg-[var(--color-surface-raised)]" style={{ borderBottom: '1px solid var(--color-border)' }}
                    onClick={() => router.push(`/pipeline?dealId=${d.id}`)}>
                    <td className="px-4 py-3 font-medium" style={{ color: 'var(--color-text)' }}>{d.title}</td>
                    <td className="px-4 py-3"><Badge variant={d.stage === 'GANADO' ? 'success' : d.stage === 'PERDIDO' ? 'danger' : 'info'} size="sm">{STAGE_LABELS[d.stage]}</Badge></td>
                    <td className="px-4 py-3 font-bold" style={{ color: 'var(--color-primary)' }}>{formatCurrency(d.amount, d.currency)}</td>
                    <td className="px-4 py-3 text-xs" style={{ color: 'var(--color-text-muted)' }}><span className="flex items-center gap-1"><Target size={10} />{d.probability}%</span></td>
                    <td className="px-4 py-3 text-xs" style={{ color: 'var(--color-text-muted)' }}>{d.owner?.name ?? '—'}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'tickets' && (
        <div className="rounded-2xl overflow-x-auto" style={{ border: '1px solid var(--color-border)' }}>
          <table className="w-full text-sm">
            <thead><tr style={{ background: 'var(--color-surface-raised)', borderBottom: '1px solid var(--color-border)' }}>
              {['#', 'Título', 'Estado', 'Asignado', 'Creado'].map(h => <th key={h} scope="col" className="px-4 py-3 text-left text-xs font-semibold" style={{ color: 'var(--color-text-muted)' }}>{h}</th>)}
            </tr></thead>
            <tbody>
              {tickets.length === 0 ? <tr><td colSpan={5} className="px-4 py-10 text-center text-sm" style={{ color: 'var(--color-text-muted)' }}>Sin tickets</td></tr>
                : tickets.map(t => (
                  <tr key={t.id} className="cursor-pointer hover:bg-[var(--color-surface-raised)] transition-colors" style={{ borderBottom: '1px solid var(--color-border)' }} onClick={() => router.push(`/tickets/${t.id}`)}>
                    <td className="px-4 py-3 font-mono text-xs" style={{ color: 'var(--color-text-muted)' }}>#{String(t.number).padStart(4, '0')}</td>
                    <td className="px-4 py-3 font-medium" style={{ color: 'var(--color-text)' }}>{t.title}</td>
                    <td className="px-4 py-3"><Badge variant={t.status === 'ABIERTO' || t.status === 'EN_PROCESO' ? 'danger' : t.status === 'RESUELTO' ? 'success' : 'neutral'} size="sm" dot>{t.status.replace('_', ' ')}</Badge></td>
                    <td className="px-4 py-3 text-xs" style={{ color: 'var(--color-text-muted)' }}>{t.assignedTo?.name ?? '—'}</td>
                    <td className="px-4 py-3 text-xs" style={{ color: 'var(--color-text-muted)' }}>{timeAgo(t.createdAt)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'tareas' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium" style={{ color: 'var(--color-text-muted)' }}>
              {tareas.length} tarea{tareas.length !== 1 ? 's' : ''}
            </p>
            <Button size="sm" leftIcon={<Plus size={14} />} onClick={() => setShowTaskForm(true)}>Nueva tarea</Button>
          </div>
          {tareas.length === 0 ? (
            <div className="rounded-2xl py-12 text-center" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
              <CheckSquare size={32} className="mx-auto mb-2" style={{ color: 'var(--color-text-subtle)' }} />
              <p className="text-sm" style={{ color: 'var(--color-text-muted)' }}>Sin tareas para esta empresa</p>
            </div>
          ) : (
            <div className="space-y-2">
              {tareas.map(t => (
                <div key={t.id} className="rounded-xl px-4 py-3 flex items-start gap-3 group"
                  style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', opacity: t.status === 'HECHA' ? 0.6 : 1 }}>
                  <button type="button" onClick={() => handleToggleTask(t)} className="mt-0.5 shrink-0"
                    aria-label={t.status === 'HECHA' ? 'Marcar como pendiente' : 'Marcar como hecha'}
                    style={{ color: t.status === 'HECHA' ? '#10b981' : 'var(--color-text-subtle)' }}>
                    {t.status === 'HECHA' ? <CheckSquare size={17} /> : <Square size={17} />}
                  </button>
                  <div className="flex-1 min-w-0">
                    <button type="button" onClick={() => router.push(`/tareas/${t.id}`)}
                      className={`text-sm font-medium text-left hover:underline ${t.status === 'HECHA' ? 'line-through' : ''}`} style={{ color: 'var(--color-text)' }}>
                      {t.title}
                    </button>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-0.5">
                      {t.dueDate && <span className="text-xs flex items-center gap-1" style={{ color: 'var(--color-text-subtle)' }}><Clock size={10} />{formatDate(t.dueDate)}</span>}
                      {t.assignedTo && <span className="text-xs" style={{ color: 'var(--color-text-subtle)' }}>{t.assignedTo.name}</span>}
                    </div>
                  </div>
                  <Badge variant={t.priority === 'URGENTE' ? 'danger' : t.priority === 'ALTA' ? 'warning' : 'neutral'} size="sm">{t.priority}</Badge>
                  <button type="button" onClick={() => handleDeleteTask(t.id)} aria-label="Eliminar tarea"
                    className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded shrink-0 mt-0.5 hover:text-red-500"
                    style={{ color: 'var(--color-text-subtle)' }}>
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
          <Modal open={showTaskForm} onClose={() => { setShowTaskForm(false); setTaskForm(EMPTY_TASK) }} title="Nueva tarea" size="sm">
            <form onSubmit={handleCreateTask} className="space-y-3">
              <Input label="Título *" placeholder="Llamar al cliente, coordinar visita..." value={taskForm.title}
                onChange={e => setTaskForm(f => ({ ...f, title: e.target.value }))} />
              <div className="grid grid-cols-2 gap-3">
                <Select label="Prioridad" options={PRIORITY_OPTIONS} value={taskForm.priority}
                  onChange={e => setTaskForm(f => ({ ...f, priority: e.target.value as TaskPriority }))} />
                <Input label="Fecha límite" type="date" value={taskForm.dueDate}
                  onChange={e => setTaskForm(f => ({ ...f, dueDate: e.target.value }))} />
              </div>
              <Select label="Asignar a" options={userOptions} value={taskForm.assignedToId}
                onChange={e => setTaskForm(f => ({ ...f, assignedToId: e.target.value }))} />
              <div className="flex justify-end gap-2 pt-1">
                <Button variant="ghost" type="button" onClick={() => { setShowTaskForm(false); setTaskForm(EMPTY_TASK) }}>Cancelar</Button>
                <Button type="submit" loading={savingTask}>Crear tarea</Button>
              </div>
            </form>
          </Modal>
        </div>
      )}
    </section>
  )
}
