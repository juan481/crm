'use client'

import { useEffect } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { LogOut, Boxes, ShoppingCart, FileText, Receipt } from 'lucide-react'
import { useThemeStore } from '@/store/theme-store'
import { useAuthStore } from '@/store/auth-store'
import { useGremioCartStore } from '@/store/gremio-cart-store'
import { cn } from '@/lib/utils'
import { GremioBottomNav } from './gremio-bottom-nav'

interface GremioBranding {
  orgName: string
  crmName: string
  logoUrl: string | null
  primaryColor: string
  secondaryColor: string
}

const NAV_ITEMS = [
  { href: '/gremio/catalogo', label: 'Catálogo', icon: Boxes },
  { href: '/gremio/carrito', label: 'Carrito', icon: ShoppingCart },
  { href: '/gremio/cotizaciones', label: 'Cotizaciones', icon: FileText },
  { href: '/gremio/pedidos', label: 'Pedidos', icon: Receipt },
] as const

export function GremioShell({
  userName,
  branding,
  children,
}: {
  userName: string
  branding: GremioBranding
  children: React.ReactNode
}) {
  const pathname = usePathname()
  const loadBranding = useThemeStore((s) => s.loadBranding)
  const logout = useAuthStore((s) => s.logout)
  const cartCount = useGremioCartStore((s) => Object.values(s.items).reduce((n, i) => n + i.quantity, 0))

  useEffect(() => {
    loadBranding(branding)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branding.primaryColor, branding.secondaryColor, branding.crmName, branding.logoUrl])

  return (
    <div className="min-h-screen flex flex-col" style={{ background: 'var(--color-surface-overlay)' }}>
      <header
        className="sticky top-0 z-20 shrink-0"
        style={{ background: 'var(--color-surface)', borderBottom: '1px solid var(--color-border)' }}
      >
        <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          {/* Marca */}
          <Link href="/gremio/catalogo" className="flex items-center gap-2.5 min-w-0 shrink-0">
            {branding.logoUrl ? (
              <Image
                src={branding.logoUrl}
                alt={branding.orgName}
                width={34}
                height={34}
                className="rounded-lg object-contain shrink-0"
              />
            ) : (
              <div className="w-8 h-8 rounded-lg gradient-bg shrink-0" />
            )}
            <div className="min-w-0">
              <p className="text-sm font-bold truncate leading-tight" style={{ color: 'var(--color-text)' }}>
                {branding.orgName}
              </p>
              <p className="text-[11px] font-medium" style={{ color: 'var(--color-text-subtle)' }}>
                Portal Gremio
              </p>
            </div>
          </Link>

          {/* Navegación Desktop */}
          <nav className="hidden md:flex items-center gap-1 p-1 rounded-xl" style={{ background: 'var(--color-surface-raised)' }}>
            {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
              const active = pathname === href || pathname.startsWith(href + '/')
              return (
                <Link
                  key={href}
                  href={href}
                  className={cn(
                    'flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all relative',
                    active ? 'gradient-bg text-white shadow-sm' : 'hover:text-[var(--color-text)]',
                  )}
                  style={!active ? { color: 'var(--color-text-muted)' } : undefined}
                >
                  <Icon size={14} />
                  <span>{label}</span>
                  {href === '/gremio/carrito' && cartCount > 0 && (
                    <span
                      className={cn(
                        'ml-0.5 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold flex items-center justify-center',
                        active ? 'bg-white text-[var(--color-primary)]' : 'text-white',
                      )}
                      style={!active ? { background: 'var(--color-primary)' } : undefined}
                    >
                      {cartCount}
                    </span>
                  )}
                </Link>
              )
            })}
          </nav>

          {/* Usuario + Salir */}
          <div className="flex items-center gap-2.5 shrink-0">
            <span
              className="text-xs font-semibold truncate max-w-[130px] sm:max-w-[220px] px-2.5 py-1 rounded-lg"
              style={{ background: 'var(--color-surface-raised)', color: 'var(--color-text-muted)' }}
            >
              {userName}
            </span>
            <button
              onClick={() => logout()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors hover:bg-[var(--color-surface-raised)]"
              style={{ color: 'var(--color-text-subtle)' }}
              title="Cerrar sesión"
            >
              <LogOut size={15} />
              <span className="hidden sm:inline">Salir</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-5 pb-24 md:pb-10">
        {children}
      </main>

      <div className="md:hidden">
        <GremioBottomNav />
      </div>
    </div>
  )
}
