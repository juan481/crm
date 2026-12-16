import { AsyncLocalStorage } from 'node:async_hooks'
import type { AuthPayload, Role } from '@/types'

// Identidad de una llamada hecha por un asistente IA (servidor MCP).
//
// /api/mcp valida el token, resuelve la persona y su organización de trabajo
// y corre la herramienta DENTRO de mcpStore.run(ctx). getCurrentUser() (src/
// lib/auth.ts) mira este contexto primero: así las herramientas llaman a las
// MISMAS rutas de API que usa la pantalla, con los mismos permisos,
// validaciones, historial y avisos, sin copiar lógica. Fuera de /api/mcp el
// contexto no existe y todo sigue exactamente igual que antes.

export interface McpOrg {
  id: string
  name: string
  role: Role
}

export interface McpContext {
  conexionId: string
  clienteId: string
  asistente: string
  user: { id: string; email: string; name: string }
  /** Organizaciones donde la persona puede trabajar (no suspendidas, rol interno). */
  orgs: McpOrg[]
  /** Organización de trabajo ya resuelta; null = tiene varias y falta elegir. */
  org: McpOrg | null
  ip: string | null
}

const g = globalThis as unknown as { __justcrmMcpStore?: AsyncLocalStorage<McpContext> }
export const mcpStore: AsyncLocalStorage<McpContext> = (g.__justcrmMcpStore ??= new AsyncLocalStorage<McpContext>())

export function getMcpContext(): McpContext | null {
  return mcpStore.getStore() ?? null
}

/** Payload equivalente al de getCurrentUser() para la llamada en curso, o null. */
export function mcpAuthPayload(ctx: McpContext): AuthPayload | null {
  if (!ctx.org) return null
  return { userId: ctx.user.id, orgId: ctx.org.id, role: ctx.org.role, email: ctx.user.email }
}
