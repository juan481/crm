'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Bot, Copy, ShieldOff, ShieldCheck } from 'lucide-react'
import toast from 'react-hot-toast'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Modal, ModalFooter } from '@/components/ui/modal'

interface Conexion {
  id: string
  asistente: string
  createdAt: string
  lastUsedAt: string | null
  lastIp: string | null
  revokedAt: string | null
  revokedMotivo: string | null
  refreshExpiresAt: string
  user: { id: string; name: string; email: string }
}
interface Actividad {
  id: string; createdAt: string; asistente: string; herramienta: string
  tipo: string; ok: boolean; resumen: string | null; usuario: string
}
interface Datos {
  urlConector: string; habilitado: boolean; admin: boolean
  propias: Conexion[]; deOrg: Conexion[]; actividad: Actividad[]
}

const fecha = (s: string | null) => s ? new Date(s).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' }) : '—'

const TIPO: Record<string, { label: string; variant: 'info' | 'neutral' | 'success' | 'danger' | 'warning' }> = {
  lectura:      { label: 'Consulta', variant: 'neutral' },
  vista_previa: { label: 'Vista previa', variant: 'info' },
  escritura:    { label: 'Cambio', variant: 'success' },
  rechazo:      { label: 'Rechazado', variant: 'danger' },
  revocacion:   { label: 'Revocado', variant: 'warning' },
}

function estado(c: Conexion) {
  if (c.revokedAt) return <Badge variant="danger">Revocado</Badge>
  if (new Date(c.refreshExpiresAt) < new Date()) return <Badge variant="neutral">Vencido</Badge>
  return <Badge variant="success" dot>Activo</Badge>
}

function Tabla({ filas, mostrarUsuario, onRevocar }: { filas: Conexion[]; mostrarUsuario?: boolean; onRevocar: (c: Conexion) => void }) {
  if (!filas.length) return <p className="text-sm text-[var(--color-text-muted)] px-1">No hay asistentes conectados.</p>
  return (
    <div className="divide-y divide-[var(--color-border)]">
      {filas.map((c) => (
        <div key={c.id} className="flex items-center gap-3 py-3">
          <div className="w-9 h-9 rounded-xl bg-[var(--color-primary-light)] text-[var(--color-primary)] flex items-center justify-center shrink-0">
            <Bot size={18} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-medium text-[var(--color-text)] truncate">{c.asistente}</span>
              {estado(c)}
            </div>
            <p className="text-xs text-[var(--color-text-muted)] mt-0.5">
              {mostrarUsuario && <>{c.user.name} · </>}
              Conectado {fecha(c.createdAt)} · Último uso {fecha(c.lastUsedAt)}
              {c.revokedAt && <> · {c.revokedMotivo ?? 'Revocado'} ({fecha(c.revokedAt)})</>}
            </p>
          </div>
          {!c.revokedAt && new Date(c.refreshExpiresAt) > new Date() && (
            <Button size="sm" variant="outline" onClick={() => onRevocar(c)}>
              <ShieldOff size={14} /> Revocar
            </Button>
          )}
        </div>
      ))}
    </div>
  )
}

