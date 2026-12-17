import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { isCustomTenantHost } from '@/lib/app-url'

const PUBLIC_PATHS = [
  // Landing page pública de JustCRM y SEO
  '/landing',
  '/landing.html',
  '/api/contacto',
  '/sitemap.xml',
  '/robots.txt',
  '/login',
  '/forgot-password',
  '/reset-password',
  '/setup-cliente',
  '/api/auth',
  '/unsubscribe',
  '/api/track/open',
  // Webhooks are called by external, unauthenticated callers (a website form,
  // Amazon SNS) and authenticate themselves (per-event secret / SNS signature)
  // instead of a Supabase session — must stay reachable past this middleware.
  '/api/webhooks',
  // Vercel Cron triggers these directly — no Supabase session, ever. Same
  // class as /api/webhooks: self-authenticates via CRON_SECRET inside the
  // route (src/lib/cron-auth.ts), not via this middleware. Without this
  // entry, every cron invocation was silently redirected to /login (307)
  // before ever reaching the route handler — found in prod after Fase 10-13
  // shipped, fixed here.
  '/api/cron',
  // Ticket CSAT — public, token-gated rating link emailed to the client on
  // close (same class as /unsubscribe: no login, single purpose, self-authenticating token).
  '/valorar-ticket',
  '/api/public/ticket-rating',
  // Formulario público de autogestión de tickets (Fase 13) — mismo criterio
  // que /valorar-ticket: sin login, token-gated (Organization.publicSupportToken).
  '/soporte',
  '/api/public/tickets',
  // Link de pago público (Pagos & Portal) — sin login, token-gated
  // (Invoice.payToken). El que paga suele ser administración/contaduría del
  // cliente, que no tiene usuario del portal. Misma clase que /soporte.
  '/pagar',
  '/api/public/pay',
  '/api/public/domain-branding',
  // Portal de clientes: login por magic link (Supabase OTP) — la pantalla de
  // ingreso y el callback de auth tienen que ser alcanzables sin sesión. El
  // RESTO de /portal/* sigue protegido (ver más abajo: sin sesión →
  // /portal/login, no /login).
  '/portal/login',
  '/portal/auth',
  '/api/portal/auth',
  // Recuperación de contraseña del portal (Supabase resetPasswordForEmail +
  // updateUser) — mismo criterio que /forgot-password y /reset-password del
  // CRM interno: alcanzables sin sesión porque la sesión de recuperación la
  // arma supabase-js del lado del cliente a partir del token en la URL,
  // DESPUÉS de que esta página ya cargó.
  '/portal/forgot-password',
  '/portal/reset-password',
  // Conector MCP (asistentes IA): documentos de descubrimiento OAuth, públicos
  // por definición (RFC 8414 / RFC 9728). /api/mcp y /api/oauth ya pasan por
  // la regla general de /api (se autentican solos, con token Bearer).
  '/.well-known',
]

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl

  // Static assets — skip entirely. Manifest/service worker/íconos deben ser
  // alcanzables SIN sesión: el navegador puede pedirlos estando todavía en
  // /login (para el prompt de "instalar app"), y si el middleware los
  // redirige a /login, el browser recibe el HTML del login en vez del JS/
  // JSON esperado — el registro del service worker fallaría en ese caso
  // límite. Encontrado en revisión propia antes de que llegara a pasar en
  // producción.
  if (
    pathname.startsWith('/_next') ||
    pathname.startsWith('/uploads') ||
    pathname === '/favicon.ico' ||
    pathname === '/apple-touch-icon.png' ||
    pathname === '/sitemap.xml' ||
    pathname === '/robots.txt' ||
    pathname === '/manifest.json' ||
    pathname === '/sw.js' ||
    pathname.startsWith('/icons/') ||
    pathname === '/logo.png' ||
    pathname === '/og-image.png' ||
    /\.(png|jpg|jpeg|gif|svg|ico|webp|woff2?|ttf)$/.test(pathname)
  ) {
    return NextResponse.next()
  }

  const rawHost = req.headers.get('x-forwarded-host') ?? req.headers.get('host')
  const customDomain = isCustomTenantHost(rawHost)

  // En un dominio personalizado de un tenant (ej. gremio.abbaseguridad.com.ar),
  // nunca exponer la landing comercial de JustCRM: redirigir directo al login.
  if (customDomain && (pathname === '/landing' || pathname === '/landing.html' || pathname.startsWith('/landing/'))) {
    return NextResponse.redirect(new URL('/login', req.url))
  }

  const isPublic = PUBLIC_PATHS.some(
    (p) => pathname === p || pathname.startsWith(p + '/')
  )

  // Public paths: serve immediately — no Supabase call, no redirect possible
  // This is the key guard against redirect loops on /login
  if (isPublic) return NextResponse.next()

  // Rutas de API (no públicas): NO se repite acá el chequeo de sesión.
  // Cada ruta de API ya llama a getCurrentUser()/getCurrentUserAny() (ver
  // src/lib/auth.ts) y devuelve 401 si no hay sesión — la seguridad no
  // depende de este middleware para /api/*, sólo la redirección a /login
  // (que no aplica a una respuesta JSON de todos modos). Sin este atajo,
  // CADA fetch de CADA pantalla pagaba un round-trip de red extra a
  // Supabase Auth (getUser(), no es una lectura local de cookie) antes de
  // siquiera llegar al handler — con pantallas que disparan varios fetches
  // en paralelo (ej. el Cotizador, 7-8 llamadas), eso multiplicaba la carga
  // de autenticación real sin agregar protección. Medido: este chequeo solo
  // ya rondaba ~100-300ms por request.
  if (pathname.startsWith('/api/')) return NextResponse.next()

  // Protected paths (páginas): check auth via Supabase
  let supabaseResponse = NextResponse.next({ request: req })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return req.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => req.cookies.set(name, value))
          supabaseResponse = NextResponse.next({ request: req })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  let user = null
  try {
    const { data } = await supabase.auth.getUser()
    user = data.user
  } catch {
    // Supabase unavailable or env vars missing — treat as unauthenticated
  }

  if (!user) {
    // En el dominio principal sin sesión mostramos la landing de JustCRM; en un
    // dominio propio de un cliente vamos directo al login de su portal/CRM.
    if (pathname === '/') {
      return NextResponse.redirect(new URL(customDomain ? '/login' : '/landing', req.url))
    }
    // Portal de clientes: su propia pantalla de ingreso (magic link), no el
    // /login del CRM interno.
    const dest = pathname.startsWith('/portal') ? '/portal/login' : '/login'
    const url = new URL(dest, req.url)
    // Conectar un asistente IA: después del login hay que volver a la
    // pantalla de autorización con los mismos parámetros.
    if (pathname === '/oauth/authorize') url.searchParams.set('next', pathname + req.nextUrl.search)
    return NextResponse.redirect(url)
  }

  return supabaseResponse
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
