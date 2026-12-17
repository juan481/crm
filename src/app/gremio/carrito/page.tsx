'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Minus, X, ShoppingCart, Boxes, TrendingDown, FileText, UserPlus, Wrench } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatMoneyExact } from '@/lib/utils'
import { computeQuoteTotals, sanitizeIvaPct, DEFAULT_IVA_PCT } from '@/lib/quote-totals'
import { useGremioCartStore } from '@/store/gremio-cart-store'
import toast from 'react-hot-toast'

interface GremioClienteRow {
  id: string
  nombre: string
  contacto: string | null
  telefono: string | null
  email: string | null
  localidad: string | null
}

interface CustomLine {
  id: string
  name: string
  unitPrice: string
  quantity: number
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

export default function GremioCarritoPage() {
  const router = useRouter()
  const qc = useQueryClient()
  const { items, setQuantity, removeItem, clear } = useGremioCartStore()

  // 'COTIZAR' (presupuestar a cliente final) | 'PEDIR' (confirmar pedido directo)
  const [mode, setMode] = useState<'COTIZAR' | 'PEDIR'>('COTIZAR')

  // Cliente del técnico
  const [clienteMode, setClienteMode] = useState<'EXISTENTE' | 'NUEVO'>('EXISTENTE')
  const [selectedClienteId, setSelectedClienteId] = useState('')
  const [nuevoCliente, setNuevoCliente] = useState({
    nombre: '',
    contacto: '',
    telefono: '',
    email: '',
    localidad: '',
    cuit: '',
  })

  // Configuración de cotización al cliente final
  const [basePriceMode, setBasePriceMode] = useState<'PUBLICO' | 'GREMIO'>('PUBLICO')
  const [margenPct, setMargenPct] = useState<string>('0')
  const [ivaDiscriminado, setIvaDiscriminado] = useState(true)
  const [validityDays, setValidityDays] = useState<string>('15')
  const [customLines, setCustomLines] = useState<CustomLine[]>([])
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)

  const { data: clientesData } = useQuery({
    queryKey: ['gremio-clientes'],
    queryFn: async () => {
      const res = await fetch('/api/gremio/clientes')
      if (!res.ok) return { data: [] }
      return res.json()
    },
    staleTime: 60_000,
  })
  const clientes: GremioClienteRow[] = clientesData?.data ?? []

  const list = Object.values(items)
  const totalGremio = list.reduce((s, i) => s + i.precioGremio * i.quantity, 0)
  const totalPublico = list.reduce((s, i) => s + i.precioPublico * i.quantity, 0)
  const ahorro = totalPublico - totalGremio
  const currency = list[0]?.currency ?? 'USD'

  const margenNum = Number.isFinite(Number(margenPct)) ? Math.max(-90, Math.min(500, Number(margenPct))) : 0
  const factor = 1 + margenNum / 100

  const quoteLines = [
    ...list.map((i) => {
      const base = basePriceMode === 'GREMIO' ? i.precioGremio : i.precioPublico
      return {
        price: round2(base * factor),
        quantity: i.quantity,
        ivaPct: i.ivaPct == null ? DEFAULT_IVA_PCT : sanitizeIvaPct(i.ivaPct),
      }
    }),
    ...customLines
      .filter((c) => c.name.trim() && Number(c.unitPrice) > 0)
      .map((c) => ({
        price: round2(Number(c.unitPrice)),
        quantity: Math.max(1, c.quantity || 1),
        ivaPct: DEFAULT_IVA_PCT,
      })),
  ]

  const quoteTotals = computeQuoteTotals(quoteLines, 0, ivaDiscriminado)
  const gananciaEstimada = round2(quoteTotals.neto - totalGremio)

  const addCustomLine = () => {
    setCustomLines((prev) => [
      ...prev,
      { id: `${Date.now()}-${prev.length}`, name: 'Instalación y mano de obra', unitPrice: '', quantity: 1 },
    ])
  }

