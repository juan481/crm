import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { isPlatformHost, normalizeDomain } from '@/lib/app-url'

export const dynamic = 'force-dynamic'

// Devuelve únicamente los datos públicos de marca (nombre, logo, colores)
// cuando se accede desde el dominio o subdominio personalizado de una
// organización (Organization.domain). En el dominio de la plataforma devuelve
// null sin consultar la base.
export async function GET(req: NextRequest) {
  try {
    const paramHost = req.nextUrl.searchParams.get('host')
    const rawHost = paramHost || req.headers.get('x-forwarded-host') || req.headers.get('host') || ''
    const host = normalizeDomain(rawHost.split(',')[0])

    if (!host || isPlatformHost(host)) {
      return NextResponse.json({ data: null })
    }

    // Soporta tanto coincidencia exacta (ej. Organization.domain = "gremio.abbaseguridad.com.ar")
    // como subdominios del dominio raíz configurado (ej. Organization.domain = "abbaseguridad.com.ar"
    // y el usuario entra por "gremio.abbaseguridad.com.ar" o "tecnicos.abbaseguridad.com.ar").
    const parts = host.split('.')
    const candidates = new Set<string>([host])
    for (let i = 1; i <= parts.length - 2; i++) {
      const parent = parts.slice(i).join('.')
      if (parent.includes('.') && parent !== 'com.ar' && parent !== 'org.ar' && parent !== 'net.ar' && parent !== 'gob.ar') {
        candidates.add(parent)
      }
    }

    const orgs = await prisma.organization.findMany({
      where: {
        domain: { in: Array.from(candidates) },
        suspended: false,
      },
      select: {
        domain: true,
        name: true,
        crmName: true,
        logoUrl: true,
        primaryColor: true,
        secondaryColor: true,
      },
    })

    // Priorizar match exacto antes que dominio padre.
    const match = orgs.find((o) => o.domain === host) ?? orgs[0] ?? null
    if (!match) return NextResponse.json({ data: null })

    return NextResponse.json({
      data: {
        name: match.name,
        crmName: match.crmName,
        logoUrl: match.logoUrl,
        primaryColor: match.primaryColor,
        secondaryColor: match.secondaryColor,
      },
    })
  } catch (error) {
    console.error('[DOMAIN BRANDING GET]', error)
    return NextResponse.json({ data: null })
  }
}
