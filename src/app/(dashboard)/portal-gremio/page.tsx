'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Users, FileText, ShoppingCart, Building2, Search, MapPin, Phone, Mail,
  ExternalLink, UserCog, Eye, CheckCircle2,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { Avatar } from '@/components/ui/avatar'
import { formatMoneyExact, formatDate, formatDateTime } from '@/lib/utils'
import { useAuthStore } from '@/store/auth-store'
import toast from 'react-hot-toast'

interface TecnicoRow {
  id: string
  name: string
  email: string
  status: string
  createdAt: string
  _count: {
    gremioClientes: number
    gremioCotizaciones: number
    pedidosComoAutor: number
  }
}

interface GremioClienteAdmin {
  id: string
  nombre: string
  contacto: string | null
  telefono: string | null
  email: string | null
  cuit: string | null
  localidad: string | null
  notas: string | null
  createdAt: string
  user: { id: string; name: string; email: string }
  empresa: { id: string; name: string } | null
  _count: { cotizaciones: number; pedidos: number }
}

interface GremioCotizacionLine {
  kind: 'PRODUCT' | 'CUSTOM'
  productId: string | null
  sku: string | null
  name: string
  quantity: number
  unitPrice: number
  precioGremio: number
}

interface GremioCotizacionAdmin {
  id: string
  number: number
  clienteNombre: string
  clienteContacto: string | null
  clienteTelefono: string | null
  clienteEmail: string | null
  clienteLocalidad: string | null
  items: GremioCotizacionLine[]
  ivaDiscriminado: boolean
  currency: string
  subtotalNeto: number
  ivaTotal: number
  totalCliente: number
  totalCostoGremio: number
  status: string
  notes: string | null
  createdAt: string
  user: { id: string; name: string; email: string }
  gremioCliente: { id: string; nombre: string; localidad: string | null; empresaId: string | null }
  pedido: { id: string; number: number; status: string } | null
}

interface GremioPedidoAdmin {
  id: string
  number: number
  totalGremio: number
  totalPublico: number
  ahorro: number
  currency: string
  status: 'PENDIENTE' | 'CONFIRMADO' | 'ENTREGADO' | 'CANCELADO'
  notes: string | null
  createdAt: string
  user: { id: string; name: string; email: string }
  gremioCliente: { id: string; nombre: string; localidad: string | null; empresaId: string | null } | null
  items: { id: string; sku: string | null; name: string; quantity: number; precioGremio: number }[]
}

const COT_STATUS: Record<string, { label: string; color: string }> = {
  ENVIADA:   { label: 'Enviada',   color: 'bg-blue-500/10 text-blue-400' },
  ACEPTADA:  { label: 'Aceptada',  color: 'bg-emerald-500/10 text-emerald-500' },
  RECHAZADA: { label: 'Rechazada', color: 'bg-red-500/10 text-red-400' },
}

const PEDIDO_STATUS: Record<string, { label: string; color: string }> = {
  PENDIENTE:  { label: 'Pendiente',  color: 'bg-amber-500/10 text-amber-500' },
  CONFIRMADO: { label: 'Confirmado', color: 'bg-blue-500/10 text-blue-400' },
  ENTREGADO:  { label: 'Entregado',  color: 'bg-emerald-500/10 text-emerald-500' },
  CANCELADO:  { label: 'Cancelado',  color: 'bg-red-500/10 text-red-400' },
}