  const updateCustomLine = (id: string, patch: Partial<CustomLine>) => {
    setCustomLines((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)))
  }

  const removeCustomLine = (id: string) => {
    setCustomLines((prev) => prev.filter((c) => c.id !== id))
  }

  const buildClientePayload = (required: boolean) => {
    const useNuevo = clienteMode === 'NUEVO' || clientes.length === 0
    if (!useNuevo) {
      if (!selectedClienteId) {
        if (required) {
          toast.error('Elegí un cliente o cargá uno nuevo')
          return null
        }
        return { gremioClienteId: null, nuevoCliente: null }
      }
      return { gremioClienteId: selectedClienteId, nuevoCliente: null }
    }
    if (!nuevoCliente.nombre.trim()) {
      if (required) {
        toast.error('Ingresá el nombre de la empresa o cliente')
        return null
      }
      return { gremioClienteId: null, nuevoCliente: null }
    }
    return { gremioClienteId: null, nuevoCliente }
  }

  const handleGenerarCotizacion = async () => {
    if (list.length === 0 && customLines.length === 0) return
    const cli = buildClientePayload(true)
    if (!cli) return

    setSaving(true)
    try {
      const res = await fetch('/api/gremio/cotizaciones', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...cli,
          items: list.map((i) => ({ productId: i.productId, quantity: i.quantity })),
          customItems: customLines
            .filter((c) => c.name.trim() && Number(c.unitPrice) > 0)
            .map((c) => ({ name: c.name.trim(), unitPrice: Number(c.unitPrice), quantity: c.quantity })),
          basePriceMode,
          margenPct: margenNum,
          ivaDiscriminado,
          validityDays: Number(validityDays) || 15,
          currency,
          notes,
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        toast.error(json.error ?? 'Error al generar la cotización')
        return
      }
      qc.invalidateQueries({ queryKey: ['gremio-clientes'] })
      qc.invalidateQueries({ queryKey: ['gremio-cotizaciones'] })
      clear()
      toast.success(`Cotización #${String(json.data.number).padStart(3, '0')} generada`)
      router.push(`/gremio/cotizaciones/${json.data.id}`)
    } catch {
      toast.error('Error de conexión')
    } finally {
      setSaving(false)
    }
  }

  const handleConfirmPedido = async () => {
    if (list.length === 0) return
    const cli = buildClientePayload(false)
    if (!cli) return

    setSaving(true)
    try {
      const res = await fetch('/api/gremio/pedidos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...cli,
          items: list.map((i) => ({ productId: i.productId, quantity: i.quantity })),
          notes,
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        toast.error(json.error ?? 'Error al confirmar el pedido')
        return
      }
      qc.invalidateQueries({ queryKey: ['gremio-clientes'] })
      qc.invalidateQueries({ queryKey: ['gremio-pedidos'] })
      clear()
      toast.success(`Pedido #${String(json.data.number).padStart(3, '0')} confirmado`)
      router.push(`/gremio/pedidos/${json.data.id}`)
    } catch {
      toast.error('Error de conexión')
    } finally {
      setSaving(false)
    }
  }

  if (list.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center">
        <ShoppingCart size={32} className="mb-3 opacity-30" style={{ color: 'var(--color-text-muted)' }} />
        <p className="text-sm font-medium" style={{ color: 'var(--color-text-muted)' }}>Tu carrito está vacío</p>
        <p className="text-xs mt-1" style={{ color: 'var(--color-text-subtle)' }}>
          Agregá productos desde el Catálogo para cotizar a un cliente o armar tu pedido
        </p>
      </div>
    )
  }

  const showNewClientForm = clienteMode === 'NUEVO' || clientes.length === 0

  return (
    <div className="space-y-4 max-w-3xl w-full mx-auto">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-bold" style={{ color: 'var(--color-text)' }}>Tu selección</h1>
        <span className="text-xs" style={{ color: 'var(--color-text-subtle)' }}>
          {list.length} producto{list.length !== 1 ? 's' : ''}
        </span>
      </div>

      {/* Selector de acción principal: Cotizar a mi cliente vs Hacer pedido */}
      <div
        className="grid grid-cols-2 gap-1 p-1 rounded-2xl"
        style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
      >
        <button
          type="button"
          onClick={() => setMode('COTIZAR')}
          className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl text-xs font-semibold transition-all ${
            mode === 'COTIZAR' ? 'gradient-bg text-white shadow-sm' : ''
          }`}
          style={mode !== 'COTIZAR' ? { color: 'var(--color-text-muted)' } : undefined}
        >
          <FileText size={14} /> Cotizar a cliente
        </button>
        <button
          type="button"
          onClick={() => setMode('PEDIR')}
          className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl text-xs font-semibold transition-all ${
            mode === 'PEDIR' ? 'gradient-bg text-white shadow-sm' : ''
          }`}
          style={mode !== 'PEDIR' ? { color: 'var(--color-text-muted)' } : undefined}
        >
          <ShoppingCart size={14} /> Hacer pedido
        </button>
      </div>

      {/* Productos del carrito */}
      <div className="space-y-2">
        {list.map((i) => {
          const base = basePriceMode === 'GREMIO' ? i.precioGremio : i.precioPublico
          const unitCliente = round2(base * factor)
          return (
            <div key={i.productId} className="surface rounded-2xl p-3 flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-[var(--color-surface-raised)] flex items-center justify-center shrink-0">
                <Boxes size={18} className="opacity-30" style={{ color: 'var(--color-text-muted)' }} />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate" style={{ color: 'var(--color-text)' }}>{i.name}</p>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                  <span className="text-emerald-500 font-semibold">
                    Gremio: {formatMoneyExact(i.precioGremio, i.currency)}
                  </span>
                  {mode === 'COTIZAR' && (
                    <span style={{ color: 'var(--color-text-subtle)' }}>
                      · Cliente: <b style={{ color: 'var(--color-text)' }}>{formatMoneyExact(unitCliente, i.currency)}</b>
                    </span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => (i.quantity <= 1 ? removeItem(i.productId) : setQuantity(i.productId, i.quantity - 1))}
                  className="w-7 h-7 rounded-lg flex items-center justify-center"
                  style={{ background: 'var(--color-surface-raised)', color: 'var(--color-text-muted)' }}
                >
                  <Minus size={12} />
                </button>
                <span className="w-6 text-center text-sm font-bold" style={{ color: 'var(--color-text)' }}>{i.quantity}</span>
                <button
                  type="button"
                  onClick={() => setQuantity(i.productId, i.quantity + 1)}
                  className="w-7 h-7 rounded-lg flex items-center justify-center gradient-bg text-white"
                >
                  <Plus size={12} />
                </button>
                <button
                  type="button"
                  onClick={() => removeItem(i.productId)}
                  className="ml-1 p-1 hover:text-red-400"
                  style={{ color: 'var(--color-text-subtle)' }}
                >
                  <X size={14} />
                </button>
              </div>
            </div>
          )
        })}
      </div>

      {/* Datos del Cliente (obligatorio al Cotizar, opcional al Pedir) */}
      <div className="surface rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
              {mode === 'COTIZAR' ? 'Cliente a cotizar *' : 'Cliente / Obra (opcional)'}
            </p>
            <p className="text-xs" style={{ color: 'var(--color-text-subtle)' }}>
              {mode === 'COTIZAR'
                ? 'Se guarda en tu cartera para armar el presupuesto PDF y WhatsApp'
                : 'Si el pedido es para un cliente puntual, podés dejarlo asociado'}
            </p>
          </div>
          {clientes.length > 0 && (
            <button
              type="button"
              onClick={() => setClienteMode((m) => (m === 'NUEVO' ? 'EXISTENTE' : 'NUEVO'))}
              className="flex items-center gap-1 text-xs font-semibold px-2.5 py-1.5 rounded-lg shrink-0"
              style={{ background: 'var(--color-surface-raised)', color: 'var(--color-primary)' }}
            >
              <UserPlus size={13} />
              {showNewClientForm ? 'Elegir guardado' : 'Cliente nuevo'}
            </button>
          )}
        </div>

        {!showNewClientForm ? (
          <select
            value={selectedClienteId}
            onChange={(e) => setSelectedClienteId(e.target.value)}
            className="w-full rounded-xl px-3 py-2.5 text-sm outline-none"
            style={{
              background: 'var(--color-surface-raised)',
              border: '1px solid var(--color-border)',
              color: 'var(--color-text)',
            }}
          >
            <option value="">{mode === 'COTIZAR' ? 'Seleccioná un cliente...' : 'Sin cliente específico (stock propio)'}</option>
            {clientes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nombre}{c.localidad ? ` (${c.localidad})` : ''}
              </option>
            ))}
          </select>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="sm:col-span-2">
              <Input
                placeholder="Empresa o nombre del cliente *"
                value={nuevoCliente.nombre}
                onChange={(e) => setNuevoCliente((s) => ({ ...s, nombre: e.target.value }))}
              />
            </div>
            <Input
              placeholder="Persona de contacto"
              value={nuevoCliente.contacto}
              onChange={(e) => setNuevoCliente((s) => ({ ...s, contacto: e.target.value }))}
            />
            <Input
              placeholder="Localidad / Ciudad (ej. General Pico)"
              value={nuevoCliente.localidad}
              onChange={(e) => setNuevoCliente((s) => ({ ...s, localidad: e.target.value }))}
            />
            <Input
              placeholder="Teléfono / WhatsApp"
              value={nuevoCliente.telefono}
              onChange={(e) => setNuevoCliente((s) => ({ ...s, telefono: e.target.value }))}
            />
            <Input
              placeholder="Email (opcional)"
              type="email"
              value={nuevoCliente.email}
              onChange={(e) => setNuevoCliente((s) => ({ ...s, email: e.target.value }))}
            />
          </div>
        )}
      </div>

      {/* Configuración exclusiva de Cotización */}
      {mode === 'COTIZAR' && (
        <div className="surface rounded-2xl p-4 space-y-3.5">
          <div>
            <p className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>Precio para tu cliente</p>
            <p className="text-xs" style={{ color: 'var(--color-text-subtle)' }}>
              En el PDF y WhatsApp sólo sale el precio final al cliente (nunca tu costo gremio).
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => { setBasePriceMode('PUBLICO'); setMargenPct('0') }}
              className="rounded-xl p-2.5 text-left text-xs border transition-all"
              style={{
                background: basePriceMode === 'PUBLICO' ? 'var(--color-surface-raised)' : 'transparent',
                borderColor: basePriceMode === 'PUBLICO' ? 'var(--color-primary)' : 'var(--color-border)',
                color: 'var(--color-text)',
              }}
            >
              <p className="font-semibold">Precio Público sugerido</p>
              <p className="text-[11px] mt-0.5" style={{ color: 'var(--color-text-subtle)' }}>Lista de venta al público</p>
            </button>
            <button
              type="button"
              onClick={() => { setBasePriceMode('GREMIO'); if (margenPct === '0') setMargenPct('30') }}
              className="rounded-xl p-2.5 text-left text-xs border transition-all"
              style={{
                background: basePriceMode === 'GREMIO' ? 'var(--color-surface-raised)' : 'transparent',
                borderColor: basePriceMode === 'GREMIO' ? 'var(--color-primary)' : 'var(--color-border)',
                color: 'var(--color-text)',
              }}
            >
              <p className="font-semibold">Mi costo Gremio + margen</p>
              <p className="text-[11px] mt-0.5" style={{ color: 'var(--color-text-subtle)' }}>Definís tu % de ganancia</p>
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-medium mb-1" style={{ color: 'var(--color-text-muted)' }}>
                {basePriceMode === 'GREMIO' ? 'Margen sobre Gremio (%)' : 'Ajuste sobre Público (%)'}
              </label>
              <Input
                type="number"
                step="1"
                value={margenPct}
                onChange={(e) => setMargenPct(e.target.value)}
                placeholder="0"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1" style={{ color: 'var(--color-text-muted)' }}>
                Validez (días)
              </label>
              <Input
                type="number"
                min={1}
                max={180}
                value={validityDays}
                onChange={(e) => setValidityDays(e.target.value)}
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs cursor-pointer select-none" style={{ color: 'var(--color-text)' }}>
            <input
              type="checkbox"
              checked={ivaDiscriminado}
              onChange={(e) => setIvaDiscriminado(e.target.checked)}
              className="rounded"
            />
            Discriminar y sumar IVA según cada producto
          </label>

          {/* Mano de obra / ítems propios del técnico */}
          <div className="pt-1 space-y-2 border-t" style={{ borderColor: 'var(--color-border)' }}>
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold flex items-center gap-1.5" style={{ color: 'var(--color-text)' }}>
                <Wrench size={13} /> Mano de obra / otros conceptos
              </span>
              <button
                type="button"
                onClick={addCustomLine}
                className="text-xs font-semibold"
                style={{ color: 'var(--color-primary)' }}
              >
                + Agregar
              </button>
            </div>
            {customLines.map((cl) => (
              <div key={cl.id} className="flex items-center gap-2">
                <Input
                  placeholder="Concepto (ej. Instalación)"
                  value={cl.name}
                  onChange={(e) => updateCustomLine(cl.id, { name: e.target.value })}
                  className="flex-1"
                />
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  placeholder={`Monto (${currency})`}
                  value={cl.unitPrice}
                  onChange={(e) => updateCustomLine(cl.id, { unitPrice: e.target.value })}
                  className="w-28"
                />
                <button
                  type="button"
                  onClick={() => removeCustomLine(cl.id)}
                  className="p-1.5 hover:text-red-400"
                  style={{ color: 'var(--color-text-subtle)' }}
                >
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <textarea
        className="w-full rounded-2xl px-4 py-3 text-sm resize-none outline-none"
        style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
        rows={2}
        placeholder={mode === 'COTIZAR' ? 'Notas o condiciones para el cliente (opcional)' : 'Notas para tu pedido (opcional)'}
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
      />

      {mode === 'COTIZAR' ? (
        <>
          <div className="surface rounded-2xl p-4 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span style={{ color: 'var(--color-text-muted)' }}>Tu costo Gremio en equipos (sin IVA)</span>
              <span style={{ color: 'var(--color-text-subtle)' }}>{formatMoneyExact(totalGremio, currency)}</span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span style={{ color: 'var(--color-text-muted)' }}>Subtotal neto al cliente</span>
              <span style={{ color: 'var(--color-text)' }}>{formatMoneyExact(quoteTotals.neto, currency)}</span>
            </div>
            {ivaDiscriminado && quoteTotals.ivaTotal > 0 && (
              <div className="flex items-center justify-between text-xs">
                <span style={{ color: 'var(--color-text-muted)' }}>IVA</span>
                <span style={{ color: 'var(--color-text-subtle)' }}>{formatMoneyExact(quoteTotals.ivaTotal, currency)}</span>
              </div>
            )}
            <div className="flex items-center justify-between pt-1 border-t" style={{ borderColor: 'var(--color-border)' }}>
              <span className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
                Total presupuesto {ivaDiscriminado ? '(IVA incl.)' : '(neto)'}
              </span>
              <span className="text-xl font-bold" style={{ color: 'var(--color-primary)' }}>
                {formatMoneyExact(quoteTotals.total, currency)}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs pt-1">
              <span style={{ color: 'var(--color-text-subtle)' }}>Tu margen neto estimado (uso interno)</span>
              <span className={`font-bold ${gananciaEstimada >= 0 ? 'text-emerald-500' : 'text-red-400'}`}>
                {formatMoneyExact(gananciaEstimada, currency)}
              </span>
            </div>
          </div>

          <Button className="w-full" onClick={handleGenerarCotizacion} loading={saving}>
            Generar cotización (PDF / WhatsApp)
          </Button>
        </>
      ) : (
        <>
          <div className="surface rounded-2xl p-4 space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span style={{ color: 'var(--color-text-muted)' }}>Precio público sugerido</span>
              <span className="line-through" style={{ color: 'var(--color-text-subtle)' }}>{formatMoneyExact(totalPublico, currency)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>Total Gremio (sin IVA)</span>
              <span className="text-xl font-bold text-emerald-500">{formatMoneyExact(totalGremio, currency)}</span>
            </div>
            {ahorro > 0 && (
              <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-500 pt-1">
                <TrendingDown size={13} /> Ahorrás {formatMoneyExact(ahorro, currency)} ({Math.round((ahorro / totalPublico) * 100)}%)
              </div>
            )}
          </div>

          <Button className="w-full" onClick={handleConfirmPedido} loading={saving}>
            Confirmar pedido
          </Button>
        </>
      )}
    </div>
  )
}
