// RLS en las tablas del conector MCP (asistentes IA). Mismo criterio que el
// resto del schema: RLS activado sin políticas — la app entra con el rol de
// Prisma (bypass) y la API pública de Supabase (anon/authenticated) no puede
// leerlas. Importante acá: guardan hashes de tokens y el registro de actividad.
// Idempotente. Correr después de `npx prisma db push`:
//   npx tsx scripts/rls-mcp.ts
process.loadEnvFile?.('.env')
import { PrismaClient } from '@prisma/client'
const prisma = new PrismaClient()
const TABLAS = ['McpCliente', 'McpCodigo', 'McpConexion', 'McpActividad']
async function main() {
  for (const t of TABLAS) {
    await prisma.$executeRawUnsafe(`ALTER TABLE "public"."${t}" ENABLE ROW LEVEL SECURITY;`)
  }
  const r = await prisma.$queryRawUnsafe(`SELECT relname, relrowsecurity FROM pg_class WHERE relname IN (${TABLAS.map(t => `'${t}'`).join(',')})`)
  console.log(r)
}
main().finally(() => prisma.$disconnect())
export {}