export default function PortalGremioAdminPage() {
  const qc = useQueryClient()
  const currentUser = useAuthStore((s) => s.user)
  const isAdmin = currentUser?.role === 'SUPER_ADMIN' || currentUser?.role === 'ADMIN'

  const [tab, setTab] = useState<'CLIENTES' | 'COTIZACIONES' | 'PEDIDOS' | 'TECNICOS'>('CLIENTES')
  const [search, setSearch] = useState('')
  const [tecnicoFilter, setTecnicoFilter] = useState('')
  const [linkingId, setLinkingId] = useState<string | null>(null)
  const [updatingPedidoId, setUpdatingPedidoId] = useState<string | null>(null)
  const [detailCot, setDetailCot] = useState<GremioCotizacionAdmin | null>(null)
  const [detailPedido, setDetailPedido] = useState<GremioPedidoAdmin | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['portal-gremio-admin'],
    queryFn: async () => {
      const res = await fetch('/api/portal-gremio')
      if (!res.ok) throw new Error('Error al cargar Portal Gremio')
      return res.json()
    },
    staleTime: 30_000,
  })

  const tecnicos: TecnicoRow[] = data?.data?.tecnicos ?? []
  const clientes: GremioClienteAdmin[] = data?.data?.clientes ?? []
  const cotizaciones: GremioCotizacionAdmin[] = data?.data?.cotizaciones ?? []
  const pedidos: GremioPedidoAdmin[] = data?.data?.pedidos ?? []

  const pedidosPendientes = pedidos.filter((p) => p.status === 'PENDIENTE').length
  const q = search.trim().toLowerCase()

  const filteredClientes = clientes.filter((c) => {
    if (tecnicoFilter && c.user.id !== tecnicoFilter) return false
    if (!q) return true
    return (
      c.nombre.toLowerCase().includes(q) ||
      (c.localidad ?? '').toLowerCase().includes(q) ||
      (c.contacto ?? '').toLowerCase().includes(q) ||
      c.user.name.toLowerCase().includes(q)
    )
  })

  const filteredCotizaciones = cotizaciones.filter((c) => {
    if (tecnicoFilter && c.user.id !== tecnicoFilter) return false
    if (!q) return true
    return (
      c.clienteNombre.toLowerCase().includes(q) ||
      (c.clienteLocalidad ?? '').toLowerCase().includes(q) ||
      c.user.name.toLowerCase().includes(q) ||
      String(c.number).includes(q)
    )
  })

  const filteredPedidos = pedidos.filter((p) => {
    if (tecnicoFilter && p.user.id !== tecnicoFilter) return false
    if (!q) return true
    return (
      p.user.name.toLowerCase().includes(q) ||
      (p.gremioCliente?.nombre ?? '').toLowerCase().includes(q) ||
      String(p.number).includes(q)
    )
  })

  const filteredTecnicos = tecnicos.filter((t) => {
    if (!q) return true
    return t.name.toLowerCase().includes(q) || t.email.toLowerCase().includes(q)
  })

  const handleVincularEmpresa = async (clienteId: string) => {
    setLinkingId(clienteId)
    try {
      const res = await fetch(`/api/portal-gremio/clientes/${clienteId}/empresa`, { method: 'POST' })
      const json = await res.json()
      if (!res.ok) {
        toast.error(json.error ?? 'No se pudo vincular')
        return
      }
      toast.success(
        json.data.created
          ? `Guardado en Empresas: ${json.data.empresaName}`
          : `Vinculado con Empresa existente: ${json.data.empresaName}`,
      )
      qc.invalidateQueries({ queryKey: ['portal-gremio-admin'] })
    } catch {
      toast.error('Error de conexión')
    } finally {
      setLinkingId(null)
    }
  }

  const handlePedidoStatus = async (pedidoId: string, status: string) => {
    setUpdatingPedidoId(pedidoId)
    try {
      const res = await fetch(`/api/portal-gremio/pedidos/${pedidoId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      })
      if (!res.ok) {
        toast.error('No se pudo cambiar el estado')
        return
      }
      toast.success('Estado del pedido actualizado')
      qc.invalidateQueries({ queryKey: ['portal-gremio-admin'] })
    } catch {
      toast.error('Error de conexión')
    } finally {
      setUpdatingPedidoId(null)
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl gradient-bg flex items-center justify-center shrink-0">
            <Users size={18} className="text-white" />
          </div>
          <div>
            <h1 className="text-2xl font-bold" style={{ color: 'var(--color-text)' }}>Portal Gremio</h1>
            <p className="text-sm" style={{ color: 'var(--color-text-muted)' }}>
              Clientes finales, cotizaciones y pedidos de técnicos e instaladores externos
            </p>
          </div>
        </div>
        {isAdmin && (
          <Link
            href="/configuracion/usuarios"
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-medium border transition-colors"
            style={{
              background: 'var(--color-surface)',
              borderColor: 'var(--color-border)',
              color: 'var(--color-text)',
            }}
          >
            <UserCog size={15} /> Gestionar usuarios Gremio
          </Link>
        )}
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: 'Técnicos / Gremios', value: tecnicos.filter((t) => t.status === 'ACTIVE').length, key: 'TECNICOS' as const },
          { label: 'Clientes trabajados', value: clientes.length, key: 'CLIENTES' as const },
          { label: 'Cotizaciones Gremio', value: cotizaciones.length, key: 'COTIZACIONES' as const },
          { label: 'Pedidos pendientes', value: pedidosPendientes, key: 'PEDIDOS' as const },
        ].map((k) => (
          <button
            key={k.label}
            type="button"
            onClick={() => setTab(k.key)}
            className="surface rounded-2xl p-4 text-left transition-all hover:border-[var(--color-primary)]/50"
            style={{ border: '1px solid var(--color-border)' }}
          >
            <p className="text-xs font-medium" style={{ color: 'var(--color-text-muted)' }}>{k.label}</p>
            <p className="text-2xl font-bold mt-1" style={{ color: 'var(--color-text)' }}>{k.value}</p>
          </button>
        ))}
      </div>

      {/* Tabs + Filtros */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="inline-flex rounded-xl p-1 gap-1 flex-wrap"
          style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
        >
          {([
            { id: 'CLIENTES',     label: `Clientes (${clientes.length})`,         icon: Building2 },
            { id: 'COTIZACIONES', label: `Cotizaciones (${cotizaciones.length})`, icon: FileText },
            { id: 'PEDIDOS',      label: `Pedidos (${pedidos.length})`,           icon: ShoppingCart },
            { id: 'TECNICOS',     label: `Técnicos (${tecnicos.length})`,         icon: Users },
          ] as const).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                tab === id ? 'gradient-bg text-white' : ''
              }`}
              style={tab !== id ? { color: 'var(--color-text-muted)' } : undefined}
            >
              <Icon size={14} /> {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {tab !== 'TECNICOS' && tecnicos.length > 0 && (
            <select
              value={tecnicoFilter}
              onChange={(e) => setTecnicoFilter(e.target.value)}
              className="rounded-xl px-3 py-2 text-xs outline-none"
              style={{
                background: 'var(--color-surface)',
                border: '1px solid var(--color-border)',
                color: 'var(--color-text)',
              }}
            >
              <option value="">Todos los técnicos</option>
              {tecnicos.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          )}
          <div className="relative w-60">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--color-text-subtle)' }} />
            <Input
              placeholder="Buscar..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9"
            />
          </div>
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-2">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-16 rounded-2xl animate-pulse" style={{ background: 'var(--color-surface)' }} />
          ))}
        </div>
      ) : tab === 'CLIENTES' ? (
        filteredClientes.length === 0 ? (
          <div className="surface rounded-2xl p-12 text-center" style={{ border: '1px solid var(--color-border)' }}>
            <Building2 size={28} className="mx-auto mb-2 opacity-30" style={{ color: 'var(--color-text-muted)' }} />
            <p className="text-sm font-medium" style={{ color: 'var(--color-text-muted)' }}>
              Todavía no hay clientes cargados por técnicos/gremios
            </p>
            <p className="text-xs mt-1" style={{ color: 'var(--color-text-subtle)' }}>
              Cuando un usuario Gremio cargue un cliente para cotizar, va a aparecer automáticamente acá.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {filteredClientes.map((c) => (
              <div
                key={c.id}
                className="surface rounded-2xl p-4 flex items-center justify-between gap-4 flex-wrap"
                style={{ border: '1px solid var(--color-border)' }}
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>{c.nombre}</p>
                    <span
                      className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                      style={{ background: 'var(--color-surface-raised)', color: 'var(--color-text-muted)' }}
                    >
                      Técnico: <b style={{ color: 'var(--color-text)' }}>{c.user.name}</b>
                    </span>
                    <span className="text-[11px]" style={{ color: 'var(--color-text-subtle)' }}>
                      · Alta {formatDate(c.createdAt)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" style={{ color: 'var(--color-text-subtle)' }}>
                    {c.contacto && <span>Contacto: {c.contacto}</span>}
                    {c.localidad && <span className="flex items-center gap-1"><MapPin size={11} /> {c.localidad}</span>}
                    {c.telefono && <span className="flex items-center gap-1"><Phone size={11} /> {c.telefono}</span>}
                    {c.email && <span className="flex items-center gap-1"><Mail size={11} /> {c.email}</span>}
                    {c.cuit && <span>CUIT: {c.cuit}</span>}
                  </div>
                  <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                    {c._count.cotizaciones} cotizaci{c._count.cotizaciones === 1 ? 'ón' : 'ones'} · {c._count.pedidos} pedido{c._count.pedidos === 1 ? '' : 's'}
                  </p>
                </div>

                <div className="shrink-0">
                  {c.empresa ? (
                    <Link
                      href={`/empresas/${c.empresa.id}`}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-xl text-emerald-500 bg-emerald-500/10"
                    >
                      <CheckCircle2 size={13} /> Ver en Empresas <ExternalLink size={12} />
                    </Link>
                  ) : (
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={linkingId === c.id}
                      onClick={() => handleVincularEmpresa(c.id)}
                    >
                      <Building2 size={13} className="mr-1.5" /> Guardar en Empresas
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )
      ) : tab === 'COTIZACIONES' ? (
        filteredCotizaciones.length === 0 ? (
          <div className="surface rounded-2xl p-12 text-center" style={{ border: '1px solid var(--color-border)' }}>
            <FileText size={28} className="mx-auto mb-2 opacity-30" style={{ color: 'var(--color-text-muted)' }} />
            <p className="text-sm font-medium" style={{ color: 'var(--color-text-muted)' }}>
              Todavía no hay cotizaciones emitidas desde el Portal Gremio
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {filteredCotizaciones.map((cot) => {
              const st = COT_STATUS[cot.status] ?? COT_STATUS.ENVIADA
              const count = Array.isArray(cot.items) ? cot.items.length : 0
              return (
                <div
                  key={cot.id}
                  onClick={() => setDetailCot(cot)}
                  className="surface rounded-2xl p-4 flex items-center justify-between gap-4 flex-wrap cursor-pointer hover:border-[var(--color-primary)]/50 transition-colors"
                  style={{ border: '1px solid var(--color-border)' }}
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-mono font-semibold" style={{ color: 'var(--color-text-subtle)' }}>
                        COT-{String(cot.number).padStart(4, '0')}
                      </span>
                      <p className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
                        {cot.clienteNombre}
                      </p>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${st.color}`}>{st.label}</span>
                      {cot.pedido && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-500/10 text-purple-400">
                          Pedido #{String(cot.pedido.number).padStart(3, '0')}
                        </span>
                      )}
                    </div>
                    <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                      Técnico: <b style={{ color: 'var(--color-text)' }}>{cot.user.name}</b>
                      {cot.clienteLocalidad ? ` · ${cot.clienteLocalidad}` : ''}
                      {` · ${count} ítem${count !== 1 ? 's' : ''} · ${formatDateTime(cot.createdAt)}`}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <div className="text-right">
                      <p className="text-sm font-bold" style={{ color: 'var(--color-text)' }}>
                        Cliente: {formatMoneyExact(cot.totalCliente, cot.currency)}
                      </p>
                      <p className="text-xs text-emerald-500 font-medium">
                        Gremio: {formatMoneyExact(cot.totalCostoGremio, cot.currency)}
                      </p>
                    </div>
                    <Eye size={15} style={{ color: 'var(--color-text-subtle)' }} />
                  </div>
                </div>
              )
            })}
          </div>
        )
      ) : tab === 'PEDIDOS' ? (
        filteredPedidos.length === 0 ? (
          <div className="surface rounded-2xl p-12 text-center" style={{ border: '1px solid var(--color-border)' }}>
            <ShoppingCart size={28} className="mx-auto mb-2 opacity-30" style={{ color: 'var(--color-text-muted)' }} />
            <p className="text-sm font-medium" style={{ color: 'var(--color-text-muted)' }}>
              Todavía no hay pedidos confirmados desde el Portal Gremio
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {filteredPedidos.map((p) => {
              const st = PEDIDO_STATUS[p.status] ?? PEDIDO_STATUS.PENDIENTE
              return (
                <div
                  key={p.id}
                  className="surface rounded-2xl p-4 flex items-center justify-between gap-4 flex-wrap"
                  style={{ border: '1px solid var(--color-border)' }}
                >
                  <div
                    className="min-w-0 flex-1 space-y-0.5 cursor-pointer"
                    onClick={() => setDetailPedido(p)}
                  >
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
                        Pedido #{String(p.number).padStart(3, '0')}
                      </p>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${st.color}`}>{st.label}</span>
                      {p.gremioCliente && (
                        <span
                          className="text-xs px-2 py-0.5 rounded-full"
                          style={{ background: 'var(--color-surface-raised)', color: 'var(--color-text-muted)' }}
                        >
                          Cliente: <b style={{ color: 'var(--color-text)' }}>{p.gremioCliente.nombre}</b>
                          {p.gremioCliente.localidad ? ` (${p.gremioCliente.localidad})` : ''}
                        </span>
                      )}
                    </div>
                    <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                      Técnico: <b style={{ color: 'var(--color-text)' }}>{p.user.name}</b> ({p.user.email}) · {p.items.length} ítem{p.items.length !== 1 ? 's' : ''} · {formatDateTime(p.createdAt)}
                    </p>
                    {p.notes && (
                      <p className="text-xs truncate" style={{ color: 'var(--color-text-subtle)' }}>Nota: {p.notes}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <p className="text-sm font-bold text-emerald-500">
                      {formatMoneyExact(p.totalGremio, p.currency)}
                    </p>
                    <select
                      value={p.status}
                      disabled={updatingPedidoId === p.id}
                      onChange={(e) => handlePedidoStatus(p.id, e.target.value)}
                      className="rounded-xl px-2.5 py-1.5 text-xs font-medium outline-none"
                      style={{
                        background: 'var(--color-surface-raised)',
                        border: '1px solid var(--color-border)',
                        color: 'var(--color-text)',
                      }}
                    >
                      <option value="PENDIENTE">Pendiente</option>
                      <option value="CONFIRMADO">Confirmado</option>
                      <option value="ENTREGADO">Entregado</option>
                      <option value="CANCELADO">Cancelado</option>
                    </select>
                  </div>
                </div>
              )
            })}
          </div>
        )
      ) : (
        filteredTecnicos.length === 0 ? (
          <div className="surface rounded-2xl p-12 text-center" style={{ border: '1px solid var(--color-border)' }}>
            <Users size={28} className="mx-auto mb-2 opacity-30" style={{ color: 'var(--color-text-muted)' }} />
            <p className="text-sm font-medium" style={{ color: 'var(--color-text-muted)' }}>
              Todavía no hay usuarios con rol Usuario Gremio
            </p>
            {isAdmin && (
              <p className="text-xs mt-1" style={{ color: 'var(--color-text-subtle)' }}>
                Crealos desde Configuración → Usuarios seleccionando el rol &ldquo;Usuario Gremio&rdquo;.
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            {filteredTecnicos.map((t) => (
              <div
                key={t.id}
                className="surface rounded-2xl p-4 flex items-center justify-between gap-4 flex-wrap"
                style={{ border: '1px solid var(--color-border)' }}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar name={t.name} size="sm" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold truncate" style={{ color: 'var(--color-text)' }}>{t.name}</p>
                    <p className="text-xs truncate" style={{ color: 'var(--color-text-subtle)' }}>{t.email}</p>
                  </div>
                </div>
                <div className="flex items-center gap-4 text-xs" style={{ color: 'var(--color-text-muted)' }}>
                  <span><b style={{ color: 'var(--color-text)' }}>{t._count.gremioClientes}</b> clientes</span>
                  <span><b style={{ color: 'var(--color-text)' }}>{t._count.gremioCotizaciones}</b> cotizaciones</span>
                  <span><b style={{ color: 'var(--color-text)' }}>{t._count.pedidosComoAutor}</b> pedidos</span>
                </div>
              </div>
            ))}
          </div>
        )
      )}

      {/* Modal detalle de Cotización Gremio */}
      <Modal
        open={!!detailCot}
        onClose={() => setDetailCot(null)}
        title={detailCot ? `COT-${String(detailCot.number).padStart(4, '0')} · ${detailCot.clienteNombre}` : 'Cotización'}
      >
        {detailCot && (
          <div className="space-y-3">
            <div className="text-xs space-y-0.5" style={{ color: 'var(--color-text-muted)' }}>
              <p>Técnico: <b style={{ color: 'var(--color-text)' }}>{detailCot.user.name}</b> ({detailCot.user.email})</p>
              {detailCot.clienteLocalidad && <p>Localidad: {detailCot.clienteLocalidad}</p>}
              {detailCot.clienteContacto && <p>Contacto: {detailCot.clienteContacto}</p>}
              {detailCot.clienteTelefono && <p>Teléfono: {detailCot.clienteTelefono}</p>}
              {detailCot.clienteEmail && <p>Email: {detailCot.clienteEmail}</p>}
            </div>
            <div className="divide-y rounded-xl border overflow-hidden" style={{ borderColor: 'var(--color-border)' }}>
              {detailCot.items.map((it, idx) => (
                <div key={idx} className="p-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-medium truncate" style={{ color: 'var(--color-text)' }}>{it.name}</p>
                    <p style={{ color: 'var(--color-text-subtle)' }}>
                      {it.sku ? `${it.sku} · ` : ''}×{it.quantity} · Cliente: {formatMoneyExact(it.unitPrice, detailCot.currency)}
                    </p>
                  </div>
                  <p className="font-bold shrink-0" style={{ color: 'var(--color-text)' }}>
                    {formatMoneyExact(it.unitPrice * it.quantity, detailCot.currency)}
                  </p>
                </div>
              ))}
            </div>
            {detailCot.notes && (
              <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>Notas: {detailCot.notes}</p>
            )}
            <div className="flex items-center justify-between pt-2 text-sm border-t" style={{ borderColor: 'var(--color-border)' }}>
              <span className="text-xs text-emerald-500 font-semibold">
                Equipos Gremio: {formatMoneyExact(detailCot.totalCostoGremio, detailCot.currency)}
              </span>
              <span className="font-bold" style={{ color: 'var(--color-text)' }}>
                Total cotizado al cliente: {formatMoneyExact(detailCot.totalCliente, detailCot.currency)}
              </span>
            </div>
          </div>
        )}
        <ModalFooter>
          <Button variant="secondary" onClick={() => setDetailCot(null)}>Cerrar</Button>
        </ModalFooter>
      </Modal>

      {/* Modal detalle de Pedido Gremio */}
      <Modal
        open={!!detailPedido}
        onClose={() => setDetailPedido(null)}
        title={detailPedido ? `Pedido #${String(detailPedido.number).padStart(3, '0')} · ${detailPedido.user.name}` : 'Pedido'}
      >
        {detailPedido && (
          <div className="space-y-3">
            {detailPedido.gremioCliente && (
              <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                Cliente / Obra: <b style={{ color: 'var(--color-text)' }}>{detailPedido.gremioCliente.nombre}</b>
                {detailPedido.gremioCliente.localidad ? ` (${detailPedido.gremioCliente.localidad})` : ''}
              </p>
            )}
            <div className="divide-y rounded-xl border overflow-hidden" style={{ borderColor: 'var(--color-border)' }}>
              {detailPedido.items.map((it) => (
                <div key={it.id} className="p-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-medium truncate" style={{ color: 'var(--color-text)' }}>{it.name}</p>
                    <p style={{ color: 'var(--color-text-subtle)' }}>
                      {it.sku ? `${it.sku} · ` : ''}×{it.quantity} · {formatMoneyExact(it.precioGremio, detailPedido.currency)} c/u
                    </p>
                  </div>
                  <p className="font-bold text-emerald-500 shrink-0">
                    {formatMoneyExact(it.precioGremio * it.quantity, detailPedido.currency)}
                  </p>
                </div>
              ))}
            </div>
            {detailPedido.notes && (
              <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>Notas: {detailPedido.notes}</p>
            )}
            <div className="flex items-center justify-between pt-2 text-sm border-t" style={{ borderColor: 'var(--color-border)' }}>
              <span style={{ color: 'var(--color-text-muted)' }}>Total Gremio (sin IVA)</span>
              <span className="font-bold text-emerald-500">
                {formatMoneyExact(detailPedido.totalGremio, detailPedido.currency)}
              </span>
            </div>
          </div>
        )}
        <ModalFooter>
          <Button variant="secondary" onClick={() => setDetailPedido(null)}>Cerrar</Button>
        </ModalFooter>
      </Modal>
    </div>
  )
}
