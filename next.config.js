/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: '*.supabase.co' },
      { protocol: 'https', hostname: '*.supabase.io' },
      { protocol: 'http',  hostname: 'localhost' },
    ],
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Frame-Options',           value: 'SAMEORIGIN' },
          { key: 'X-Content-Type-Options',     value: 'nosniff' },
          { key: 'Referrer-Policy',            value: 'strict-origin-when-cross-origin' },
          { key: 'X-XSS-Protection',           value: '1; mode=block' },
          { key: 'Permissions-Policy',         value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
      {
        // Pantalla de consentimiento de asistentes IA: nunca embebible
        // (clickjacking) y sin cache.
        source: '/oauth/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'X-Frame-Options',         value: 'DENY' },
          { key: 'Cache-Control',           value: 'no-store' },
        ],
      },
    ]
  },
  async rewrites() {
    // Descubrimiento OAuth del conector MCP (RFC 9728 / RFC 8414). Rutas
    // .well-known no pueden ser carpetas de app/ con punto, así que se sirven
    // desde /api/oauth/metadata/*.
    return [
      { source: '/.well-known/oauth-protected-resource',         destination: '/api/oauth/metadata/recurso' },
      { source: '/.well-known/oauth-protected-resource/api/mcp', destination: '/api/oauth/metadata/recurso' },
      { source: '/.well-known/oauth-authorization-server',       destination: '/api/oauth/metadata/servidor' },
      { source: '/.well-known/oauth-authorization-server/:path*', destination: '/api/oauth/metadata/servidor' },
    ]
  },
  async redirects() {
    return [
      { source: '/clients',            destination: '/clientes',             permanent: false },
      { source: '/clients/:id',        destination: '/clientes/:id',         permanent: false },
      { source: '/invoices',           destination: '/facturas',             permanent: false },
      { source: '/communications',     destination: '/comunicaciones',       permanent: false },
      { source: '/settings',           destination: '/configuracion',        permanent: false },
      { source: '/settings/branding',  destination: '/configuracion/marca',  permanent: false },
      { source: '/settings/users',     destination: '/configuracion/usuarios', permanent: false },
      { source: '/settings/email',     destination: '/configuracion/correo', permanent: false },
      { source: '/settings/services',  destination: '/configuracion/servicios', permanent: false },
      { source: '/settings/plugins',   destination: '/configuracion/plugins', permanent: false },
    ]
  },
}

module.exports = nextConfig
