// RLS en las tablas nuevas de las mejoras de Abba (dic. 2026). Mismo criterio
// que el resto del schema: RLS activado sin políticas — la app entra con el
// rol de Prisma (bypass), y la API pública de Supabase (anon/authenticated)
// no puede leerlas. Idempotente.
process.loadEnvFile?.('.env')
import { PrismaClient } from '@prisma/client'
const prisma = new PrismaClient()
const TABLAS = ['ReporteDiario', 'TicketDerivacion', 'ServicioTramoPrecio']
async function main() {
  for (const t of TABLAS) {
    await prisma.$executeRawUnsafe(`ALTER TABLE "public"."${t}" ENABLE ROW LEVEL SECURITY;`)
  }
  const r = await prisma.$queryRawUnsafe(`SELECT relname, relrowsecurity FROM pg_class WHERE relname IN (${TABLAS.map(t => `'${t}'`).join(',')})`)
  console.log(r)
}
main().finally(() => prisma.$disconnect())
export {}
