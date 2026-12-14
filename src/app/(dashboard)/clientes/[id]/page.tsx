import { redirect } from 'next/navigation'

// Una sola ficha: la de Empresa (que ahora incluye oportunidades, tickets,
// tareas y actividad reciente, lo que antes mostraba esta vista 360°).
export default function ClienteDetailRedirect({ params }: { params: { id: string } }) {
  redirect(`/empresas/${params.id}`)
}
