'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { motion } from 'framer-motion'
import { Plus, UserCog, Shield, UserX, KeyRound, Trash2, Eye } from 'lucide-react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Avatar } from '@/components/ui/avatar'
import { Skeleton } from '@/components/ui/skeleton'
import { useAuthStore } from '@/store/auth-store'
import { useThemeStore } from '@/store/theme-store'
import { formatDate } from '@/lib/utils'
import { getRoleLabel } from '@/lib/role-labels'
import { AREAS } from '@/lib/areas'
import type { User } from '@/types'
import toast from 'react-hot-toast'

const createSchema = z.object({
  name: z.string().min(2),
  email: z.string().email('Email inválido'),
  role: z.enum(['ADMIN', 'ADMINISTRATIVO', 'SELLER', 'TECHNICIAN', 'HR', 'GREMIO', 'SUPPORT_EXTERNAL']),
  password: z.string().min(8, 'Mínimo 8 caracteres'),
})
type CreateData = z.infer<typeof createSchema>

// Labels por rubro (src/lib/role-labels.ts) — "Vendedor / Comercial" queda
// como default genérico porque combina el nombre de rol con una aclaración
// que no depende del rubro; el resto sale de getRoleLabel(). GREMIO
// (Módulo 3, portal B2B) y SUPPORT_EXTERNAL (portal de soporte técnico
// externo) se ofrecen en cualquier rubro por ahora — mismo criterio de
// simplicidad que HR/TECHNICIAN, que tampoco se gatean por vertical.
function getRoleOptions(vertical: string | null) {
  return [
    { value: 'SELLER',     label: vertical === 'marketing' ? getRoleLabel('SELLER', vertical) : 'Vendedor / Comercial' },
    { value: 'TECHNICIAN', label: getRoleLabel('TECHNICIAN', vertical) },
    { value: 'HR',         label: getRoleLabel('HR', vertical) },
    { value: 'ADMINISTRATIVO', label: getRoleLabel('ADMINISTRATIVO', vertical) },
    { value: 'ADMIN',      label: getRoleLabel('ADMIN', vertical) },
    { value: 'GREMIO',     label: getRoleLabel('GREMIO', vertical) },
    { value: 'SUPPORT_EXTERNAL', label: getRoleLabel('SUPPORT_EXTERNAL', vertical) },
  ]
}
function getRoleOptionsSuper(vertical: string | null) {
  return [...getRoleOptions(vertical), { value: 'SUPER_ADMIN', label: getRoleLabel('SUPER_ADMIN', vertical) }]
}

