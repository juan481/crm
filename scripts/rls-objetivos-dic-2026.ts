// RLS en ObjetivoSeguridad (dic. 2026). Idempotente.
process.loadEnvFile?.('.env')
import { PrismaClient } from '@prisma/client'
const prisma = new PrismaClient()
const TABLAS = ['ObjetivoSeguridad']
async function main() {
  for (const t of TABLAS) {
    await prisma.$executeRawUnsafe(`ALTER TABLE "public"."${t}" ENABLE ROW LEVEL SECURITY;`)
  }
  const r = await prisma.$queryRawUnsafe(`SELECT relname, relrowsecurity FROM pg_class WHERE relname IN (${TABLAS.map(t => `'${t}'`).join(',')})`)
  console.log(r)
}
main().finally(() => prisma.$disconnect())
export {}
