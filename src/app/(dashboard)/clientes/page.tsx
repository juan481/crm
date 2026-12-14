'use client'

import { ESTADOS_COMERCIALES } from '@/lib/estado-comercial'
import { EstadoComercialBadge } from '@/components/empresas/estado-comercial'
import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Search, Building2, Users, Globe, MapPin, UserCheck, AlertTriangle } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Pagination } from '@/components/ui/table'
import { useAuthStore } from '@/store/auth-store'
import type { Empresa } from '@/types'

export default function ClientesPage() {
  const router = useRouter()
  const { user } = useAuthStore()
  const [searchInput, setSearchInput] = useState('')
  const [search,      setSearch]      = useState('')
  const [page,        setPage]        = useState(1)
  const [estado,      setEstado]      = useState('')

  useEffect(() => {
    const t = setTimeout(() => { setSearch(searchInput); setPage(1) }, 300)
    return () => clearTimeout(t)
  }, [searchInput])

  const { data, isLoading } = useQuery({
    queryKey: ['empresas-clientes', search, page, user?.role, estado],
    queryFn: async () => {
      const p = new URLSearchParams({ isCliente: 'true', page: String(page), limit: '20' })
      if (search.length >= 2) p.set('search', search)
      if (estado === 'ALERTA') p.set('conAlerta', '1')
      else if (estado) p.set('estadoComercial', estado)
      // Un Vendedor sólo ve su propia cartera acá — ADMIN/SUPER_ADMIN
      // siguen viendo todas (ver scope=cartera en api/empresas/route.ts).
      if (user?.role === 'SELLER') p.set('scope', 'cartera')
      const res = await fetch(`/api/empresas?${p}`)
      if (!res.ok) throw new Error('Error al cargar')
      return res.json()
    },
    staleTime: 30_000,
  })

  const clientes: Empresa[] = data?.data ?? []
  const total: number       = data?.total ?? 0
  const totalPages: number  = data?.totalPages ?? 1

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold" style={{ color: 'var(--color-text)' }}>Clientes</h1>
        <p className="text-sm mt-0.5" style={{ color: 'var(--color-text-muted)' }}>
          Empresas marcadas como cliente · {total} en total
        </p>
      </div>

      <div className="flex gap-3 flex-wrap items-center">
        <div className="max-w-sm flex-1 min-w-[220px]">
          <Input
            placeholder="Buscar cliente..."
            value={searchInput}
            onChange={e => setSearchInput(e.target.value)}
            leftIcon={<Search size={15} />}
          />
        </div>
        <label htmlFor="clientes-estado" className="sr-only">Filtrar por estado comercial</label>
        <select id="clientes-estado" value={estado} onChange={e => { setEstado(e.target.value); setPage(1) }}
          className="text-sm rounded-lg px-3 py-2 bg-[var(--color-surface)] border border-[var(--color-border-strong)] text-[var(--color-text)]">
          <option value="">Todos los estados</option>
          {ESTADOS_COMERCIALES.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
          <option value="ALERTA">Con alerta interna</option>
        </select>
      </div>

      {/* overflow-x-auto, no overflow-hidden — ver mismo comentario en
          empresas/page.tsx. */}
      <div className="rounded-2xl overflow-x-auto" style={{ border: '1px solid var(--color-border)' }}>
        <table className="w-full text-sm">
          <thead>
            <tr style={{ background: 'var(--color-surface-raised)', borderBottom: '1px solid var(--color-border)' }}>
              <th className="px-4 py-3 text-left font-semibold" style={{ color: 'var(--color-text-muted)' }}>Empresa</th>
              <th className="px-4 py-3 text-left font-semibold hidden md:table-cell" style={{ color: 'var(--color-text-muted)' }}>Actividad</th>
              <th className="px-4 py-3 text-left font-semibold hidden lg:table-cell" style={{ color: 'var(--color-text-muted)' }}>Localidad</th>
              <th className="px-4 py-3 text-left font-semibold hidden lg:table-cell" style={{ color: 'var(--color-text-muted)' }}>Web</th>
              <th className="px-4 py-3 text-center font-semibold" style={{ color: 'var(--color-text-muted)' }}>Contactos</th>
              <th className="px-4 py-3 text-left font-semibold hidden xl:table-cell" style={{ color: 'var(--color-text-muted)' }}>Cliente desde</th>
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              Array.from({ length: 5 }).map((_, i) => (
                <tr key={i} style={{ borderBottom: '1px solid var(--color-border)' }}>
                  {Array.from({ length: 6 }).map((_, j) => (
                    <td key={j} className="px-4 py-3">
                      <div className="h-4 rounded animate-pulse" style={{ background: 'var(--color-border)', width: j === 0 ? '60%' : '40%' }} />
                    </td>
                  ))}
                </tr>
              ))
            ) : clientes.length === 0 && total === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-16 text-center" style={{ color: 'var(--color-text-muted)' }}>
                  <UserCheck size={36} className="mx-auto mb-3 opacity-25" />
                  <p className="font-medium text-base">No hay clientes aún</p>
                  <p className="text-xs mt-1 mb-4 max-w-xs mx-auto">
                    Marcá una o varias empresas del directorio como cliente para que aparezcan acá.
                  </p>
                  <Button size="sm" onClick={() => router.push('/empresas')}>
                    <Building2 size={14} /> Ver empresas
                  </Button>
                </td>
              </tr>
            ) : clientes.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-16 text-center" style={{ color: 'var(--color-text-muted)' }}>
                  <Search size={36} className="mx-auto mb-3 opacity-25" />
                  <p className="font-medium text-base">Sin resultados</p>
                  <p className="text-xs mt-1">Probá con otra búsqueda</p>
                </td>
              </tr>
            ) : (
              clientes.map(e => (
                <tr
                  key={e.id}
                  className="cursor-pointer transition-colors hover:bg-[var(--color-surface-raised)]"
                  style={{ borderBottom: '1px solid var(--color-border)' }}
                  onClick={() => router.push(`/clientes/${e.id}`)}
                >
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                        style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)' }}>
                        <Building2 size={14} style={{ color: 'var(--color-primary)' }} />
                      </div>
                      <div className="min-w-0">
                        <span className="font-medium flex items-center gap-2 min-w-0" style={{ color: 'var(--color-text)' }}>
                          <span className="truncate">{e.name}</span>
                          <EstadoComercialBadge estado={e.estadoEfectivo} manual={!!e.estadoComercial} />
                          {e.alertaInterna && <AlertTriangle size={14} className="shrink-0" style={{ color: '#dc2626' }} aria-label={`Alerta interna: ${e.alertaInterna}`} />}
                        </span>
                        {(e.tipoCliente || e.condicionIva) && (
                          <span className="text-[11px]" style={{ color: 'var(--color-text-subtle)' }}>
                            {e.tipoCliente === 'CONSUMIDOR_FINAL' ? 'Consumidor final' : e.tipoCliente === 'EMPRESA' ? 'Empresa' : ''}
                            {e.tipoCliente && e.condicionIva ? ' · ' : ''}
                            {e.condicionIva ?? ''}
                          </span>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 hidden md:table-cell" style={{ color: 'var(--color-text-muted)' }}>{e.activity ?? '—'}</td>
                  <td className="px-4 py-3 hidden lg:table-cell" style={{ color: 'var(--color-text-muted)' }}>
                    {e.city && e.province
                      ? <span className="flex items-center gap-1"><MapPin size={12} /> {e.city}, {e.province}</span>
                      : e.city || e.province || '—'}
                  </td>
                  <td className="px-4 py-3 hidden lg:table-cell">
                    {e.website
                      ? <a href={e.website.startsWith('http') ? e.website : `https://${e.website}`}
                           target="_blank" rel="noopener noreferrer"
                           onClick={ev => ev.stopPropagation()}
                           className="flex items-center gap-1 hover:underline" style={{ color: 'var(--color-primary)' }}>
                          <Globe size={12} /> {e.website.replace(/^https?:\/\//, '')}
                        </a>
                      : <span style={{ color: 'var(--color-text-muted)' }}>—</span>}
                  </td>
                  <td className="px-4 py-3 text-center">
                    <span className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-full"
                      style={{ background: 'var(--color-surface-raised)', color: 'var(--color-text-muted)' }}>
                      <Users size={11} /> {e._count?.contactos ?? 0}
                    </span>
                  </td>
                  <td className="px-4 py-3 hidden xl:table-cell text-xs" style={{ color: 'var(--color-text-muted)' }}>
                    {e.clienteDesde
                      ? new Date(e.clienteDesde).toLocaleDateString('es', { day: '2-digit', month: 'short', year: 'numeric' })
                      : '—'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <Pagination page={page} totalPages={totalPages} total={total} limit={20} onPageChange={setPage} />
      )}
    </div>
  )
}
