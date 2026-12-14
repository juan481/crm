'use client'

import { useQuery } from '@tanstack/react-query'
import dynamic from 'next/dynamic'
import { Users, DollarSign, AlertCircle, Clock, UserPlus, TrendingUp, CheckSquare, Headphones, FileText, MessageCircle, ChevronRight } from 'lucide-react'
import Link from 'next/link'
import { MetricCard } from '@/components/dashboard/metric-card'
import { DepositoKpis } from '@/components/dashboard/deposito-kpis'
import { SkeletonCard } from '@/components/ui/skeleton'
import { ErrorBoundary } from '@/components/ui/error-boundary'
import { Avatar } from '@/components/ui/avatar'
import { formatCurrency, formatMultiCurrency, scaleByCurrency, primaryCurrencyKey, formatDate } from '@/lib/utils'
import { usePlugin } from '@/hooks/use-plugin'
import type { DashboardMetrics } from '@/types'
import { AlertaVencidas } from '@/components/mi-dia/alerta-vencidas'

// recharts es pesado (una de las librerías más grandes del bundle) y no
// aporta nada a un primer render con SSR — se carga sólo en el cliente,
// recién cuando el dashboard se abre, en vez de venir en el JS inicial de
// TODA navegación al dashboard. Mismo esqueleto que ya usaba el estado de
// isLoading de abajo, para que no haya un salto visual distinto mientras
// se descarga el chunk del chart.
const chartSkeleton = <div className="h-72 surface rounded-2xl animate-pulse" />
const RevenueChart = dynamic(
  () => import('@/components/dashboard/revenue-chart').then((m) => m.RevenueChart),
  { ssr: false, loading: () => chartSkeleton }
)
const ClientsChart = dynamic(
  () => import('@/components/dashboard/clients-chart').then((m) => m.ClientsChart),
  { ssr: false, loading: () => chartSkeleton }
)