export default function AsistentesIaPage() {
  const qc = useQueryClient()
  const [aRevocar, setARevocar] = useState<Conexion | null>(null)
  const [revocando, setRevocando] = useState(false)

  const { data, isLoading } = useQuery<Datos>({
    queryKey: ['asistentes-ia'],
    queryFn: async () => {
      const r = await fetch('/api/asistentes-ia')
      if (!r.ok) throw new Error('No se pudo cargar')
      return r.json()
    },
  })

  const revocar = async () => {
    if (!aRevocar) return
    setRevocando(true)
    try {
      const r = await fetch(`/api/asistentes-ia/${aRevocar.id}/revocar`, { method: 'POST' })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) { toast.error(j.error ?? 'No se pudo revocar'); return }
      toast.success('Acceso revocado')
      setARevocar(null)
      qc.invalidateQueries({ queryKey: ['asistentes-ia'] })
    } catch {
      toast.error('Error de conexión')
    } finally {
      setRevocando(false)
    }
  }

  const copiar = () => {
    if (!data) return
    navigator.clipboard.writeText(data.urlConector).then(() => toast.success('URL copiada'), () => {})
  }

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <Link href="/mi-perfil" className="inline-flex items-center gap-1 text-xs text-[var(--color-text-muted)] hover:text-[var(--color-text)] mb-2">
          <ArrowLeft size={14} /> Mi perfil
        </Link>
        <h1 className="text-2xl font-bold text-[var(--color-text)]">Asistentes IA</h1>
        <p className="text-sm text-[var(--color-text-muted)] mt-0.5">
          Usá el CRM desde Claude, ChatGPT o Gemini. El asistente trabaja con tu usuario y tus permisos, pide confirmación antes de cargar o cambiar algo y nunca borra.
        </p>
      </div>

      <div className="surface rounded-2xl p-6 space-y-3">
        <div className="flex items-center gap-2">
          <ShieldCheck size={18} className="text-[var(--color-primary)]" />
          <h2 className="font-semibold text-[var(--color-text)]">Cómo conectar</h2>
          {data && !data.habilitado && <Badge variant="warning">Pausado</Badge>}
        </div>
        <p className="text-sm text-[var(--color-text-muted)]">
          En tu asistente, agregá un <b>conector personalizado</b> (o servidor MCP remoto) con esta URL. Te va a traer a esta página para que inicies sesión y apruebes.
        </p>
        <div className="flex items-center gap-2">
          <code className="flex-1 min-w-0 truncate rounded-lg bg-[var(--color-surface-2,#f1f5f9)] border border-[var(--color-border)] px-3 py-2 text-sm">
            {data?.urlConector ?? '…'}
          </code>
          <Button size="sm" variant="secondary" onClick={copiar} disabled={!data}><Copy size={14} /> Copiar</Button>
        </div>
        <ul className="text-xs text-[var(--color-text-muted)] list-disc pl-5 space-y-1">
          <li><b>Claude</b>: Configuración → Conectores → Agregar conector personalizado.</li>
          <li><b>ChatGPT</b>: Configuración → Aplicaciones y conectores → Modo desarrollador → Crear.</li>
          <li><b>Gemini</b>: donde tu plan permita agregar servidores MCP remotos (por ejemplo Gemini CLI o Gemini Enterprise).</li>
        </ul>
      </div>

      <div className="surface rounded-2xl p-6">
        <h2 className="font-semibold text-[var(--color-text)] mb-2">Tus asistentes</h2>
        {isLoading ? <p className="text-sm text-[var(--color-text-muted)]">Cargando…</p> : <Tabla filas={data?.propias ?? []} onRevocar={setARevocar} />}
      </div>

      {data?.admin && (
        <div className="surface rounded-2xl p-6">
          <h2 className="font-semibold text-[var(--color-text)] mb-2">Asistentes de tu equipo</h2>
          <Tabla filas={data.deOrg} mostrarUsuario onRevocar={setARevocar} />
        </div>
      )}

      <div className="surface rounded-2xl p-6">
        <h2 className="font-semibold text-[var(--color-text)] mb-1">Actividad reciente</h2>
        <p className="text-xs text-[var(--color-text-muted)] mb-3">
          {data?.admin ? 'Todo lo que hicieron los asistentes en esta organización.' : 'Lo que hicieron tus asistentes.'} Últimos 100 movimientos.
        </p>
        {!data?.actividad.length ? (
          <p className="text-sm text-[var(--color-text-muted)]">Sin actividad todavía.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-[var(--color-text-muted)]">
                  <th className="py-2 pr-3 font-medium">Cuándo</th>
                  {data.admin && <th className="py-2 pr-3 font-medium">Quién</th>}
                  <th className="py-2 pr-3 font-medium">Asistente</th>
                  <th className="py-2 pr-3 font-medium">Acción</th>
                  <th className="py-2 font-medium">Detalle</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {data.actividad.map((a) => (
                  <tr key={a.id} className="align-top">
                    <td className="py-2 pr-3 whitespace-nowrap text-xs">{fecha(a.createdAt)}</td>
                    {data.admin && <td className="py-2 pr-3 whitespace-nowrap">{a.usuario}</td>}
                    <td className="py-2 pr-3 whitespace-nowrap text-xs">{a.asistente}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">
                      <Badge variant={(a.tipo === 'escritura' && !a.ok) ? 'danger' : (TIPO[a.tipo]?.variant ?? 'neutral')}>
                        {(a.tipo === 'escritura' && !a.ok) ? 'Falló' : (TIPO[a.tipo]?.label ?? a.tipo)}
                      </Badge>
                      <span className="ml-2 text-xs text-[var(--color-text-muted)]">{a.herramienta}</span>
                    </td>
                    <td className="py-2 text-xs text-[var(--color-text-muted)]">{a.resumen ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal open={!!aRevocar} onClose={() => setARevocar(null)} title="Revocar acceso">
        <p className="text-sm text-[var(--color-text-muted)]">
          <b>{aRevocar?.asistente}</b>{aRevocar && aRevocar.user.name ? <> de {aRevocar.user.name}</> : null} deja de tener acceso al CRM ahora mismo. Para volver a usarlo hay que conectarlo de nuevo.
        </p>
        <ModalFooter>
          <Button variant="ghost" onClick={() => setARevocar(null)}>Cancelar</Button>
          <Button variant="danger" onClick={revocar} loading={revocando}>Revocar</Button>
        </ModalFooter>
      </Modal>
    </div>
  )
}
