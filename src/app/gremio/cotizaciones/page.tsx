'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { FileText, Users, ChevronRight, Plus, Pencil, MapPin, Phone, Mail } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { formatMoneyExact, formatDate } from '@/lib/utils'
import toast from 'react-hot-toast'

interface CotizacionRow {
  id: string
  number: number
  clienteNombre: string
  clienteLocalidad: string | null
  totalCliente: number
  currency: string
  status: string
  createdAt: string
  items: unknown[]
  pedido: { id: string; number: number; status: string } | null
}

interface ClienteRow {
  id: string
  nombre: string
  contacto: string | null
  telefono: string | null
  email: string | null
  cuit: string | null
  localidad: string | null
  notas: string | null
  _count: { cotizaciones: number; pedidos: number }
}

const STATUS_BADGE: Record<string, { label: string; color: string }> = {
  ENVIADA:   { label: 'Enviada',   color: 'bg-blue-500/10 text-blue-400' },
  ACEPTADA:  { label: 'Aceptada',  color: 'bg-emerald-500/10 text-emerald-500' },
  RECHAZADA: { label: 'Rechazada', color: 'bg-red-500/10 text-red-400' },
}

const EMPTY_CLIENTE = { nombre: '', contacto: '', telefono: '', email: '', localidad: '', cuit: '', notas: '' }