export default function DashboardPage() {
  const { data, isLoading, error } = useQuery<DashboardMetrics>({
    queryKey: ['dashboard-metrics'],
    queryFn: async () => {
      const res = await fetch('/api/dashboard/metrics')
      if (!res.ok) throw new Error('Error al cargar métricas')
      const json = await res.json()
      return json.data
    },
    staleTime: 2 * 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
  })

  const { enabled: analyticsEnabled } = usePlugin('advanced-analytics')
  // El backend directamente no manda estas keys para roles sin acceso
  // (ver api/dashboard/metrics/route.ts) — su presencia es la señal, no un
  // rol chequeado acá de nuevo.
  const canSeeFinancials = data?.mrrByCurrency !== undefined

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center h-64 gap-3">
        <AlertCircle size={32} className="text-red-400" />
        <p className="text-[var(--color-text-muted)]">Error al cargar el dashboard</p>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold" style={{ color: 'var(--color-text)' }}>Dashboard</h1>
        <p className="text-sm mt-0.5" style={{ color: 'var(--color-text-muted)' }}>
          Resumen de tu negocio en tiempo real
        </p>
      </div>

      {/* Vencidas persistentes (Abba, dic. 2026) — no se ocultan solas. */}
      <AlertaVencidas />

      {/* Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {isLoading ? (
          Array.from({ length: 4 }).map((_, i) => <SkeletonCard key={i} />)
        ) : (
          <>
            <MetricCard
              title="Clientes Activos"
              value={data?.activeClients ?? 0}
              icon={<Users size={20} />}
              href="/empresas?tipo=clientes"
              index={0}
            />
            {canSeeFinancials && (
              <>
                <MetricCard
                  title="Ingresos del Mes"
                  value={formatMultiCurrency(data?.mrrByCurrency)}
                  icon={<DollarSign size={20} />}
                  trend={data?.mrrGrowthByCurrency?.[primaryCurrencyKey(data?.mrrByCurrency) ?? '']}
                  trendLabel="crecimiento mensual"
                  accentColor="#22c55e"
                  href="/facturas"
                  index={1}
                />
                <MetricCard
                  title="Pagos Pendientes"
                  value={data?.pendingPayment ?? 0}
                  icon={<Clock size={20} />}
                  subtitle="facturas con pago pendiente"
                  accentColor="#f59e0b"
                  href="/facturas"
                  index={2}
                />
                <MetricCard
                  title="Facturas Vencidas"
                  value={data?.overdueInvoices ?? 0}
                  icon={<AlertCircle size={20} />}
                  subtitle="requieren atención"
                  accentColor="#ef4444"
                  href="/facturas"
                  index={3}
                />
              </>
            )}
          </>
        )}
      </div>

      {/* Depósito — sólo aparece si el usuario tiene el módulo (el endpoint
          decide y el componente se esconde solo). */}
      <ErrorBoundary>
        <DepositoKpis />
      </ErrorBoundary>

      {/* Charts — ambos son financieros (ingresos, estado de facturas) */}
      {(isLoading || canSeeFinancials) && (
        <ErrorBoundary>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {isLoading ? (
              <>
                <div className="lg:col-span-2 h-72 surface rounded-2xl animate-pulse" />
                <div className="h-72 surface rounded-2xl animate-pulse" />
              </>
            ) : (
              <>
                <RevenueChart data={data?.revenueByMonth ?? []} />
                <ClientsChart data={data?.invoicesByStatus ?? []} />
              </>
            )}
          </div>
        </ErrorBoundary>
      )}

      {/* Quick stats */}
      {!isLoading && data && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="surface rounded-2xl p-5 flex items-center gap-4">
            <div className="w-10 h-10 rounded-xl bg-blue-500/10 flex items-center justify-center text-blue-400 shrink-0">
              <UserPlus size={20} />
            </div>
            <div>
              <p className="text-xl font-bold text-[var(--color-text)]">{data.newClientsThisMonth}</p>
              <p className="text-sm text-[var(--color-text-muted)]">Nuevos este mes</p>
            </div>
          </div>
          {canSeeFinancials && data.mrrByCurrency && (
            <>
              <div className="surface rounded-2xl p-5 flex items-center gap-4">
                <div className="w-10 h-10 rounded-xl bg-purple-500/10 flex items-center justify-center text-purple-400 shrink-0">
                  <DollarSign size={20} />
                </div>
                <div>
                  <p className="text-xl font-bold text-[var(--color-text)]">
                    {formatMultiCurrency(scaleByCurrency(data.mrrByCurrency, 12))}
                  </p>
                  <p className="text-sm text-[var(--color-text-muted)]">Ingresos anuales est.</p>
                </div>
              </div>
              <div className="surface rounded-2xl p-5 flex items-center gap-4">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/10 flex items-center justify-center text-emerald-400 shrink-0">
                  <TrendingUp size={20} />
                </div>
                <div>
                  <p className="text-xl font-bold text-[var(--color-text)]">
                    {data.activeClients > 0
                      ? formatMultiCurrency(scaleByCurrency(data.mrrByCurrency, 1 / data.activeClients))
                      : '$0'}
                  </p>
                  <p className="text-sm text-[var(--color-text-muted)]">Ingreso por cliente</p>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Pipeline / Tasks / Tickets / Cotizaciones summary */}
      {!isLoading && data && (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <Link href="/pipeline" className="surface rounded-2xl p-5 flex items-center gap-4 hover:border-[var(--color-border-strong)] transition-colors group">
            <div className="w-10 h-10 rounded-xl bg-indigo-500/10 flex items-center justify-center text-indigo-400 shrink-0 group-hover:bg-indigo-500/20 transition-colors">
              <TrendingUp size={20} />
            </div>
            <div>
              <p className="text-xl font-bold text-[var(--color-text)]">{data.activeDealsCount}</p>
              <p className="text-sm text-[var(--color-text-muted)]">Deals activos · {formatMultiCurrency(data.pipelineValueByCurrency)} esp.</p>
            </div>
          </Link>
          <Link href="/tareas" className="surface rounded-2xl p-5 flex items-center gap-4 hover:border-[var(--color-border-strong)] transition-colors group">
            <div className="w-10 h-10 rounded-xl bg-amber-500/10 flex items-center justify-center text-amber-400 shrink-0 group-hover:bg-amber-500/20 transition-colors">
              <CheckSquare size={20} />
            </div>
            <div>
              <p className="text-xl font-bold text-[var(--color-text)]">{data.pendingTasks}</p>
              <p className="text-sm text-[var(--color-text-muted)]">Tareas pendientes</p>
            </div>
          </Link>
          <Link href="/tickets" className="surface rounded-2xl p-5 flex items-center gap-4 hover:border-[var(--color-border-strong)] transition-colors group">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-colors ${data.openTickets > 0 ? 'bg-red-500/10 text-red-400 group-hover:bg-red-500/20' : 'bg-emerald-500/10 text-emerald-400 group-hover:bg-emerald-500/20'}`}>
              <Headphones size={20} />
            </div>
            <div>
              <p className="text-xl font-bold text-[var(--color-text)]">{data.openTickets}</p>
              <p className="text-sm text-[var(--color-text-muted)]">Tickets abiertos</p>
            </div>
          </Link>
          <Link href="/cotizaciones" className="surface rounded-2xl p-5 hover:border-[var(--color-border-strong)] transition-colors group">
            <div className="flex items-center gap-4 mb-3">
              <div className="w-10 h-10 rounded-xl bg-violet-500/10 flex items-center justify-center text-violet-400 shrink-0 group-hover:bg-violet-500/20 transition-colors">
                <FileText size={20} />
              </div>
              <div>
                <p className="text-xl font-bold text-[var(--color-text)]">{data.cotizacionesEnviadas}</p>
                <p className="text-sm text-[var(--color-text-muted)]">Cotizaciones enviadas</p>
              </div>
            </div>
            {data.cotizacionesEnviadas > 0 && (
              <div className="flex items-center gap-2">
                <div className="flex-1 h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--color-border)' }}>
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-all"
                    style={{ width: `${Math.round((data.cotizacionesAceptadas / data.cotizacionesEnviadas) * 100)}%` }}
                  />
                </div>
                <span className="text-xs font-semibold text-emerald-500 shrink-0">
                  {Math.round((data.cotizacionesAceptadas / data.cotizacionesEnviadas) * 100)}% conv.
                </span>
              </div>
            )}
          </Link>
        </div>
      )}

      {/* Leads Nuevos — terreno preparado para NISSI (WhatsApp) y futuras fuentes */}
      {!isLoading && data && (
        <div className="surface rounded-2xl p-5">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <div className="w-2 h-2 rounded-full bg-blue-400" />
              <h2 className="text-sm font-semibold text-[var(--color-text)]">Leads Nuevos</h2>
              <span className="text-xs font-semibold text-blue-400 bg-blue-500/10 px-2 py-0.5 rounded-full">
                {data.newLeadsThisMonth} este mes
              </span>
            </div>
            <Link href="/pipeline" className="text-xs text-[var(--color-text-subtle)] hover:text-[var(--color-primary)] transition-colors">
              Ver pipeline →
            </Link>
          </div>
          {data.recentLeads.length === 0 ? (
            <p className="text-sm text-[var(--color-text-muted)] py-2">Todavía no ingresó ningún lead.</p>
          ) : (
            <div className="space-y-1">
              {data.recentLeads.map((lead) => (
                <Link
                  key={lead.id}
                  href={`/pipeline?dealId=${lead.id}`}
                  className="flex items-center gap-3 p-2.5 rounded-xl hover:bg-[var(--color-surface-raised)] transition-colors group"
                >
                  <div className="w-9 h-9 rounded-lg bg-blue-500/10 flex items-center justify-center text-blue-400 shrink-0">
                    {lead.origen === 'WHATSAPP' ? <MessageCircle size={16} /> : <UserPlus size={16} />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-[var(--color-text)] truncate">
                      {lead.origen === 'WHATSAPP' ? 'Ingresó un nuevo cliente por WhatsApp' : lead.title}
                    </p>
                    <p className="text-xs text-[var(--color-text-subtle)] truncate">
                      {lead.origen === 'WHATSAPP' ? lead.title : formatDate(lead.createdAt)}
                    </p>
                  </div>
                  <ChevronRight size={16} className="text-[var(--color-text-subtle)] shrink-0 group-hover:text-[var(--color-primary)] transition-colors" />
                </Link>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Pipeline stage breakdown */}
      {!isLoading && data && data.activeDealsCount > 0 && (
        <div className="surface rounded-2xl p-5">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <div className="w-2 h-2 rounded-full" style={{ background: 'var(--color-primary)' }} />
              <h2 className="text-sm font-semibold text-[var(--color-text)]">Pipeline por etapa</h2>
            </div>
            <Link href="/pipeline" className="text-xs text-[var(--color-text-subtle)] hover:text-[var(--color-primary)] transition-colors">
              Ver tablero →
            </Link>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {(
              [
                { stage: 'LEAD',        label: 'Lead',        color: '#64748b', bg: 'rgba(100,116,139,0.1)' },
                { stage: 'CONTACTADO',  label: 'Contactado',  color: '#3b82f6', bg: 'rgba(59,130,246,0.1)' },
                { stage: 'PROPUESTA',   label: 'Propuesta',   color: '#8b5cf6', bg: 'rgba(139,92,246,0.1)' },
                { stage: 'NEGOCIACION', label: 'Negociación', color: '#f59e0b', bg: 'rgba(245,158,11,0.1)' },
              ] as const
            ).map(({ stage, label, color, bg }) => {
              const count = data.dealsByStage[stage] ?? 0
              return (
                <div key={stage} className="rounded-xl p-3 text-center" style={{ background: bg }}>
                  <p className="text-2xl font-bold" style={{ color }}>{count}</p>
                  <p className="text-xs font-medium mt-0.5" style={{ color: 'var(--color-text-muted)' }}>{label}</p>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Advanced Analytics (plugin gated) — financiero, sólo con canSeeFinancials */}
      {analyticsEnabled && canSeeFinancials && data?.topClientsByRevenue && data.topClientsByRevenue.length > 0 && (
        <div className="surface rounded-2xl p-5">
          <div className="flex items-center gap-2 mb-4">
            <div className="w-2 h-2 rounded-full bg-[var(--color-primary)]" />
            <h2 className="text-sm font-semibold text-[var(--color-text)]">Top Clientes por Ingreso</h2>
            <span className="text-xs text-[var(--color-text-subtle)] bg-[var(--color-primary-light)] text-[var(--color-primary)] px-2 py-0.5 rounded-full ml-1">
              Analíticas Avanzadas
            </span>
          </div>
          <div className="space-y-3">
            {data.topClientsByRevenue.map((client, i) => (
              <div key={`${client.id}-${client.currency}`} className="flex items-center gap-3">
                <span className="text-xs font-bold text-[var(--color-text-subtle)] w-5 text-right">
                  {i + 1}
                </span>
                <Avatar name={client.name} size="sm" />
                <p className="text-sm font-medium text-[var(--color-text)] truncate flex-1 min-w-0">{client.name}</p>
                <p className="text-sm font-bold text-[var(--color-text)] shrink-0">{formatCurrency(client.total, client.currency)}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
