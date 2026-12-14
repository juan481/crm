'use client'

import { useState, useRef } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { motion, AnimatePresence } from 'framer-motion'
import {
  ArrowLeft, Edit, Trash2, Building2, MapPin, Globe,
  Briefcase, Plus, Mail, UserCircle2, UserCheck, UserX, MessageCircle, Phone, PhoneCall,
  Send, X, CheckSquare, DollarSign, Calculator, BookOpen,
} from 'lucide-react'
import { CuentaCorrienteModal } from '@/components/invoices/cuenta-corriente'
import { Select } from '@/components/ui/select'
import { formatCurrency } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { EmpresaForm } from '@/components/directorio/empresa-form'
import { ContactoForm } from '@/components/directorio/contacto-form'
import { EmpresaNotas, type EmpresaNotasHandle } from '@/components/directorio/empresa-notas'
import { EmpresaCotizaciones } from '@/components/directorio/empresa-cotizaciones'
import { ServicioForm } from '@/components/servicios/servicio-form'
import { AbonoDebitoBoton } from '@/components/servicios/abono-debito-boton'
import { PortalAccesoCard } from '@/components/empresas/portal-acceso-card'
import { EstadoYAlertaPanel, EstadoComercialBadge } from '@/components/empresas/estado-comercial'
import { EmpresaSeguimiento } from '@/components/empresas/empresa-seguimiento'
import { ESTADO_LABEL, montoVigente } from '@/lib/servicios-recurrentes'
import { argentinaDayKey } from '@/lib/timezone'
import { useAuthStore } from '@/store/auth-store'
import { useModuleAccess } from '@/hooks/use-module-access'
import type { DirectorioContacto, Empresa, ServicioRecurrente } from '@/types'
import toast from 'react-hot-toast'