export default function GremioCotizacionesPage() {
  const qc = useQueryClient()
  const [tab, setTab] = useState<'COTIZACIONES' | 'CLIENTES'>('COTIZACIONES')
  const [search, setSearch] = useState('')

  const [clienteModalOpen, setClienteModalOpen] = useState(false)
  const [editingCliente, setEditingCliente] = useState<ClienteRow | null>(null)
  const [form, setForm] = useState(EMPTY_CLIENTE)
  const [saving, setSaving] = useState(false)

  const { data: cotData, isLoading: loadingCot } = useQuery({
    queryKey: ['gremio-cotizaciones'],
    queryFn: async () => {
      const res = await fetch('/api/gremio/cotizaciones')
      if (!res.ok) throw new Error('Error al cargar cotizaciones')
      return res.json()
    },
  })

  const { data: cliData, isLoading: loadingCli } = useQuery({
    queryKey: ['gremio-clientes'],
    queryFn: async () => {
      const res = await fetch('/api/gremio/clientes')
      if (!res.ok) throw new Error('Error al cargar clientes')
      return res.json()
    },
  })

  const cotizaciones: CotizacionRow[] = cotData?.data ?? []
  const clientes: ClienteRow[] = cliData?.data ?? []

  const q = search.trim().toLowerCase()
  const filteredCot = q
    ? cotizaciones.filter((c) =>
        c.clienteNombre.toLowerCase().includes(q) ||
        (c.clienteLocalidad ?? '').toLowerCase().includes(q) ||
        String(c.number).includes(q)
      )
    : cotizaciones

  const filteredCli = q
    ? clientes.filter((c) =>
        c.nombre.toLowerCase().includes(q) ||
        (c.localidad ?? '').toLowerCase().includes(q) ||
        (c.contacto ?? '').toLowerCase().includes(q)
      )
    : clientes

  const openNewCliente = () => {
    setEditingCliente(null)
    setForm(EMPTY_CLIENTE)
    setClienteModalOpen(true)
  }

  const openEditCliente = (c: ClienteRow) => {
    setEditingCliente(c)
    setForm({
      nombre: c.nombre,
      contacto: c.contacto ?? '',
      telefono: c.telefono ?? '',
      email: c.email ?? '',
      localidad: c.localidad ?? '',
      cuit: c.cuit ?? '',
      notas: c.notas ?? '',
    })
    setClienteModalOpen(true)
  }

  const handleSaveCliente = async () => {
    if (!form.nombre.trim()) {
      toast.error('Ingresá el nombre del cliente o empresa')
      return
    }
    setSaving(true)
    try {
      const url = editingCliente ? `/api/gremio/clientes/${editingCliente.id}` : '/api/gremio/clientes'
      const method = editingCliente ? 'PATCH' : 'POST'
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      })
      const json = await res.json()
      if (!res.ok) {
        toast.error(json.error ?? 'Error al guardar')
        return
      }
      toast.success(editingCliente ? 'Cliente actualizado' : 'Cliente guardado')
      qc.invalidateQueries({ queryKey: ['gremio-clientes'] })
      setClienteModalOpen(false)
    } catch {
      toast.error('Error de conexión')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4 max-w-3xl w-full mx-auto">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-bold" style={{ color: 'var(--color-text)' }}>Cotizaciones y Clientes</h1>
        {tab === 'CLIENTES' && (
          <Button size="sm" onClick={openNewCliente}>
            <Plus size={14} className="mr-1" /> Cliente
          </Button>
        )}
      </div>

      <div
        className="grid grid-cols-2 gap-1 p-1 rounded-2xl"
        style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
      >
        <button
          type="button"
          onClick={() => setTab('COTIZACIONES')}
          className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-semibold transition-all ${
            tab === 'COTIZACIONES' ? 'gradient-bg text-white' : ''
          }`}
          style={tab !== 'COTIZACIONES' ? { color: 'var(--color-text-muted)' } : undefined}
        >
          <FileText size={14} /> Cotizaciones ({cotizaciones.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('CLIENTES')}
          className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-semibold transition-all ${
            tab === 'CLIENTES' ? 'gradient-bg text-white' : ''
          }`}
          style={tab !== 'CLIENTES' ? { color: 'var(--color-text-muted)' } : undefined}
        >
          <Users size={14} /> Mis Clientes ({clientes.length})
        </button>
      </div>

      <Input
        placeholder={tab === 'COTIZACIONES' ? 'Buscar por cliente o número...' : 'Buscar cliente o localidad...'}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />

      {tab === 'COTIZACIONES' ? (
        loadingCot ? (
          <p className="text-sm text-center py-10" style={{ color: 'var(--color-text-muted)' }}>Cargando...</p>
        ) : filteredCot.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <FileText size={28} className="mb-3 opacity-30" style={{ color: 'var(--color-text-muted)' }} />
            <p className="text-sm font-medium" style={{ color: 'var(--color-text-muted)' }}>
              {q ? 'Sin coincidencias' : 'Todavía no armaste cotizaciones'}
            </p>
            <p className="text-xs mt-1" style={{ color: 'var(--color-text-subtle)' }}>
              Elegí productos en el Catálogo y en Carrito tocá &ldquo;Cotizar a cliente&rdquo;
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {filteredCot.map((c) => {
              const st = STATUS_BADGE[c.status] ?? STATUS_BADGE.ENVIADA
              const count = Array.isArray(c.items) ? c.items.length : 0
              return (
                <Link key={c.id} href={`/gremio/cotizaciones/${c.id}`} className="surface rounded-2xl p-4 flex items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-semibold truncate" style={{ color: 'var(--color-text)' }}>
                        {c.clienteNombre}
                      </p>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${st.color}`}>{st.label}</span>
                      {c.pedido && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-500/10 text-purple-400">
                          Pedido #{String(c.pedido.number).padStart(3, '0')}
                        </span>
                      )}
                    </div>
                    <p className="text-xs mt-0.5" style={{ color: 'var(--color-text-subtle)' }}>
                      COT-{String(c.number).padStart(4, '0')}
                      {c.clienteLocalidad ? ` · ${c.clienteLocalidad}` : ''}
                      {` · ${count} ítem${count !== 1 ? 's' : ''} · ${formatDate(c.createdAt)}`}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-sm font-bold" style={{ color: 'var(--color-primary)' }}>
                      {formatMoneyExact(c.totalCliente, c.currency)}
                    </p>
                  </div>
                  <ChevronRight size={16} className="shrink-0" style={{ color: 'var(--color-text-subtle)' }} />
                </Link>
              )
            })}
          </div>
        )
      ) : loadingCli ? (
        <p className="text-sm text-center py-10" style={{ color: 'var(--color-text-muted)' }}>Cargando...</p>
      ) : filteredCli.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <Users size={28} className="mb-3 opacity-30" style={{ color: 'var(--color-text-muted)' }} />
          <p className="text-sm font-medium" style={{ color: 'var(--color-text-muted)' }}>
            {q ? 'Sin coincidencias' : 'Todavía no cargaste clientes'}
          </p>
          <Button size="sm" className="mt-3" onClick={openNewCliente}>
            <Plus size={14} className="mr-1" /> Cargar cliente
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          {filteredCli.map((c) => (
            <div key={c.id} className="surface rounded-2xl p-4 flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>{c.nombre}</p>
                {c.contacto && (
                  <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>Contacto: {c.contacto}</p>
                )}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" style={{ color: 'var(--color-text-subtle)' }}>
                  {c.localidad && <span className="flex items-center gap-1"><MapPin size={11} /> {c.localidad}</span>}
                  {c.telefono && <span className="flex items-center gap-1"><Phone size={11} /> {c.telefono}</span>}
                  {c.email && <span className="flex items-center gap-1"><Mail size={11} /> {c.email}</span>}
                </div>
                <p className="text-[11px] pt-0.5" style={{ color: 'var(--color-text-subtle)' }}>
                  {c._count.cotizaciones} cotizaci{c._count.cotizaciones === 1 ? 'ón' : 'ones'} · {c._count.pedidos} pedido{c._count.pedidos === 1 ? '' : 's'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => openEditCliente(c)}
                className="p-2 rounded-lg hover:bg-[var(--color-surface-raised)] shrink-0"
                style={{ color: 'var(--color-text-subtle)' }}
                title="Editar cliente"
              >
                <Pencil size={15} />
              </button>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={clienteModalOpen}
        onClose={() => setClienteModalOpen(false)}
        title={editingCliente ? 'Editar cliente' : 'Nuevo cliente'}
      >
        <div className="space-y-3">
          <Input
            label="Empresa o nombre del cliente *"
            value={form.nombre}
            onChange={(e) => setForm((f) => ({ ...f, nombre: e.target.value }))}
            placeholder="Ej. Agropecuaria La Pampa SRL"
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Persona de contacto"
              value={form.contacto}
              onChange={(e) => setForm((f) => ({ ...f, contacto: e.target.value }))}
            />
            <Input
              label="Localidad / Ciudad"
              value={form.localidad}
              onChange={(e) => setForm((f) => ({ ...f, localidad: e.target.value }))}
            />
            <Input
              label="Teléfono / WhatsApp"
              value={form.telefono}
              onChange={(e) => setForm((f) => ({ ...f, telefono: e.target.value }))}
            />
            <Input
              label="Email"
              type="email"
              value={form.email}
              onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
            />
            <Input
              label="CUIT"
              value={form.cuit}
              onChange={(e) => setForm((f) => ({ ...f, cuit: e.target.value }))}
            />
          </div>
          <Input
            label="Notas"
            value={form.notas}
            onChange={(e) => setForm((f) => ({ ...f, notas: e.target.value }))}
            placeholder="Dirección, referencias de obra, etc."
          />
        </div>
        <ModalFooter>
          <Button variant="secondary" onClick={() => setClienteModalOpen(false)}>Cancelar</Button>
          <Button onClick={handleSaveCliente} loading={saving}>Guardar</Button>
        </ModalFooter>
      </Modal>
    </div>
  )
}