export default function UsuariosPage() {
  const { user: me } = useAuthStore()
  const { vertical } = useThemeStore()
  const ROLE_OPTIONS = getRoleOptions(vertical)
  const ROLE_OPTIONS_SUPER = getRoleOptionsSuper(vertical)
  const qc = useQueryClient()
  const [createOpen, setCreateOpen] = useState(false)
  const [actionUser, setActionUser] = useState<User | null>(null)
  const [action, setAction] = useState<'suspend' | 'delete' | 'password' | 'role' | null>(null)
  const [newPassword, setNewPassword] = useState('')
  const [newRole, setNewRole] = useState('')

  const isSuperAdmin = me?.role === 'SUPER_ADMIN'

  // Misma jerarquía que canAccess() en el backend — evita mostrar botones
  // (cambiar contraseña, suspender, eliminar) que la API va a rechazar
  // igual porque el target tiene un rango mayor al del usuario actual.
  // GREMIO/SUPPORT_EXTERNAL: -1 — mismo criterio que src/lib/auth.ts/
  // modules.ts. Sin esto, ROLE_LEVEL[...] daba undefined → el `?? 99` de
  // canManage() hacía que NINGÚN rol pudiera gestionar (editar/suspender/
  // resetear password) una cuenta de portal desde este panel.
  // CLIENTE (acceso al portal de clientes) también -1: sin él, esas cuentas
  // aparecían en la lista sin ningún botón y no había forma de borrarlas
  // desde acá (pedido de Abba, 2026-11 — "eliminar usuarios").
  const ROLE_LEVEL: Record<string, number> = { SUPER_ADMIN: 4, ADMIN: 3, ADMINISTRATIVO: 2.5, SELLER: 2, HR: 1, TECHNICIAN: 0, GREMIO: -1, SUPPORT_EXTERNAL: -1, CLIENTE: -1 }
  const canManage = (targetRole: string) => (ROLE_LEVEL[me?.role ?? ''] ?? -1) >= (ROLE_LEVEL[targetRole] ?? 99)

  const { data, isLoading } = useQuery<User[]>({
    queryKey: ['users'],
    queryFn: async () => {
      const res = await fetch('/api/settings/users')
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? 'Error al cargar usuarios')
      return json.data
    },
  })

  const { register, handleSubmit, reset, formState: { errors, isSubmitting } } = useForm<CreateData>({
    resolver: zodResolver(createSchema),
    defaultValues: { role: 'SELLER' },
  })

  const users = data ?? []

  const handleCreate = async (data: CreateData) => {
    const res = await fetch('/api/settings/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    })
    const json = await res.json()
    if (!res.ok) { toast.error(json.error); return }
    toast.success('Usuario creado exitosamente')
    reset()
    setCreateOpen(false)
    qc.invalidateQueries({ queryKey: ['users'] })
  }

  const updateUser = async (id: string, payload: Record<string, unknown>) => {
    const res = await fetch(`/api/settings/users/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const json = await res.json()
    if (!res.ok) { toast.error(json.error); return }
    toast.success('Usuario actualizado')
    qc.invalidateQueries({ queryKey: ['users'] })
    setActionUser(null)
    setAction(null)
    setNewPassword('')
    setNewRole('')
  }

  // Al eliminar: qué tiene abierto a su nombre y a quién pasárselo.
  const [reasignarA, setReasignarA] = useState('')
  const [deleting, setDeleting] = useState(false)
  const { data: pendientesData, isLoading: loadingPendientes } = useQuery<{ pendientes: Record<string, number> }>({
    queryKey: ['user-pendientes', actionUser?.id],
    queryFn: async () => {
      const res = await fetch(`/api/settings/users/${actionUser!.id}`)
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? 'Error')
      return json.data
    },
    enabled: action === 'delete' && !!actionUser,
    staleTime: 0,
  })
  const pendientes = pendientesData?.pendientes
  const totalPendientes = pendientes ? Object.values(pendientes).reduce((s, n) => s + n, 0) : 0
  const PENDIENTE_LABEL: Record<string, [string, string]> = {
    deals: ['oportunidad abierta', 'oportunidades abiertas'],
    empresas: ['empresa a cargo', 'empresas a cargo'],
    tareas: ['tarea pendiente', 'tareas pendientes'],
    tickets: ['ticket abierto', 'tickets abiertos'],
    pedidos: ['pedido en curso', 'pedidos en curso'],
  }
  const receptores = users.filter((u) =>
    u.id !== actionUser?.id && u.status === 'ACTIVE' && !['GREMIO', 'CLIENTE', 'SUPPORT_EXTERNAL'].includes(u.role))

  const closeAction = () => { setActionUser(null); setAction(null); setReasignarA('') }

  const deleteUser = async (id: string) => {
    setDeleting(true)
    try {
      const qs = reasignarA && reasignarA !== '__none__' ? `?reasignarA=${encodeURIComponent(reasignarA)}` : ''
      const res = await fetch(`/api/settings/users/${id}${qs}`, { method: 'DELETE' })
      const json = await res.json()
      if (!res.ok) { toast.error(json.error); return }
      const movidos = json.data?.movidos as Record<string, number> | undefined
      const totalMovidos = movidos ? Object.values(movidos).reduce((s, n) => s + n, 0) : 0
      toast.success(totalMovidos > 0 ? `Usuario eliminado — ${totalMovidos} pendiente${totalMovidos !== 1 ? 's' : ''} pasado${totalMovidos !== 1 ? 's' : ''} a ${receptores.find((u) => u.id === reasignarA)?.name ?? 'otro usuario'}` : 'Usuario eliminado')
      qc.invalidateQueries({ queryKey: ['users'] })
      closeAction()
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl gradient-bg flex items-center justify-center">
            <UserCog size={20} className="text-white" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-[var(--color-text)]">Usuarios</h1>
            <p className="text-sm text-[var(--color-text-muted)]">
              {users.length} usuarios en el sistema · el ícono <Eye size={12} className="inline -mt-0.5" /> en un Vendedor le da/saca ver todo el Pipeline (no sólo lo suyo) · Sector y &quot;A cargo de&quot; definen qué equipo ve cada gerente en Mi día y Reportes
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 flex-wrap justify-end">
          {isSuperAdmin && (
            <Link href="/configuracion/permisos" className="text-sm text-[var(--color-primary)] hover:underline whitespace-nowrap">
              Gestionar qué ve cada rol →
            </Link>
          )}
          <Button leftIcon={<Plus size={16} />} onClick={() => setCreateOpen(true)}>
            Nuevo Usuario
          </Button>
        </div>
      </div>

      <div className="surface rounded-2xl overflow-hidden">
        {isLoading ? (
          <div className="divide-y divide-[var(--color-border)]">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="flex items-center gap-4 p-5 animate-pulse">
                <Skeleton className="w-10 h-10 rounded-full" />
                <div className="flex-1 space-y-1.5">
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="h-3 w-48" />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="divide-y divide-[var(--color-border)]">
            {users.map((user, i) => (
              <motion.div
                key={user.id}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: i * 0.04 }}
                className="flex items-center gap-4 p-5 hover:bg-[var(--color-surface-raised)] transition-colors"
              >
                <Avatar name={user.name} src={user.avatarUrl} size="md" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="font-medium text-[var(--color-text)]">{user.name}</p>
                    {user.id === me?.id && (
                      <Badge variant="primary" size="sm">Tú</Badge>
                    )}
                    <Badge variant={user.status === 'ACTIVE' ? 'success' : 'danger'} size="sm" dot>
                      {user.status === 'ACTIVE' ? 'Activo' : 'Suspendido'}
                    </Badge>
                  </div>
                  <p className="text-sm text-[var(--color-text-muted)] truncate">{user.email}</p>
                </div>
                {/* Sector y supervisor (Abba, dic. 2026): deciden de quién ve la
                    actividad cada gerente en Mi día y en Reportes. */}
                {isSuperAdmin && user.role !== 'CLIENTE' && user.role !== 'GREMIO' && (
                  <div className="hidden md:flex flex-col gap-1 w-48">
                    <label className="sr-only" htmlFor={`area-${user.id}`}>Sector de {user.name}</label>
                    <select id={`area-${user.id}`} value={user.area ?? ''}
                      onChange={e => updateUser(user.id, { area: e.target.value || null })}
                      className="text-xs rounded-lg px-2 py-1.5 bg-[var(--color-surface-raised)] border border-[var(--color-border)] text-[var(--color-text)]">
                      <option value="">Sector: sin asignar</option>
                      {AREAS.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}
                    </select>
                    <label className="sr-only" htmlFor={`sup-${user.id}`}>Supervisor de {user.name}</label>
                    <select id={`sup-${user.id}`} value={user.supervisorId ?? ''}
                      onChange={e => updateUser(user.id, { supervisorId: e.target.value || null })}
                      className="text-xs rounded-lg px-2 py-1.5 bg-[var(--color-surface-raised)] border border-[var(--color-border)] text-[var(--color-text)]">
                      <option value="">A cargo de: nadie</option>
                      {users.filter(u => u.id !== user.id && u.status === 'ACTIVE' && u.role !== 'CLIENTE' && u.role !== 'GREMIO').map(u => (
                        <option key={u.id} value={u.id}>A cargo de: {u.name}</option>
                      ))}
                    </select>
                  </div>
                )}
                <div className="hidden sm:flex items-center gap-3">
                  <Badge variant="neutral" size="sm">
                    <Shield size={11} className="mr-1" />
                    {getRoleLabel(user.role, vertical)}
                  </Badge>
                  <span className="text-xs text-[var(--color-text-subtle)]">
                    Desde {formatDate(user.createdAt)}
                  </span>
                </div>
                {user.id !== me?.id && canManage(user.role) && (
                  <div className="flex gap-1">
                    {user.role === 'SELLER' && (
                      <button
                        onClick={() => updateUser(user.id, { verTodoPipeline: !user.verTodoPipeline })}
                        className={`p-2 rounded-lg transition-all ${user.verTodoPipeline ? 'text-[var(--color-primary)] bg-[var(--color-primary)]/10' : 'text-[var(--color-text-subtle)] hover:bg-[var(--color-surface-overlay)] hover:text-[var(--color-primary)]'}`}
                        title={user.verTodoPipeline ? 'Ve TODO el Pipeline — click para que vuelva a ver sólo lo suyo' : 'Sólo ve sus propios deals — click para que vea todo el Pipeline'}
                      >
                        <Eye size={15} />
                      </button>
                    )}
                    {isSuperAdmin && user.role !== 'CLIENTE' && (
                      <button
                        onClick={() => { setActionUser(user); setNewRole(user.role); setAction('role') }}
                        className="p-2 rounded-lg text-[var(--color-text-subtle)] hover:bg-[var(--color-surface-overlay)] hover:text-[var(--color-primary)] transition-all"
                        title="Cambiar privilegios"
                      >
                        <Shield size={15} />
                      </button>
                    )}
                    <button
                      onClick={() => { setActionUser(user); setAction('password') }}
                      className="p-2 rounded-lg text-[var(--color-text-subtle)] hover:bg-[var(--color-surface-overlay)] hover:text-[var(--color-primary)] transition-all"
                      title="Cambiar contraseña"
                    >
                      <KeyRound size={15} />
                    </button>
                    <button
                      onClick={() => { setActionUser(user); setAction('suspend') }}
                      className="p-2 rounded-lg text-[var(--color-text-subtle)] hover:bg-amber-500/10 hover:text-amber-400 transition-all"
                      title={user.status === 'ACTIVE' ? 'Suspender' : 'Reactivar'}
                    >
                      <UserX size={15} />
                    </button>
                    <button
                      onClick={() => { setActionUser(user); setAction('delete') }}
                      className="p-2 rounded-lg text-[var(--color-text-subtle)] hover:bg-red-500/10 hover:text-red-400 transition-all"
                      title="Eliminar"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                )}
              </motion.div>
            ))}
          </div>
        )}
      </div>

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Nuevo Usuario" size="md">
        <form onSubmit={handleSubmit(handleCreate)} className="space-y-4">
          <Input label="Nombre completo" placeholder="Juan Pérez" error={errors.name?.message} {...register('name')} />
          <Input label="Email" type="email" placeholder="juan@empresa.com" error={errors.email?.message} {...register('email')} />
          <Select label="Rol" options={ROLE_OPTIONS} {...register('role')} />
          <Input
            label="Contraseña temporal"
            type="password"
            placeholder="Mínimo 8 caracteres"
            hint="El usuario deberá cambiarla al iniciar sesión"
            error={errors.password?.message}
            {...register('password')}
          />
          <ModalFooter>
            <Button variant="ghost" type="button" onClick={() => setCreateOpen(false)}>Cancelar</Button>
            <Button type="submit" loading={isSubmitting}>Crear Usuario</Button>
          </ModalFooter>
        </form>
      </Modal>

      <Modal open={action === 'role' && !!actionUser} onClose={() => { setActionUser(null); setAction(null); setNewRole('') }} title="Cambiar Privilegios" size="sm">
        <p className="text-sm text-[var(--color-text-muted)] mb-4">
          Rol actual de <strong className="text-[var(--color-text)]">{actionUser?.name}</strong>: <strong className="text-[var(--color-text)]">{actionUser && getRoleLabel(actionUser.role, vertical)}</strong>.
        </p>
        <Select label="Nuevo rol" options={ROLE_OPTIONS_SUPER} value={newRole} onChange={(e) => setNewRole(e.target.value)} />
        {newRole === 'SUPER_ADMIN' && (
          <p className="text-xs text-amber-400 mt-2">
            Super Admin tiene acceso total, incluida la gestión de otros usuarios y la facturación.
          </p>
        )}
        <ModalFooter className="mt-4">
          <Button variant="ghost" onClick={() => { setActionUser(null); setAction(null); setNewRole('') }}>Cancelar</Button>
          <Button
            onClick={() => updateUser(actionUser!.id, { role: newRole })}
            disabled={!newRole || newRole === actionUser?.role}
          >
            Actualizar
          </Button>
        </ModalFooter>
      </Modal>

      <Modal open={action === 'password' && !!actionUser} onClose={() => { setActionUser(null); setAction(null); setNewPassword('') }} title="Cambiar Contraseña" size="sm">
        <p className="text-sm text-[var(--color-text-muted)] mb-4">
          Establece una nueva contraseña para <strong className="text-[var(--color-text)]">{actionUser?.name}</strong>.
        </p>
        <Input label="Nueva contraseña" type="password" placeholder="Mínimo 8 caracteres" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
        <ModalFooter className="mt-4">
          <Button variant="ghost" onClick={() => setActionUser(null)}>Cancelar</Button>
          <Button onClick={() => updateUser(actionUser!.id, { newPassword, forcePasswordChange: true })} disabled={newPassword.length < 8}>Actualizar</Button>
        </ModalFooter>
      </Modal>

      <Modal open={action === 'suspend' && !!actionUser} onClose={() => { setActionUser(null); setAction(null) }} title={actionUser?.status === 'ACTIVE' ? 'Suspender Usuario' : 'Reactivar Usuario'} size="sm">
        <p className="text-sm text-[var(--color-text-muted)] mb-4">
          {actionUser?.status === 'ACTIVE' ? `¿Suspender a ${actionUser?.name}?` : `¿Reactivar a ${actionUser?.name}?`}
        </p>
        <ModalFooter>
          <Button variant="ghost" onClick={() => setActionUser(null)}>Cancelar</Button>
          <Button variant={actionUser?.status === 'ACTIVE' ? 'danger' : 'success'} onClick={() => updateUser(actionUser!.id, { status: actionUser?.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE' })}>
            {actionUser?.status === 'ACTIVE' ? 'Suspender' : 'Reactivar'}
          </Button>
        </ModalFooter>
      </Modal>

      <Modal open={action === 'delete' && !!actionUser} onClose={closeAction} title="Eliminar Usuario" size="sm">
        <p className="text-sm text-[var(--color-text-muted)] mb-3">
          ¿Eliminar a <strong className="text-[var(--color-text)]">{actionUser?.name}</strong>? Ya no va a poder entrar al CRM. Su historial (notas, cotizaciones, ventas cerradas) se conserva a su nombre.
        </p>
        {loadingPendientes ? (
          <Skeleton className="h-16 rounded-xl mb-3" />
        ) : totalPendientes > 0 && pendientes ? (
          <div className="rounded-xl p-3 mb-3 space-y-2" style={{ background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.25)' }}>
            <p className="text-sm text-[var(--color-text)]">Tiene a su nombre:</p>
            <ul className="text-sm text-[var(--color-text-muted)] list-disc pl-5">
              {Object.entries(pendientes).filter(([, n]) => n > 0).map(([k, n]) => (
                <li key={k}>{n} {PENDIENTE_LABEL[k]?.[n === 1 ? 0 : 1] ?? k}</li>
              ))}
            </ul>
            <Select
              label="¿A quién se los pasás?"
              options={[
                { value: '', label: 'Elegí un usuario…' },
                ...receptores.map((u) => ({ value: u.id, label: `${u.name} (${getRoleLabel(u.role, vertical)})` })),
                { value: '__none__', label: 'A nadie — que queden a su nombre' },
              ]}
              value={reasignarA}
              onChange={(e) => setReasignarA(e.target.value)}
            />
          </div>
        ) : null}
        <ModalFooter>
          <Button variant="ghost" onClick={closeAction}>Cancelar</Button>
          <Button
            variant="danger"
            loading={deleting}
            disabled={loadingPendientes || (totalPendientes > 0 && !reasignarA)}
            onClick={() => deleteUser(actionUser!.id)}
          >
            Eliminar
          </Button>
        </ModalFooter>
      </Modal>
    </div>
  )
}
