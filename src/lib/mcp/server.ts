import { McpServer, createMcpHandler, type McpHttpHandler } from '@modelcontextprotocol/server'
import { LIMITES } from './config'
import { registrarHerramienta, type ToolDef } from './tools/base'
import { herramientasContexto } from './tools/contexto'
import { herramientasTareas } from './tools/tareas'
import { herramientasClientes } from './tools/clientes'
import { herramientasVentas } from './tools/ventas'
import { herramientasFinanzas } from './tools/finanzas'
import { herramientasSoporte } from './tools/soporte'

export const HERRAMIENTAS: ToolDef[] = [
  ...herramientasContexto,
  ...herramientasTareas,
  ...herramientasClientes,
  ...herramientasVentas,
  ...herramientasFinanzas,
  ...herramientasSoporte,
]

// Instrucciones que el asistente recibe al conectarse. Cortas a propósito.
const INSTRUCCIONES = [
  'JustCRM: CRM de la empresa del usuario. Ves y modificás solo lo que su usuario puede en la app.',
  'Si una herramienta pide elegir organización, preguntale al usuario cuál (nunca elijas vos) y llamá a elegir_organizacion.',
  'Todo lo que modifica datos tiene dos pasos: la primera llamada devuelve una VISTA PREVIA sin guardar nada; mostrásela al usuario y solo si confirma, repetí la llamada con los mismos datos y el código en confirmacion. Nunca confirmes por tu cuenta.',
  'No se puede borrar nada desde acá. Usá buscar para conseguir ids. Fechas en AAAA-MM-DD (hora de Argentina).',
].join('\n')

function crearServidor(): McpServer {
  const server = new McpServer(
    { name: 'justcrm', title: 'JustCRM', version: '1.0.0' },
    { instructions: INSTRUCCIONES },
  )
  for (const def of HERRAMIENTAS) registrarHerramienta(server, def)
  return server
}

const g = globalThis as unknown as { __justcrmMcpHandler?: McpHttpHandler }

/**
 * Handler del SDK oficial: sirve la spec 2026-07-28 (sin sesión) y, en modo
 * stateless, a los clientes que todavía hablan 2025-xx (initialize). Una
 * instancia de servidor por request: nada queda en memoria entre llamadas.
 * Siempre JSON (sin streams abiertos), con tope de body.
 */
export function mcpHandler(): McpHttpHandler {
  return (g.__justcrmMcpHandler ??= createMcpHandler(() => crearServidor(), {
    legacy: 'stateless',
    responseMode: 'json',
    maxRequestBodySize: LIMITES.bodyMaxMcp,
    keepAliveMs: 0,
    // subscriptions/listen (streams largos) se rechaza antes, en la ruta.
    maxSubscriptions: 1,
    onerror: (e) => console.error('[MCP]', e.message),
    logger: { debug() {}, info() {}, warn: (...a: unknown[]) => console.warn('[MCP]', ...a), error: (...a: unknown[]) => console.error('[MCP]', ...a) } as any,
  }))
}
