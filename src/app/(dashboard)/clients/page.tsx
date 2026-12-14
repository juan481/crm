import { redirect } from 'next/navigation'

export default function ClientsRedirect() {
  redirect('/empresas?tipo=clientes')
}
