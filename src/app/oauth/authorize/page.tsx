import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { Bot, ShieldCheck, AlertTriangle } from 'lucide-react'
import { LIMITES, mcpDeshabilitado, mcpSecret } from '@/lib/mcp/config'
import { permitir } from '@/lib/mcp/guard'
import { ticketConsentimiento, usuarioLogueado, validarPedido } from '@/lib/mcp/authorize'
import { orgsDeUsuario } from '@/lib/mcp/session'
import { conexionesActivas } from '@/lib/mcp/tokens'

// Pantalla de consentimiento OAuth: acá la persona, con SU usuario del CRM,
// decide si un asistente (Claude, ChatGPT, Gemini…) puede trabajar en su
// nombre. El asistente queda con exactamente los mismos permisos que la
// persona tiene en la app.
export const dynamic = 'force-dynamic'
export const metadata = { title: 'Conectar asistente · JustCRM', robots: { index: false } }

type SP = Record<string, string | string[] | undefined>

function Tarjeta({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-gradient-to-br from-[#f1f4f8] via-[#e8edf4] to-[#dfe5ed] font-poppins text-[#181c1f]">
      <div className="w-full max-w-[460px] bg-white rounded-[24px] p-8 border border-[#d6dde5] shadow-[0_20px_50px_rgba(15,23,42,0.1)]">
        <img src="/Logo-sin-fondo.png" alt="JustCRM" className="h-11 w-auto mx-auto mb-6 object-contain" />
        {children}
      </div>
    </div>
  )
}

function Error({ titulo, texto, children }: { titulo: string; texto: string; children?: React.ReactNode }) {
  return (
    <Tarjeta>
      <div className="flex items-center gap-2 mb-2 text-amber-700">
        <AlertTriangle className="w-4 h-4" />
        <h1 className="text-lg font-semibold">{titulo}</h1>
      </div>
      <p className="text-sm text-[#40484f]">{texto}</p>
      {children}
    </Tarjeta>
  )
}

export default async function AutorizarAsistente({ searchParams }: { searchParams: SP }) {
  if (mcpDeshabilitado() || !mcpSecret()) {
    return <Error titulo="Conector no disponible" texto="La conexión de asistentes IA está pausada. Probá más tarde." />
  }
  const ip = headers().get('x-forwarded-for')?.split(',')[0].trim() || 'unknown'
  if (!permitir(`authz:${ip}`, LIMITES.autorizacionesPorHoraIp, 3_600_000)) {
    return <Error titulo="Demasiados intentos" texto="Esperá un rato y volvé a conectar el asistente." />
  }

  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(searchParams)) if (typeof v === 'string') p.set(k, v)

  const v = await validarPedido(p)
  if (!v.ok) {
    if ('pantalla' in v) return <Error titulo="No se pudo conectar el asistente" texto={v.pantalla} />
    redirect(v.redirect)
  }
  const { pedido } = v

  const user = await usuarioLogueado()
  if (!user) redirect(`/login?next=${encodeURIComponent(`/oauth/authorize?${p.toString()}`)}`)
  if (user.forcePasswordChange) {
    return (
      <Error titulo="Primero cambiá tu contraseña" texto="Tu usuario tiene una contraseña temporal. Cambiala y después volvé a conectar el asistente.">
        <a href="/cambiar-contrasena" className="inline-block mt-4 text-sm font-medium text-[#00628e] hover:underline">Cambiar contraseña →</a>
      </Error>
    )
  }
  const datos = await orgsDeUsuario(user.id)
  if (!datos || !datos.orgs.length) {
    return <Error titulo="Sin acceso" texto="Tu usuario no tiene acceso activo a ninguna organización del CRM." />
  }
  if (await conexionesActivas(user.id) >= LIMITES.conexionesPorUsuario) {
    return (
      <Error titulo="Demasiados asistentes conectados" texto={`Ya tenés ${LIMITES.conexionesPorUsuario} asistentes conectados. Revocá alguno y volvé a probar.`}>
        <a href="/mi-perfil/asistentes-ia" className="inline-block mt-4 text-sm font-medium text-[#00628e] hover:underline">Ver asistentes conectados →</a>
      </Error>
    )
  }

  const ticket = ticketConsentimiento(user.id, pedido)
  const destino = new URL(pedido.redirectUri).host
  const dominioCliente = pedido.cliente.tipo === 'CIMD' ? new URL(pedido.cliente.clientId).host : null
  const ocultos = Array.from(p.entries()).filter(([k]) => k !== 'ticket' && k !== 'decision')

  return (
    <Tarjeta>
      <div className="flex items-center gap-2 mb-2">
        <ShieldCheck className="w-4 h-4 text-[#00628e]" />
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#00628e]">Conectar asistente IA</span>
      </div>
      <h1 className="text-xl font-semibold tracking-tight flex items-center gap-2">
        <Bot className="w-5 h-5 text-[#00628e] shrink-0" />
        <span>{pedido.cliente.nombre}</span>
      </h1>
      <p className="text-xs text-[#5f5e5e] mt-1">
        {dominioCliente ? <>Identificado por <b>{dominioCliente}</b> · </> : null}
        vuelve a <b>{destino}</b>
      </p>
      {!dominioCliente && (
        <p className="mt-3 text-xs rounded-lg bg-amber-50 border border-amber-200 text-amber-800 px-3 py-2">
          Este asistente se registró solo. Conectalo únicamente si lo abriste vos recién (Claude, ChatGPT, Gemini…) y la dirección de arriba es la que esperás.
        </p>
      )}

      <div className="mt-5 text-sm text-[#40484f] space-y-2">
        <p>Va a poder <b>ver y cargar</b> información del CRM <b>como {user.name || user.email}</b>, con tus mismos permisos:</p>
        <ul className="list-disc pl-5 text-xs space-y-1">
          <li>Tareas, empresas, contactos, oportunidades, tickets y tu día.</li>
          <li>Facturas, cobros, gastos y pagos a proveedores, sólo si tu rol ya los ve.</li>
          <li>Toda carga o cambio te muestra una vista previa y pide confirmación. No puede borrar nada.</li>
        </ul>
        <p className="text-xs">
          Organizaciones: <b>{datos.orgs.map((o) => o.name).join(', ')}</b>
          {datos.orgs.length > 1 ? ' (el asistente te va a preguntar en cuál trabajar).' : '.'}
        </p>
        <p className="text-xs text-[#5f5e5e]">Cada acción queda registrada a tu nombre y podés revocar el acceso cuando quieras desde <b>Asistentes IA</b> en el CRM.</p>
      </div>

      <form method="POST" action="/api/oauth/authorize" className="mt-6 flex gap-3">
        {ocultos.map(([k, val]) => <input key={k} type="hidden" name={k} value={val} />)}
        <input type="hidden" name="ticket" value={ticket} />
        <button type="submit" name="decision" value="cancelar"
          className="flex-1 rounded-xl border border-[#d6dde5] px-4 py-2.5 text-sm font-medium text-[#40484f] hover:bg-slate-50">
          Cancelar
        </button>
        <button type="submit" name="decision" value="permitir"
          className="flex-1 rounded-xl bg-[#00628e] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#00496b]">
          Permitir
        </button>
      </form>
      <p className="mt-4 text-[11px] text-center text-[#5f5e5e]">Conectado como {user.email}</p>
    </Tarjeta>
  )
}
