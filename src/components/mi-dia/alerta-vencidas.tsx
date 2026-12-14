'use client'

// Aviso de vencidas para el Dashboard (Abba, dic. 2026): mismas vencidas que
// Mi día — de la persona, o de su equipo si supervisa a alguien. No se
// puede cerrar: desaparece sólo cuando se resuelven.

import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, ChevronRight } from 'lucide-react'

type Item = { id: string; title: string; dealId: string | null; diasAtraso: number; assignedTo: { name: string } | null; empresa: { name: string } | null }

export function AlertaVencidas() {
  const { data } = useQuery<{ vencidas: Item[]; ticketsVencidos: { id: string }[]; personas: unknown[] }>({
    queryKey: ['mi-dia-resumen', 'equipo', 'dashboard'],
    queryFn: async () => {
      const r = await fetch('/api/mi-dia/resumen?ver=equipo')
      if (!r.ok) throw new Error('resumen')
      return r.json()
    },
    staleTime: 60_000,
  })
  if (!data) return null
  const total = data.vencidas.length + data.ticketsVencidos.length
  if (total === 0) return null
  const deEquipo = data.personas.length > 1

  return (
    <section role="alert" aria-label="Pendientes vencidos" className="rounded-2xl p-4"
      style={{ background: 'rgba(239,68,68,0.08)', border: '2px solid rgba(239,68,68,0.55)' }}>
      <div className="flex items-center gap-2 flex-wrap">
        <AlertTriangle size={20} style={{ color: '#dc2626' }} aria-hidden />
        <h2 className="text-base font-bold mr-auto" style={{ color: '#dc2626' }}>
          {total} {total === 1 ? 'pendiente vencido' : 'pendientes vencidos'}{deEquipo ? ' en tu equipo' : ''}
        </h2>
        <Link href="/mi-dia" className="text-sm font-semibold flex items-center gap-1 hover:underline" style={{ color: '#dc2626' }}>
          Ver todos en Mi día <ChevronRight size={14} aria-hidden />
        </Link>
      </div>
      <ul className="mt-2 space-y-1">
        {data.vencidas.slice(0, 5).map(t => (
          <li key={t.id}>
            <Link href={t.dealId ? `/pipeline?dealId=${t.dealId}` : `/tareas/${t.id}`}
              className="text-sm text-[var(--color-text)] hover:underline">
              <strong style={{ color: '#dc2626' }}>{t.diasAtraso === 1 ? 'Ayer' : `Hace ${t.diasAtraso} días`}</strong>
              {' · '}{t.title}{t.empresa ? ` · ${t.empresa.name}` : ''}{deEquipo && t.assignedTo ? ` · ${t.assignedTo.name}` : ''}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
