import { redirect } from 'next/navigation'

// Clientes vive dentro de Empresas desde dic. 2026 (pedido de Abba: no
// distinguir entre clientes y empresas, filtrarlos dentro de Empresas).
// Se mantiene la ruta para links, favoritos y accesos directos viejos.
export default function ClientesRedirect() {
  redirect('/empresas?tipo=clientes')
}
