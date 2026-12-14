// Auditoría de cotizaciones / Pipeline de Abba — dic. 2026 (pedido de Seba,
// punto "Cotizador y Pipeline", prioridad crítica). Correr desde crm/:
//
//   npx tsx scripts/abba-auditoria-cotizaciones.ts
//       → SÓLO LISTA: cotizaciones sin cliente, cotizaciones a nombre de la
//         propia empresa, y oportunidades auto-generadas cuya cotización ya
//         se borró (las que inflan la proyección del Pipeline).
//
//   npx tsx scripts/abba-auditoria-cotizaciones.ts --limpiar-pipeline
//       → además BORRA esas oportunidades fantasma (sólo las abiertas, sólo
//         las que creó el cotizador solo). Lo hablado en cada una se copia a
//         la ficha de la empresa/contacto antes de borrar, igual que en la app.
//
// Las cotizaciones huérfanas y las de "ABBA SEGURIDAD" NO se tocan: decidir
// quién es el cliente real es trabajo de una persona (botón "Asignar
// cliente" en el detalle de cada cotización).
;(process as any).loadEnvFile?.('.env')

const ORG_ID = process.env.ABBA_ORG_ID ?? '4e5924f4-850b-407e-9853-6e22d5eaf54c'

async function main() {
  const { prisma } = await import('../src/lib/db')
  const { AUTO_DEAL_NOTE_PREFIX, borrarDealConservandoNotas } = await import('../src/lib/cotizacion-pipeline')
  const { esEmpresaPropia } = await import('../src/lib/cotizacion-destinatario')
  const db = prisma as any
  const limpiar = process.argv.includes('--limpiar-pipeline')
  try {
    const org = await db.organization.findUnique({ where: { id: ORG_ID }, select: { name: true, crmName: true } })
    if (!org) throw new Error(`No existe la organización ${ORG_ID}`)
    console.log(`Organización: ${org.name}\n`)

    const fmt = (d: Date) => d.toISOString().slice(0, 10)

    const huerfanas = await db.cotizacion.findMany({
      where: { organizationId: ORG_ID, empresaId: null },
      orderBy: { createdAt: 'desc' },
      select: { ref: true, recipientName: true, finalTotal: true, currency: true, createdAt: true, status: true, user: { select: { name: true } } },
    })
    console.log(`1) Cotizaciones SIN cliente: ${huerfanas.length}`)
    for (const c of huerfanas) console.log(`   ${fmt(c.createdAt)}  ${c.ref}  ${c.recipientName}  ${c.currency} ${c.finalTotal.toFixed(2)}  [${c.status}]  por ${c.user?.name ?? '?'}`)

    const empresas = await db.empresa.findMany({ where: { organizationId: ORG_ID }, select: { id: true, name: true } })
    const propias = empresas.filter((e: any) => esEmpresaPropia(e.name, org))
    const aNombrePropio = propias.length
      ? await db.cotizacion.findMany({
          where: { organizationId: ORG_ID, empresaId: { in: propias.map((e: any) => e.id) } },
          orderBy: { createdAt: 'desc' },
          select: { ref: true, recipientName: true, finalTotal: true, currency: true, createdAt: true, status: true },
        })
      : []
    console.log(`\n2) Cotizaciones a nombre de la propia empresa (${propias.map((e: any) => e.name).join(', ') || '—'}): ${aNombrePropio.length}`)
    for (const c of aNombrePropio) console.log(`   ${fmt(c.createdAt)}  ${c.ref}  destinatario: ${c.recipientName}  ${c.currency} ${c.finalTotal.toFixed(2)}  [${c.status}]`)

    const autos = await db.deal.findMany({
      where: { organizationId: ORG_ID, notes: { startsWith: AUTO_DEAL_NOTE_PREFIX }, stage: { notIn: ['GANADO', 'PERDIDO'] } },
      select: { id: true, title: true, amount: true, currency: true, stage: true, createdAt: true, _count: { select: { cotizaciones: true } } },
    })
    const fantasmas = autos.filter((d: any) => d._count.cotizaciones === 0)
    console.log(`\n3) Oportunidades abiertas creadas por el cotizador cuya cotización ya no existe: ${fantasmas.length}`)
    const totales: Record<string, number> = {}
    for (const d of fantasmas) {
      totales[d.currency] = (totales[d.currency] ?? 0) + d.amount
      console.log(`   ${fmt(d.createdAt)}  ${d.title}  ${d.currency} ${d.amount.toFixed(2)}  [${d.stage}]`)
    }
    if (fantasmas.length) console.log(`   Proyección inflada: ${Object.entries(totales).map(([c, v]) => `${c} ${v.toFixed(2)}`).join(' · ')}`)

    if (limpiar && fantasmas.length) {
      console.log('\nBorrando oportunidades fantasma (lo hablado se conserva en la ficha)...')
      for (const d of fantasmas) {
        await db.$transaction((tx: any) => borrarDealConservandoNotas(tx, d.id, ORG_ID))
        console.log(`   ✓ ${d.title}`)
      }
    } else if (fantasmas.length) {
      console.log('\n(sólo lectura — correr con --limpiar-pipeline para quitarlas del Pipeline)')
    }
  } finally {
    await prisma.$disconnect()
  }
}
main().catch((err) => { console.error(err); process.exit(1) })

export {}
