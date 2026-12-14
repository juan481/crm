import { redirect } from 'next/navigation'

export default function ClientDetailRedirect({ params }: { params: { id: string } }) {
  redirect(`/empresas/${params.id}`)
}