export default function EmpresaDetailPage() {
  const { id }   = useParams<{ id: string }>()
  const router   = useRouter()
  const qc       = useQueryClient()
  const { user } = useAuthStore()

  const notasRef = useRef<EmpresaNotasHandle>(null)
  const [editOpen,          setEditOpen]          = useState(false)
  const [addContactoOpen,   setAddContactoOpen]   = useState(false)
  const [editingContacto,   setEditingContacto]   = useState<DirectorioContacto | null>(null)
  const [deleteOpen,        setDeleteOpen]        = useState(false)
  const [deleteContactoId,  setDeleteContactoId]  = useState<string | null>(null)
  const [deleting,          setDeleting]          = useState(false)
  const [togglingCliente,   setTogglingCliente]   = useState(false)
  const [savingBilling,     setSavingBilling]     = useState(false)
  const [servicioFormOpen,  setServicioFormOpen]  = useState(false)
  const [editingServicio,   setEditingServicio]   = useState<ServicioRecurrente | null>(null)
  const [deleteServicioId,  setDeleteServicioId]  = useState<string | null>(null)

  // Email selectivo
  const [selectedContactIds, setSelectedContactIds] = useState<Set<string>>(new Set())
  const [emailModalOpen,     setEmailModalOpen]     = useState(false)
  const [emailSubject,       setEmailSubject]       = useState('')
  const [emailBody,          setEmailBody]          = useState('')
  const [sendingEmail,       setSendingEmail]       = useState(false)

  const canManage = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN'
  // hasEmpresasModule: un Técnico al que un Super Admin le prendió el módulo
  // "Empresas"/"Clientes" en Permisos tiene que poder vender de verdad acá
  // (editar, marcar cliente, cotizar, agregar contacto) — no sólo mirar la
  // ficha. Pedido de Abba, 2026-10-02 ("que los de IT vendan"). Eliminar
  // sigue siendo sólo Admin+ (ver canManage más abajo).
  const hasEmpresasModule = useModuleAccess('empresas')
  const hasClientesModule = useModuleAccess('clientes')
  const canSell   = canManage || user?.role === 'SELLER' || hasEmpresasModule === true || hasClientesModule === true
  // Cuenta corriente (pagos parciales, Abba 2026-11) — mismo piso que la
  // pantalla de Facturación (ver canManage en facturas/page.tsx); la API
  // igual lo valida con puedeVerFacturacion.
  const hasFacturasModule = useModuleAccess('facturas')
  const canVerCuenta = canManage || user?.role === 'ADMINISTRATIVO' || hasFacturasModule === true
  const [cuentaOpen, setCuentaOpen] = useState(false)

  const { data, isLoading } = useQuery({
    queryKey: ['empresa', id],
    queryFn: async () => {
      const res = await fetch(`/api/empresas/${id}`)
      if (!res.ok) throw new Error('No encontrada')
      return res.json().then((j: { data: Empresa }) => j.data)
    },
  })

  const empresa: Empresa | undefined = data

  const handleToggleCliente = async () => {
    if (!empresa) return
    setTogglingCliente(true)
    try {
      const res = await fetch(`/api/empresas/${id}`, {
        method:  'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name:      empresa.name,
          activity:  empresa.activity,
          address:   empresa.address,
          city:      empresa.city,
          province:  empresa.province,
          country:   empresa.country,
          website:   empresa.website,
          isCliente: !empresa.isCliente,
        }),
      })
      if (res.ok) {
        toast.success(empresa.isCliente ? 'Empresa desmarcada como cliente' : '¡Empresa marcada como cliente!')
        qc.invalidateQueries({ queryKey: ['empresa', id] })
        qc.invalidateQueries({ queryKey: ['empresas'] })
        qc.invalidateQueries({ queryKey: ['empresas-clientes'] })
      } else {
        const j = await res.json()
        toast.error(j.error)
      }
    } catch { toast.error('Error de conexión') }
    finally { setTogglingCliente(false) }
  }

  const handleSaveBilling = async (monthlyAmount: string, billingCurrency: string) => {
    if (!empresa) return
    setSavingBilling(true)
    try {
      const res = await fetch(`/api/empresas/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: empresa.name,
          activity: empresa.activity,
          address: empresa.address,
          city: empresa.city,
          province: empresa.province,
          country: empresa.country,
          website: empresa.website,
          monthlyAmount: monthlyAmount === '' ? null : Number(monthlyAmount),
          billingCurrency,
        }),
      })
      if (!res.ok) { const j = await res.json(); toast.error(j.error); return }
      toast.success('Facturación recurrente actualizada')
      qc.invalidateQueries({ queryKey: ['empresa', id] })
    } catch { toast.error('Error de conexión') }
    finally { setSavingBilling(false) }
  }

  const handleDeleteServicio = async () => {
    if (!deleteServicioId) return
    try {
      const res = await fetch(`/api/servicios-recurrentes/${deleteServicioId}`, { method: 'DELETE' })
      const j = await res.json()
      if (!res.ok) { toast.error(j.error || 'No se pudo borrar'); return }
      toast.success('Servicio borrado')
      setDeleteServicioId(null)
      qc.invalidateQueries({ queryKey: ['empresa', id] })
    } catch { toast.error('Error de conexión') }
  }

  const handleDeleteEmpresa = async () => {
    setDeleting(true)
    try {
      const res = await fetch(`/api/empresas/${id}`, { method: 'DELETE' })
      const j = await res.json()
      if (res.ok) {
        // pending: true = quedó como pedido de baja (maker-checker) — la
        // empresa sigue existiendo, no se navega afuera de la ficha.
        if (j.pending) { toast(j.message, { icon: '⏳' }) }
        else { toast.success(j.message); qc.invalidateQueries({ queryKey: ['empresas'] }); router.push('/empresas') }
      } else {
        toast.error(j.error)
      }
    } catch { toast.error('Error de conexión') }
    finally { setDeleting(false); setDeleteOpen(false) }
  }

  const handleDeleteContacto = async () => {
    if (!deleteContactoId) return
    setDeleting(true)
    try {
      const res = await fetch(`/api/contactos/${deleteContactoId}`, { method: 'DELETE' })
      const j = await res.json()
      if (res.ok) {
        if (j.pending) { toast(j.message, { icon: '⏳' }) }
        else { toast.success(j.message); qc.invalidateQueries({ queryKey: ['empresa', id] }) }
      } else {
        toast.error(j.error)
      }
    } catch { toast.error('Error de conexión') }
    finally { setDeleting(false); setDeleteContactoId(null) }
  }

  const toggleContact = (contactId: string) => {
    setSelectedContactIds(prev => {
      const next = new Set(prev)
      if (next.has(contactId)) next.delete(contactId)
      else next.add(contactId)
      return next
    })
  }

  const clearSelection = () => setSelectedContactIds(new Set())

  const openEmailModal = () => {
    setEmailSubject('')
    setEmailBody('')
    setEmailModalOpen(true)
  }

  const handleSendEmail = async () => {
    if (!emailSubject.trim()) { toast.error('El asunto es requerido'); return }
    if (!emailBody.trim())    { toast.error('El mensaje es requerido'); return }

    setSendingEmail(true)
    try {
      const res  = await fetch(`/api/empresas/${id}/send-email`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contactIds: Array.from(selectedContactIds),
          subject:    emailSubject.trim(),
          body:       emailBody.trim(),
        }),
      })
      const json = await res.json()
      if (!res.ok) { toast.error(json.error ?? 'Error al enviar'); return }

      if (json.sent > 0) toast.success(`Email enviado a ${json.sent} contacto${json.sent !== 1 ? 's' : ''}`)
      if (json.failed?.length > 0) toast.error(`Fallaron: ${json.failed.join(', ')}`)
      if (json.skipped?.length > 0) toast(`Dados de baja, no se les envió: ${json.skipped.join(', ')}`, { icon: '⚠️' })

      setEmailModalOpen(false)
      clearSelection()
      qc.invalidateQueries({ queryKey: ['empresa-notas', id] })
    } catch { toast.error('Error de conexión') }
    finally { setSendingEmail(false) }
  }

  // Contacts with email (only those can be selected)
  const emailableContacts = (empresa?.contactos ?? []).filter((c: DirectorioContacto) => c.email)
  const selectedCount     = selectedContactIds.size
  const selectedWithEmail = Array.from(selectedContactIds)
    .map(cid => emailableContacts.find((c: DirectorioContacto) => c.id === cid))
    .filter(Boolean) as DirectorioContacto[]

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="h-8 w-48 rounded animate-pulse" style={{ background: 'var(--color-border)' }} />
        <div className="h-40 rounded-2xl animate-pulse" style={{ background: 'var(--color-border)' }} />
      </div>
    )
  }

  if (!empresa) {
    return (
      <div className="text-center py-20" style={{ color: 'var(--color-text-muted)' }}>
        Empresa no encontrada.
        <Button variant="ghost" className="ml-2" onClick={() => router.push('/empresas')}>Volver</Button>
      </div>
    )
  }

  return (
    <div className="space-y-6 pb-28">
      {/* Header */}
      <div className="flex items-center gap-4 flex-wrap justify-between">
        <button
          onClick={() => router.push('/empresas')}
          className="flex items-center gap-2 text-sm transition-colors hover:opacity-80"
          style={{ color: 'var(--color-text-muted)' }}
        >
          <ArrowLeft size={15} /> Empresas
        </button>
        <div className="flex gap-2 flex-wrap justify-end">
        {canVerCuenta && (
          <Button variant="outline" onClick={() => setCuentaOpen(true)}>
            <BookOpen size={14} /> Cuenta corriente
          </Button>
        )}
        {(canManage || canSell) && (
          <div className="flex gap-2 flex-wrap">
            <Button
              variant={empresa?.isCliente ? 'outline' : 'secondary'}
              onClick={handleToggleCliente}
              disabled={togglingCliente}
            >
              {empresa?.isCliente
                ? <><UserX size={14} /> Quitar cliente</>
                : <><UserCheck size={14} /> Marcar como cliente</>}
            </Button>
            <Link
              href={`/cotizador?empresaId=${id}`}
              className="inline-flex items-center gap-1.5 text-sm font-medium px-3 py-2 rounded-xl gradient-bg text-white hover:opacity-90 transition-opacity"
            >
              <Calculator size={14} /> Cotizar
            </Link>
            <Button variant="outline" onClick={() => setEditOpen(true)}>
              <Edit size={14} /> Editar
            </Button>
            {canManage && (
              <Button variant="danger" onClick={() => setDeleteOpen(true)}>
                <Trash2 size={14} /> Eliminar
              </Button>
            )}
          </div>
        )}
        </div>
      </div>
      {cuentaOpen && <CuentaCorrienteModal empresaId={id} onClose={() => setCuentaOpen(false)} />}

      {/* Estado comercial (semáforo), alerta interna y todo lo relacionado — Abba, dic. 2026 */}
      <EstadoYAlertaPanel empresa={empresa} canEdit={canSell} />

      {/* Oportunidades, tickets y tareas — lo que antes estaba en la ficha de Cliente */}
      <EmpresaSeguimiento empresaId={id} />

      {/* Empresa info card */}
      <div className="rounded-2xl p-6" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
        <div className="flex items-start gap-4">
          <div className="w-14 h-14 rounded-xl flex items-center justify-center shrink-0"
            style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)' }}>
            <Building2 size={26} style={{ color: 'var(--color-primary)' }} />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <h1 className="text-xl font-bold" style={{ color: 'var(--color-text)' }}>{empresa.name}</h1>
              {empresa.isCliente && (
                <span className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full"
                  style={{ background: 'var(--color-primary)', color: '#fff' }}>
                  <UserCheck size={11} /> Cliente
                </span>
              )}
              <EstadoComercialBadge estado={empresa.estadoEfectivo} manual={!!empresa.estadoComercial} />
            </div>
            {empresa.activity && (
              <p className="text-sm flex items-center gap-1.5 mb-3" style={{ color: 'var(--color-text-muted)' }}>
                <Briefcase size={13} /> {empresa.activity}
              </p>
            )}
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm" style={{ color: 'var(--color-text-muted)' }}>
              {(empresa.city || empresa.province || empresa.country) && (
                <span className="flex items-center gap-1.5">
                  <MapPin size={13} />
                  {[empresa.city, empresa.province, empresa.country].filter(Boolean).join(', ')}
                </span>
              )}
              {empresa.address && (
                <span className="flex items-center gap-1.5">
                  <MapPin size={13} /> {empresa.address}
                </span>
              )}
              {empresa.website && (
                <a
                  href={empresa.website.startsWith('http') ? empresa.website : `https://${empresa.website}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1.5 hover:underline"
                  style={{ color: 'var(--color-primary)' }}
                >
                  <Globe size={13} /> {empresa.website.replace(/^https?:\/\//, '')}
                </a>
              )}
            </div>
            {(empresa.cuit || empresa.condicionIva || empresa.formaPagoHabitual || empresa.owner) && (
              <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs mt-2" style={{ color: 'var(--color-text-subtle)' }}>
                {empresa.cuit && <span>CUIT: <span style={{ color: 'var(--color-text-muted)' }}>{empresa.cuit}</span></span>}
                {empresa.condicionIva && <span>IVA: <span style={{ color: 'var(--color-text-muted)' }}>{empresa.condicionIva}</span></span>}
                {empresa.formaPagoHabitual && <span>Pago habitual: <span style={{ color: 'var(--color-text-muted)' }}>{empresa.formaPagoHabitual}</span></span>}
                {empresa.owner && <span>Vendedor: <span style={{ color: 'var(--color-text-muted)' }}>{empresa.owner.name}</span></span>}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Servicios recurrentes / abonos (only relevant once marked as cliente) */}
      {empresa.isCliente && (() => {
        const abonos = empresa.serviciosRecurrentes ?? []
        // "Usa abonos" = tiene al menos uno vigente (no de baja). En ese caso
        // el monto mensual rápido queda inhabilitado (la facturación va por
        // los abonos, para no duplicar). Los de baja se muestran igual, como historia.
        const usaAbonos = abonos.some((a) => a.estado !== 'BAJA')
        const tieneAbonos = abonos.length > 0
        return (
          <div className="rounded-2xl p-5" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <DollarSign size={15} style={{ color: 'var(--color-text-muted)' }} />
                <p className="text-xs font-semibold uppercase tracking-widest" style={{ color: 'var(--color-text-subtle)' }}>
                  Servicios recurrentes
                </p>
              </div>
              {canManage && (
                <button
                  onClick={() => { setEditingServicio(null); setServicioFormOpen(true) }}
                  className="flex items-center gap-1 text-xs font-medium px-2 py-1 rounded-lg text-[var(--color-primary)] hover:bg-[var(--color-primary)]/10"
                >
                  <Plus size={13} /> Agregar
                </button>
              )}
            </div>

            {tieneAbonos ? (
              <div className="space-y-2">
                {abonos.map((s) => (
                  <div key={s.id} className="flex items-center gap-3 rounded-xl px-3 py-2.5 group" style={{ border: '1px solid var(--color-border)' }}>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate" style={{ color: 'var(--color-text)' }}>
                        {s.nombre}
                        {s.numeroAbonado && <span className="ml-2 text-[10px] font-mono" style={{ color: 'var(--color-text-muted)' }} title="N° de abonado (Ultra)">#{s.numeroAbonado}</span>}
                        {s.dealer && <span className="ml-2 text-[10px] font-mono" style={{ color: 'var(--color-text-muted)' }} title={s.modulos?.length ? `Módulos: ${s.modulos.join(', ')}` : 'Código de Dealer'}>Dealer {s.dealer}</span>}
                        {s.incluyeMonitoreo && <span className="ml-2 text-[10px] text-emerald-500">monitoreo</span>}
                        {s.estado !== 'ACTIVO' && <span className="ml-2 text-[10px] text-[var(--color-text-subtle)]">({ESTADO_LABEL[s.estado] ?? s.estado})</span>}
                      </p>
                      <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                        {formatCurrency(s.monto, s.moneda)} · {s.cicloLabel ?? s.ciclo}
                        {s.contratoFin ? ` · hasta ${new Date(s.contratoFin).toLocaleDateString('es-AR')}` : ''}
                        {s.canalIngreso && s.canalIngreso !== 'CRM' ? ` · ${s.canalIngreso}` : ''}
                      </p>
                      {(() => {
                        // Promoción / primer cobro / aumento programado (Abba, dic. 2026)
                        const v = montoVigente(s as any, new Date(`${argentinaDayKey()}T00:00:00.000Z`))
                        if (v.motivo === 'BASE' && !(s.tramos?.length)) return null
                        const proximo = (s.tramos ?? []).find(t => t.desde.slice(0, 7) > argentinaDayKey().slice(0, 7))
                        return (
                          <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                            Este mes: <strong style={{ color: 'var(--color-text)' }}>{v.monto > 0 ? formatCurrency(v.monto, s.moneda) : 'no se factura'}</strong> · {v.detalle}
                            {proximo && <> · aumento a {formatCurrency(proximo.monto, s.moneda)} desde {new Date(proximo.desde).toLocaleDateString('es-AR', { month: 'short', year: 'numeric', timeZone: 'UTC' })}</>}
                          </p>
                        )
                      })()}
                      {s.estado !== 'BAJA' && (
                        <AbonoDebitoBoton
                          abonoId={s.id}
                          subStatus={s.subStatus ?? null}
                          subAuthUrl={s.subAuthUrl ?? null}
                          ciclo={s.ciclo}
                          canManage={canManage}
                          onChange={() => qc.invalidateQueries({ queryKey: ['empresa', id] })}
                        />
                      )}
                    </div>
                    {canManage && (
                      <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button onClick={() => { setEditingServicio(s); setServicioFormOpen(true) }}
                          className="p-1.5 rounded-lg text-[var(--color-text-subtle)] hover:text-[var(--color-primary)]" title="Editar">
                          <Edit size={13} />
                        </button>
                        <button onClick={() => setDeleteServicioId(s.id)}
                          className="p-1.5 rounded-lg text-[var(--color-text-subtle)] hover:text-red-400" title="Borrar">
                          <Trash2 size={13} />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs mb-3" style={{ color: 'var(--color-text-muted)' }}>
                Cargá acá los abonos que este cliente paga todos los meses (monitoreo, licencia, mantenimiento…).
                Las facturas se generan solas según el ciclo de cada uno.
              </p>
            )}

            {/* Monto mensual rápido — sólo se usa si NO hay abonos vigentes */}
            <div className="mt-4 pt-3" style={{ borderTop: '1px solid var(--color-border)' }}>
              <p className="text-[11px] mb-2" style={{ color: 'var(--color-text-subtle)' }}>
                {usaAbonos
                  ? 'Monto mensual rápido (ignorado: este cliente ya factura por los abonos de arriba).'
                  : 'O cargá un monto mensual rápido, sin abrir un abono completo.'}
              </p>
              <div className="grid grid-cols-[1fr_auto] gap-2 max-w-xs" key={`${empresa.monthlyAmount}-${empresa.billingCurrency}`}>
                <Input
                  type="number" min="0" step="0.01"
                  placeholder="0.00"
                  defaultValue={empresa.monthlyAmount ?? ''}
                  disabled={savingBilling || usaAbonos}
                  onBlur={(e) => {
                    if (Number(e.target.value || 0) !== (empresa.monthlyAmount ?? 0)) {
                      handleSaveBilling(e.target.value, empresa.billingCurrency)
                    }
                  }}
                />
                <Select
                  options={[{ value: 'USD', label: 'USD' }, { value: 'ARS', label: 'ARS' }, { value: 'EUR', label: 'EUR' }]}
                  defaultValue={empresa.billingCurrency}
                  disabled={savingBilling || usaAbonos}
                  onChange={(e) => handleSaveBilling(String(empresa.monthlyAmount ?? ''), e.target.value)}
                />
              </div>
            </div>
          </div>
        )
      })()}

      {empresa.isCliente && (
        <PortalAccesoCard
          empresaId={empresa.id}
          canManage={canManage}
          abonadosUltra={(empresa.serviciosRecurrentes ?? [])
            .filter((s) => s.estado !== 'BAJA' && s.numeroAbonado)
            .map((s) => s.numeroAbonado as string)}
        />
      )}

      {/* Activity / Notas section */}
      <div className="flex justify-end -mb-2">
        <button
          type="button"
          onClick={() => notasRef.current?.focusCall()}
          className="flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-lg transition-colors hover:opacity-80"
          style={{ background: 'rgba(16,185,129,0.12)', color: '#10b981' }}
          title="Registrar llamada"
        >
          <PhoneCall size={12} /> Registrar llamada
        </button>
      </div>
      <div id="notas" className="scroll-mt-4"><EmpresaNotas ref={notasRef} empresaId={id} empresaNombre={empresa.name} /></div>

      {/* Cotizaciones / historial */}
      <div id="cotizaciones" className="scroll-mt-4"><EmpresaCotizaciones empresaId={id} /></div>

      {/* Contactos section */}
      <div>
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <h2 className="text-base font-semibold" style={{ color: 'var(--color-text)' }}>
              Contactos
              <span className="ml-2 text-xs font-normal px-2 py-0.5 rounded-full"
                style={{ background: 'var(--color-surface-raised)', color: 'var(--color-text-muted)' }}>
                {empresa.contactos?.length ?? 0}
              </span>
            </h2>
            {selectedCount > 0 && (
              <span className="text-xs font-medium px-2 py-0.5 rounded-full flex items-center gap-1"
                style={{ background: 'var(--color-primary)', color: '#fff' }}>
                <CheckSquare size={11} /> {selectedCount} seleccionado{selectedCount !== 1 ? 's' : ''}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {selectedCount > 0 && canSell && (
              <Button size="sm" leftIcon={<Mail size={13} />} onClick={openEmailModal}>
                Enviar Email
              </Button>
            )}
            {(canManage || canSell) && (
              <Button size="sm" onClick={() => setAddContactoOpen(true)}>
                <Plus size={13} /> Agregar contacto
              </Button>
            )}
          </div>
        </div>

        <div className="rounded-2xl overflow-hidden" style={{ border: '1px solid var(--color-border)' }}>
          <table className="w-full text-sm">
            <thead>
              <tr style={{ background: 'var(--color-surface-raised)', borderBottom: '1px solid var(--color-border)' }}>
                {emailableContacts.length > 0 && canSell && (
                  <th className="px-3 py-3 w-10">
                    <input
                      type="checkbox"
                      className="rounded"
                      checked={selectedCount > 0 && emailableContacts.every((c: DirectorioContacto) => selectedContactIds.has(c.id))}
                      onChange={e => {
                        if (e.target.checked) setSelectedContactIds(new Set(emailableContacts.map((c: DirectorioContacto) => c.id)))
                        else clearSelection()
                      }}
                      title="Seleccionar todos"
                    />
                  </th>
                )}
                <th className="px-4 py-3 text-left font-semibold" style={{ color: 'var(--color-text-muted)' }}>Nombre</th>
                <th className="px-4 py-3 text-left font-semibold hidden sm:table-cell" style={{ color: 'var(--color-text-muted)' }}>Cargo</th>
                <th className="px-4 py-3 text-left font-semibold hidden md:table-cell" style={{ color: 'var(--color-text-muted)' }}>Mail</th>
                <th className="px-4 py-3 text-left font-semibold hidden lg:table-cell" style={{ color: 'var(--color-text-muted)' }}>Teléfono</th>
                {(canManage || canSell) && <th className="px-4 py-3" />}
              </tr>
            </thead>
            <tbody>
              {!empresa.contactos?.length ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center" style={{ color: 'var(--color-text-muted)' }}>
                    <UserCircle2 size={28} className="mx-auto mb-2 opacity-30" />
                    <p>No hay contactos vinculados aún</p>
                    <p className="text-xs mt-0.5">Podés agregar CEOs, dueños, técnicos, administrativos...</p>
                  </td>
                </tr>
              ) : (
                empresa.contactos.map((c: DirectorioContacto) => {
                  const isSelected = selectedContactIds.has(c.id)
                  const hasEmail   = !!c.email
                  return (
                    <tr key={c.id}
                      className={`transition-colors ${isSelected ? 'bg-[var(--color-primary)]/5' : 'hover:bg-[var(--color-surface-raised)]'}`}
                      style={{ borderBottom: '1px solid var(--color-border)' }}>
                      {emailableContacts.length > 0 && canSell && (
                        <td className="px-3 py-3">
                          {hasEmail ? (
                            <input
                              type="checkbox"
                              className="rounded cursor-pointer"
                              checked={isSelected}
                              onChange={() => toggleContact(c.id)}
                            />
                          ) : (
                            <span className="w-4 h-4 block" />
                          )}
                        </td>
                      )}
                      <td className="px-4 py-3">
                        <span className="font-medium" style={{ color: 'var(--color-text)' }}>
                          {c.firstName} {c.lastName}
                        </span>
                      </td>
                      <td className="px-4 py-3 hidden sm:table-cell" style={{ color: 'var(--color-text-muted)' }}>
                        {c.role ?? '—'}
                      </td>
                      <td className="px-4 py-3 hidden md:table-cell">
                        {c.email ? (
                          <a href={`mailto:${c.email}`} className="flex items-center gap-1.5 hover:underline"
                            style={{ color: 'var(--color-primary)' }}>
                            <Mail size={12} /> {c.email}
                          </a>
                        ) : <span style={{ color: 'var(--color-text-muted)' }}>—</span>}
                      </td>
                      <td className="px-4 py-3 hidden lg:table-cell">
                        {c.phone ? (
                          <div className="flex items-center gap-2">
                            <a href={`https://wa.me/${c.phone.replace(/\D/g, '')}`}
                              target="_blank" rel="noopener noreferrer"
                              className="flex items-center gap-1.5 hover:underline"
                              style={{ color: '#22c55e' }}>
                              <MessageCircle size={12} /> {c.phone}
                            </a>
                            <a href={`tel:${c.phone.replace(/\s+/g, '')}`}
                              className="p-1 rounded transition-colors hover:bg-[var(--color-surface-raised)]"
                              style={{ color: 'var(--color-text-muted)' }}
                              title="Llamar">
                              <Phone size={12} />
                            </a>
                          </div>
                        ) : <span style={{ color: 'var(--color-text-muted)' }}>—</span>}
                      </td>
                      {(canManage || canSell) && (
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end gap-1">
                            {/* Editar (ej. completar el mail que falta) — un
                                Vendedor lo necesita seguido para poder cotizar,
                                no hace falta ser Admin para esto. Eliminar sigue
                                siendo sólo Admin+. */}
                            <button
                              onClick={() => setEditingContacto(c)}
                              className="p-1.5 rounded-lg transition-colors hover:bg-[var(--color-primary)]/10 hover:text-[var(--color-primary)]"
                              style={{ color: 'var(--color-text-muted)' }}
                              title="Editar contacto"
                            >
                              <Edit size={13} />
                            </button>
                            {canManage && (
                              <button
                                onClick={() => setDeleteContactoId(c.id)}
                                className="p-1.5 rounded-lg transition-colors hover:bg-red-500/10 hover:text-red-400"
                                style={{ color: 'var(--color-text-muted)' }}
                                title="Eliminar contacto"
                              >
                                <Trash2 size={13} />
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>

        {emailableContacts.length > 0 && canSell && (
          <p className="text-xs mt-2" style={{ color: 'var(--color-text-subtle)' }}>
            Seleccioná contactos con email para enviarles un mensaje directo.
          </p>
        )}
      </div>

      {/* Floating selection bar */}
      <AnimatePresence>
        {selectedCount > 0 && (
          <motion.div
            initial={{ y: 100, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 100, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 380, damping: 38 }}
            className="fixed bottom-6 left-1/2 -translate-x-1/2 z-30 flex items-center gap-3 px-4 py-3 rounded-2xl shadow-xl"
            style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}
          >
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 gradient-bg rounded-full flex items-center justify-center text-xs font-bold text-white">{selectedCount}</span>
              <span className="text-sm font-medium" style={{ color: 'var(--color-text)' }}>
                contacto{selectedCount !== 1 ? 's' : ''} seleccionado{selectedCount !== 1 ? 's' : ''}
              </span>
            </div>
            <div className="w-px h-5" style={{ background: 'var(--color-border)' }} />
            <Button size="sm" leftIcon={<Mail size={13} />} onClick={openEmailModal}>
              Enviar Email
            </Button>
            <button onClick={clearSelection}
              className="p-1.5 rounded-lg hover:bg-[var(--color-surface-raised)] transition-colors"
              style={{ color: 'var(--color-text-muted)' }}>
              <X size={14} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modals */}
      <Modal open={editOpen} onClose={() => setEditOpen(false)} title="Editar empresa" size="md">
        <EmpresaForm
          empresa={empresa}
          onSuccess={() => {
            setEditOpen(false)
            qc.invalidateQueries({ queryKey: ['empresa', id] })
            qc.invalidateQueries({ queryKey: ['empresas'] })
          }}
        />
      </Modal>

      <Modal open={addContactoOpen} onClose={() => setAddContactoOpen(false)} title="Agregar contacto" size="md">
        <ContactoForm
          defaultEmpresaId={id}
          onSuccess={() => {
            setAddContactoOpen(false)
            qc.invalidateQueries({ queryKey: ['empresa', id] })
          }}
        />
      </Modal>

      <Modal open={!!editingContacto} onClose={() => setEditingContacto(null)} title="Editar contacto" size="md">
        {editingContacto && (
          <ContactoForm
            contacto={editingContacto}
            onSuccess={() => {
              setEditingContacto(null)
              qc.invalidateQueries({ queryKey: ['empresa', id] })
            }}
          />
        )}
      </Modal>

      <Modal open={deleteOpen} onClose={() => setDeleteOpen(false)} title="Eliminar empresa" size="sm">
        <p className="text-sm mb-4" style={{ color: 'var(--color-text-muted)' }}>
          ¿Eliminás <strong>{empresa.name}</strong>? Los contactos vinculados quedarán sin vínculo.
        </p>
        <div className="flex justify-end gap-3">
          <Button variant="outline" onClick={() => setDeleteOpen(false)}>Cancelar</Button>
          <Button variant="danger" onClick={handleDeleteEmpresa} disabled={deleting}>
            {deleting ? 'Eliminando...' : 'Eliminar'}
          </Button>
        </div>
      </Modal>

      <Modal open={!!deleteContactoId} onClose={() => setDeleteContactoId(null)} title="Eliminar contacto" size="sm">
        <p className="text-sm mb-4" style={{ color: 'var(--color-text-muted)' }}>
          ¿Confirmás la eliminación de este contacto?
        </p>
        <div className="flex justify-end gap-3">
          <Button variant="outline" onClick={() => setDeleteContactoId(null)}>Cancelar</Button>
          <Button variant="danger" onClick={handleDeleteContacto} disabled={deleting}>
            {deleting ? 'Eliminando...' : 'Eliminar'}
          </Button>
        </div>
      </Modal>

      {/* Servicio recurrente */}
      <ServicioForm
        open={servicioFormOpen}
        onClose={() => setServicioFormOpen(false)}
        onSaved={() => qc.invalidateQueries({ queryKey: ['empresa', id] })}
        servicio={editingServicio}
        empresaId={editingServicio ? undefined : id}
        empresaNombre={empresa?.name}
      />
      <Modal open={!!deleteServicioId} onClose={() => setDeleteServicioId(null)} title="Borrar servicio" size="sm">
        <p className="text-sm mb-4" style={{ color: 'var(--color-text-muted)' }}>
          ¿Borrar este servicio recurrente? Las facturas ya emitidas quedan intactas.
        </p>
        <div className="flex justify-end gap-3">
          <Button variant="outline" onClick={() => setDeleteServicioId(null)}>Cancelar</Button>
          <Button variant="danger" onClick={handleDeleteServicio}>Borrar</Button>
        </div>
      </Modal>

      {/* Email compose modal */}
      <Modal open={emailModalOpen} onClose={() => setEmailModalOpen(false)} title="Enviar Email" size="md">
        <div className="space-y-4">
          {/* Recipients */}
          <div>
            <label className="block text-xs font-medium mb-2" style={{ color: 'var(--color-text-muted)' }}>Para:</label>
            <div className="flex flex-wrap gap-2">
              {selectedWithEmail.map(c => (
                <span key={c.id} className="flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-full"
                  style={{ background: 'var(--color-primary)', color: '#fff' }}>
                  <Mail size={10} />
                  {c.firstName} {c.lastName}
                  <button onClick={() => toggleContact(c.id)} className="ml-0.5 opacity-70 hover:opacity-100">
                    <X size={10} />
                  </button>
                </span>
              ))}
              {selectedWithEmail.length === 0 && (
                <p className="text-xs" style={{ color: 'var(--color-text-subtle)' }}>Seleccioná al menos un contacto con email</p>
              )}
            </div>
          </div>

          <Input
            label="Asunto *"
            placeholder="Ej: Propuesta de mantenimiento preventivo"
            value={emailSubject}
            onChange={e => setEmailSubject(e.target.value)}
          />

          <div>
            <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--color-text-muted)' }}>Mensaje *</label>
            <textarea
              rows={7}
              placeholder={`Hola {nombre},\n\nEsperamos que estés muy bien.\n\n...`}
              value={emailBody}
              onChange={e => setEmailBody(e.target.value)}
              className="w-full rounded-xl border px-3 py-2.5 text-sm resize-none outline-none focus:ring-2 focus:ring-[var(--color-primary)]/30 focus:border-[var(--color-primary)] transition-all"
              style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
            />
            <p className="text-xs mt-1" style={{ color: 'var(--color-text-subtle)' }}>
              Usá <code className="px-1 rounded text-[11px]" style={{ background: 'var(--color-surface-raised)' }}>{'{nombre}'}</code> para personalizar con el nombre del contacto.
            </p>
          </div>

          <ModalFooter>
            <Button variant="ghost" onClick={() => setEmailModalOpen(false)}>Cancelar</Button>
            <Button
              leftIcon={<Send size={14} />}
              onClick={handleSendEmail}
              loading={sendingEmail}
              disabled={selectedWithEmail.length === 0 || !emailSubject.trim() || !emailBody.trim()}
            >
              Enviar a {selectedWithEmail.length} contacto{selectedWithEmail.length !== 1 ? 's' : ''}
            </Button>
          </ModalFooter>
        </div>
      </Modal>
    </div>
  )
}
