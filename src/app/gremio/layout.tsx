export const dynamic = 'force-dynamic'

import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getCurrentUserFull } from '@/lib/auth'
import { GremioShell } from '@/components/gremio/gremio-shell'

export async function generateMetadata(): Promise<Metadata> {
  const session = await getCurrentUserFull()
  const brand = session?.org?.name || session?.org?.crmName || 'Portal Gremio'
  return {
    title: `${brand} · Portal Gremio`,
  }
}

export default async function GremioLayout({ children }: { children: React.ReactNode }) {
  const session = await getCurrentUserFull()
  if (!session) redirect('/login')

  const { payload, user, org } = session

  if (payload.role !== 'GREMIO') redirect('/dashboard')
  if (user.forcePasswordChange) redirect('/cambiar-contrasena')

  return (
    <GremioShell
      userName={user.name}
      branding={{
        orgName:        org.name || org.crmName,
        crmName:        org.crmName,
        logoUrl:        org.logoUrl,
        primaryColor:   org.primaryColor,
        secondaryColor: org.secondaryColor,
      }}
    >
      {children}
    </GremioShell>
  )
}
