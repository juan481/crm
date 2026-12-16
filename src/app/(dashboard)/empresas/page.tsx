'use client'

import { ESTADOS_COMERCIALES } from '@/lib/estado-comercial'
import { EstadoComercialBadge } from '@/components/empresas/estado-comercial'
import { useRef, useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Plus, Search, Upload, Download, FileDown, Building2, Users, Globe, MapPin, Trash2,
  CheckCircle2, XCircle, Merge, Filter, X, AlertTriangle, UserCheck,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'
import { EmpresaForm } from '@/components/directorio/empresa-form'
import { CONTACTO_BASES_KEY, ImportBaseModal } from '@/components/directorio/contacto-bases'
import { Pagination } from '@/components/ui/table'
import { useAuthStore } from '@/store/auth-store'
import { usePlugin } from '@/hooks/use-plugin'
import { useModuleAccess } from '@/hooks/use-module-access'
import { roleAtLeast } from '@/lib/modules'
import { exportToExcel } from '@/lib/xlsx-export'
import type { Empresa } from '@/types'
import toast from 'react-hot-toast'

const CHUNK = 20

interface OmitidaRow {
  fila: number
  empresa: string
  nombre: string
  apellido: string
  mail: string
  motivo: string
}

interface ImportProgress {
  processed: number
  total: number
  empresasCreadas: number
  empresasExistentes: number
  empresasActualizadas: number
  contactosCreados: number
  contactosActualizados: number
  filasOmitidas: number
  omitidas: OmitidaRow[]
  done?: boolean
  error?: string
  baseName?: string
  agregadosABase?: number
}

export default function EmpresasPage() {
  const router      = useRouter()
  const qc          = useQueryClient()
  const { user }    = useAuthStore()
  const fileRef     = useRef<HTMLInputElement>(null)
  const fileRefDir  = useRef<HTMLInputElement>(null)

  const [searchInput,         setSearchInput]         = useState('')
  const [search,              setSearch]              = useState('')
  const [filterActividadInput,setFilterActividadInput]= useState('')
  const [filterActividad,     setFilterActividad]     = useState('')
  const [filterCiudadInput,   setFilterCiudadInput]   = useState('')
  const [filterCiudad,        setFilterCiudad]        = useState('')
  const [tieneWeb,            setTieneWeb]            = useState('')
  const [esProveedorFilter,   setEsProveedorFilter]   = useState('')  // '' | 'si' | 'no'
  const [estadoFilter,        setEstadoFilter]        = useState('')  // estado comercial | 'ALERTA'
  // Clientes unificados en Empresas (Abba, dic. 2026): ya no hay pantalla
  // aparte — /clientes redirige acá con ?tipo=clientes. "Mi cartera" replica
  // lo que hacía la vieja pantalla Clientes para un Vendedor.
  const [tipo,                setTipo]                = useState<'' | 'clientes' | 'prospectos' | 'proveedores'>('')
  const [cartera,             setCartera]             = useState(false)
  const [showFilters,         setShowFilters]         = useState(false)
  const [page,                setPage]                = useState(1)

  useEffect(() => {
    const t = setTimeout(() => { setSearch(searchInput); setPage(1) }, 300)
    return () => clearTimeout(t)
  }, [searchInput])

  useEffect(() => {
    const t = setTimeout(() => { setFilterActividad(filterActividadInput); setPage(1) }, 400)
    return () => clearTimeout(t)
  }, [filterActividadInput])

  useEffect(() => {
    const t = setTimeout(() => { setFilterCiudad(filterCiudadInput); setPage(1) }, 400)
    return () => clearTimeout(t)
  }, [filterCiudadInput])
  const [showForm,        setShowForm]        = useState(false)
  const [importing,       setImporting]       = useState(false)
  const [deleteId,        setDeleteId]        = useState<string | null>(null)
  const [deleting,        setDeleting]        = useState(false)
  const [progress,        setProgress]        = useState<ImportProgress | null>(null)
  const [pendingDirImport, setPendingDirImport] = useState<{ fileName: string; rows: Record<string, unknown>[] } | null>(null)

  // Merge state
  const [showMerge,    setShowMerge]    = useState(false)
  const [mergePrimary, setMergePrimary] = useState('')
  const [mergeSecond,  setMergeSecond]  = useState('')
  const [merging,      setMerging]      = useState(false)

  // Selección múltiple — para marcar/desmarcar como cliente en lote sin
  // entrar empresa por empresa. Acotada a la página visible a propósito
  // (evita la ambigüedad de "seleccionar los 400 resultados" sin traerlos
  // todos); se limpia sola al cambiar de página o filtro.
  const [selectedIds,   setSelectedIds]   = useState<Set<string>>(new Set())
  const [bulkUpdating,  setBulkUpdating]  = useState(false)

  const canManage = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN'
  // Importar/exportar/unificar duplicados sigue siendo sólo Admin+ (bulk,
  // más sensible) — pero cargar UNA empresa nueva tiene que estar disponible
  // para cualquier rol que ya tenga el módulo habilitado (SELLER por
  // default, o un TECHNICIAN al que un Super Admin se lo haya prendido en
  // Permisos — pedido de Abba, 2026-10-02: "le habilitamos el módulo pero
  // el sistema no los deja cargar clientes"). Ver mismo criterio en
  // empresas/[id]/page.tsx (canSell).
  const hasEmpresasModule = useModuleAccess('empresas')
  const hasClientesModule = useModuleAccess('clientes')
  const canCreate = canManage || (user ? roleAtLeast(user.role, 'SELLER') : false) || hasEmpresasModule === true || hasClientesModule === true
  const { enabled: exportEnabled } = usePlugin('export-data')
  const [exporting, setExporting] = useState(false)

  const activeFilters = [filterActividadInput, filterCiudadInput, tieneWeb, esProveedorFilter, estadoFilter].filter(Boolean).length

  // ?tipo=clientes|prospectos|proveedores (links viejos a /clientes, Dashboard).
  // Se lee de window y no con useSearchParams para no obligar a un Suspense.
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tipo')
    if (t === 'clientes' || t === 'prospectos' || t === 'proveedores') {
      setTipo(t)
      if (t === 'clientes' && user?.role === 'SELLER') setCartera(true)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const aplicarTipo = (p: URLSearchParams) => {
    if (tipo === 'clientes')    p.set('isCliente', 'true')
    if (tipo === 'prospectos')  { p.set('isCliente', 'false'); if (!esProveedorFilter) p.set('esProveedor', 'false') }
    if (tipo === 'proveedores') p.set('esProveedor', 'true')
    if (cartera && user?.role === 'SELLER') p.set('scope', 'cartera')
  }

  const { data, isLoading, isError } = useQuery({
    queryKey: ['empresas', search, filterActividad, filterCiudad, tieneWeb, esProveedorFilter, estadoFilter, tipo, cartera, page],
    queryFn: async () => {
      const p = new URLSearchParams({ page: String(page), limit: '20' })
      if (search.length >= 2)          p.set('search',          search)
      if (filterActividad.length >= 2) p.set('filterActividad', filterActividad)
      if (filterCiudad.length >= 2)    p.set('filterCiudad',    filterCiudad)
      if (tieneWeb)                    p.set('tieneWeb',         tieneWeb)
      if (esProveedorFilter === 'si')  p.set('esProveedor',      'true')
      if (esProveedorFilter === 'no')  p.set('esProveedor',      'false')
      if (estadoFilter === 'ALERTA')   p.set('conAlerta',        '1')
      else if (estadoFilter)           p.set('estadoComercial',  estadoFilter)
      aplicarTipo(p)
      const res = await fetch(`/api/empresas?${p}`)
      if (!res.ok) throw new Error('Error al cargar empresas')
      return res.json()
    },
    staleTime: 30_000,
  })

  // La selección es por página/resultado visible — si cambia el filtro o de
  // página, los ids seleccionados ya no corresponden a lo que se ve.
  useEffect(() => {
    setSelectedIds(new Set())
  }, [search, filterActividad, filterCiudad, tieneWeb, esProveedorFilter, estadoFilter, tipo, cartera, page])

  // All empresas for merge selects (only loaded when merge modal is open) —
  // endpoint liviano, sólo trae lo que este picker usa (id/name/_count).
  const { data: allEmpresasData } = useQuery({
    queryKey: ['empresas-all'],
    queryFn: async () => {
      const res = await fetch('/api/empresas/options')
      if (!res.ok) throw new Error('Error')
      return res.json()
    },
    enabled: showMerge,
    staleTime: 60_000,
  })
  const allEmpresas: Pick<Empresa, 'id' | 'name' | 'isCliente' | '_count'>[] = allEmpresasData?.data ?? []
  const etiquetaMerge = (e: Pick<Empresa, 'name' | 'isCliente' | '_count'>) =>
    `${e.name}${e.isCliente ? ' · cliente' : ''}${e._count?.contactos ? ` (${e._count.contactos} contacto${e._count.contactos !== 1 ? 's' : ''})` : ''}`

  // Abba, dic. 2026: unificar desde la selección de la lista. Con dos
  // marcadas, la principal (la que se conserva) es la que ya es cliente;
  // si ninguna o ambas lo son, la más antigua. Se puede invertir en el modal.
  const abrirMergeDesdeSeleccion = () => {
    const rows = empresas.filter(e => selectedIds.has(e.id))
    if (rows.length !== 2) return
    const [a, b] = rows
    let primary = a, second = b
    if (a.isCliente !== b.isCliente) {
      primary = a.isCliente ? a : b
      second  = a.isCliente ? b : a
    } else if (new Date(b.createdAt).getTime() < new Date(a.createdAt).getTime()) {
      primary = b; second = a
    }
    setMergePrimary(primary.id)
    setMergeSecond(second.id)
    setShowMerge(true)
  }

  const empresas: Empresa[] = data?.data ?? []
  const total: number       = data?.total ?? 0
  const totalPages: number  = data?.totalPages ?? 1

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setImporting(true)
    const fd = new FormData()
    fd.append('file', file)
    try {
      const res  = await fetch('/api/empresas/importar', { method: 'POST', body: fd })
      const json = await res.json()
      if (!res.ok) { toast.error(json.error); return }
      toast.success(json.message)
      qc.invalidateQueries({ queryKey: ['empresas'] })
    } catch {
      toast.error('Error al importar')
    } finally {
      setImporting(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const handleImportDirectorio = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (fileRefDir.current) fileRefDir.current.value = ''

    // xlsx pesa bastante (~500kB) — se carga sólo cuando de verdad se
    // importa un Excel, no en el bundle inicial de esta pantalla.
    const XLSX = await import('xlsx')
    const buffer = await file.arrayBuffer()
    const wb   = XLSX.read(buffer, { type: 'buffer' })
    const ws   = wb.Sheets[wb.SheetNames[0]]
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' })

    if (rows.length === 0) { toast.error('El archivo está vacío'); return }
    // Antes de importar: ¿a qué base de contactos van? (ImportBaseModal)
    setPendingDirImport({ fileName: file.name, rows })
  }

  const runImportDirectorio = async (rows: Record<string, unknown>[], base: { id: string; name: string } | null) => {
    setImporting(true)
    setProgress({ processed: 0, total: rows.length, empresasCreadas: 0, empresasExistentes: 0, empresasActualizadas: 0, contactosCreados: 0, contactosActualizados: 0, filasOmitidas: 0, omitidas: [], baseName: base?.name, agregadosABase: 0 })
    let agregadosABase = 0

    let empresasCreadas      = 0
    let empresasExistentes   = 0
    let empresasActualizadas = 0
    let contactosCreados     = 0
    let contactosActualizados = 0
    let filasOmitidas        = 0
    const omitidas: OmitidaRow[] = []

    try {
      for (let i = 0; i < rows.length; i += CHUNK) {
        const chunk = rows.slice(i, i + CHUNK)
        const res   = await fetch('/api/directorio/importar', {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          body:    JSON.stringify({ rows: chunk, offset: i, baseId: base?.id }),
        })

        if (!res.ok) {
          const j = await res.json().catch(() => ({}))
          setProgress(p => p ? { ...p, error: j.error ?? 'Error en el servidor' } : null)
          return
        }

        const result = await res.json()
        empresasCreadas      += result.empresasCreadas      ?? 0
        empresasExistentes   += result.empresasExistentes   ?? 0
        empresasActualizadas += result.empresasActualizadas ?? 0
        contactosCreados     += result.contactosCreados     ?? 0
        contactosActualizados += result.contactosActualizados ?? 0
        agregadosABase       += result.agregadosABase       ?? 0
        filasOmitidas        += result.filasOmitidas        ?? 0
        if (Array.isArray(result.omitidas)) omitidas.push(...result.omitidas)

        setProgress({
          processed: Math.min(i + CHUNK, rows.length),
          total: rows.length,
          empresasCreadas,
          empresasExistentes,
          empresasActualizadas,
          contactosCreados,
          contactosActualizados,
          filasOmitidas,
          omitidas,
          baseName: base?.name,
          agregadosABase,
        })

        if (i + CHUNK < rows.length) await new Promise(r => setTimeout(r, 300))
      }

      setProgress(p => p ? { ...p, processed: rows.length, done: true, omitidas } : null)
      qc.invalidateQueries({ queryKey: ['empresas'] })
      qc.invalidateQueries({ queryKey: ['contactos'] })
      qc.invalidateQueries({ queryKey: CONTACTO_BASES_KEY })
    } catch {
      toast.error('Error de conexión')
      setProgress(p => p ? { ...p, error: 'Error de conexión' } : null)
    } finally {
      setImporting(false)
    }
  }

  // Exporta TODO lo que matchea los filtros activos (no sólo la página
  // visible) — trae los datos por el mismo endpoint que ya usa el listado,
  // con un límite alto en vez de paginar, y arma el .xlsx en el navegador.
  const handleExport = async () => {
    setExporting(true)
    try {
      const p = new URLSearchParams({ limit: '2000' })
      if (search.length >= 2)          p.set('search',          search)
      if (filterActividad.length >= 2) p.set('filterActividad', filterActividad)
      if (filterCiudad.length >= 2)    p.set('filterCiudad',    filterCiudad)
      if (tieneWeb)                    p.set('tieneWeb',        tieneWeb)
      if (esProveedorFilter === 'si')  p.set('esProveedor',     'true')
      if (esProveedorFilter === 'no')  p.set('esProveedor',     'false')
      if (estadoFilter === 'ALERTA')   p.set('conAlerta',       '1')
      else if (estadoFilter)           p.set('estadoComercial', estadoFilter)
      aplicarTipo(p)
      const res = await fetch(`/api/empresas?${p}`)
      if (!res.ok) throw new Error()
      const json = await res.json()
      const rows: Empresa[] = json.data ?? []
      if (rows.length === 0) { toast.error('No hay empresas para exportar con estos filtros'); return }

      await exportToExcel(
        `empresas-${new Date().toISOString().slice(0, 10)}.xlsx`,
        'Empresas',
        rows.map(e => ({
          Empresa: e.name,
          Actividad: e.activity ?? '',
          Cliente: e.isCliente ? 'Sí' : 'No',
          'Cliente desde': e.clienteDesde ? new Date(e.clienteDesde).toLocaleDateString('es-AR') : '',
          Dirección: e.address ?? '',
          'Código postal': e.codigoPostal ?? '',
          Localidad: e.city ?? '',
          'Provincia/Estado': e.province ?? '',
          País: e.country ?? '',
          Web: e.website ?? '',
          'Monto mensual': e.monthlyAmount ?? '',
          Moneda: e.billingCurrency ?? '',
          Contactos: e._count?.contactos ?? 0,
        }))
      )
      toast.success(`${rows.length} empresa${rows.length !== 1 ? 's' : ''} exportada${rows.length !== 1 ? 's' : ''}`)
    } catch {
      toast.error('Error al exportar')
    } finally {
      setExporting(false)
    }
  }

  // Plantillas descargables — mismas columnas (y sinonimos) que ya acepta
  // cada importador, con una fila de ejemplo para que quede claro el
  // formato esperado. Reusa el mismo generador que "Exportar".
  const handleDownloadTemplateEmpresas = () => {
    exportToExcel('plantilla-empresas.xlsx', 'Empresas', [
      {
        Empresa: 'Municipalidad de Ejemplo',
        Actividad: 'Municipio',
        Domicilio: 'Av. San Martin 123',
        Localidad: 'Santa Rosa',
        Provincia: 'La Pampa',
        Web: 'https://ejemplo.gob.ar',
      },
    ])
  }

  const handleDownloadTemplateDirectorio = () => {
    exportToExcel('plantilla-directorio.xlsx', 'Contactos', [
      {
        Nombre: 'Juan',
        Apellido: 'Perez',
        Empresa: 'Municipalidad de Ejemplo',
        Cargo: 'Intendente',
        Mail: 'juan.perez@ejemplo.gob.ar',
        Telefono: '02302 123456',
        Actividad: 'Municipio',
        Domicilio: 'Av. San Martin 123',
        Localidad: 'Santa Rosa',
        Provincia: 'La Pampa',
        Pais: 'Argentina',
        Web: 'https://ejemplo.gob.ar',
      },
    ])
  }

  const toggleSelected = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  // Marca/desmarca como cliente todas las empresas seleccionadas de una —
  // reusa el mismo PUT que ya usa la ficha individual, una request por
  // empresa (los lotes acá son de a lo sumo 20, el tamaño de una página).
  const handleBulkSetCliente = async (value: boolean) => {
    const rows = empresas.filter(e => selectedIds.has(e.id))
    if (rows.length === 0) return
    setBulkUpdating(true)
    try {
      const results = await Promise.allSettled(
        rows.map(e =>
          fetch(`/api/empresas/${e.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: e.name, isCliente: value }),
          }).then(res => { if (!res.ok) throw new Error() })
        )
      )
      const failed = results.filter(r => r.status === 'rejected').length
      const okCount = rows.length - failed
      if (okCount > 0) {
        toast.success(
          value
            ? `${okCount} empresa${okCount !== 1 ? 's' : ''} marcada${okCount !== 1 ? 's' : ''} como cliente`
            : `${okCount} empresa${okCount !== 1 ? 's' : ''} desmarcada${okCount !== 1 ? 's' : ''} como cliente`
        )
      }
      if (failed > 0) toast.error(`${failed} no se pudo${failed !== 1 ? 'ieron' : ''} actualizar`)
      qc.invalidateQueries({ queryKey: ['empresas'] })
      qc.invalidateQueries({ queryKey: ['empresas-clientes'] })
      setSelectedIds(new Set())
    } finally {
      setBulkUpdating(false)
    }
  }

  const handleDelete = async () => {
    if (!deleteId) return
    setDeleting(true)
    try {
      const res = await fetch(`/api/empresas/${deleteId}`, { method: 'DELETE' })
      const j = await res.json()
      if (res.ok) {
        // pending: true = quedó como pedido de baja (maker-checker, un
        // ADMIN que no es Super Admin) — la empresa sigue existiendo.
        if (j.pending) toast(j.message, { icon: '⏳' })
        else { toast.success(j.message); qc.invalidateQueries({ queryKey: ['empresas'] }) }
      } else {
        toast.error(j.error)
      }
    } catch { toast.error('Error de conexión') }
    finally { setDeleting(false); setDeleteId(null) }
  }

  const handleMerge = async () => {
    if (!mergePrimary || !mergeSecond) { toast.error('Seleccioná las dos empresas'); return }
    setMerging(true)
    try {
      const res = await fetch('/api/empresas/merge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ primaryId: mergePrimary, secondaryId: mergeSecond }),
      })
      const j = await res.json()
      if (!res.ok) { toast.error(j.error); return }
      toast.success(j.message)
      qc.invalidateQueries({ queryKey: ['empresas'] })
      qc.invalidateQueries({ queryKey: ['empresas-all'] })
      setShowMerge(false)
      setMergePrimary('')
      setMergeSecond('')
    } catch { toast.error('Error de conexión') }
    finally { setMerging(false) }
  }

  const clearFilters = () => {
    setFilterActividadInput('')
    setFilterActividad('')
    setFilterCiudadInput('')
    setFilterCiudad('')
    setTieneWeb('')
    setEsProveedorFilter('')
    setEstadoFilter('')
    setPage(1)
  }

  const pct = progress && progress.total > 0
    ? Math.round((progress.processed / progress.total) * 100)
    : 0

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold" style={{ color: 'var(--color-text)' }}>Empresas</h1>
          <p className="text-sm mt-0.5" style={{ color: 'var(--color-text-muted)' }}>
            Clientes, prospectos y proveedores en un solo lugar, con sus contactos
          </p>
        </div>
        <div className="flex gap-2 flex-wrap">
          {exportEnabled && (
            <Button variant="outline" size="sm" onClick={handleExport} disabled={exporting}>
              <Download size={14} /> {exporting ? 'Exportando...' : 'Exportar'}
            </Button>
          )}
          {canManage && (
            <>
              <input ref={fileRef}    type="file" accept=".xlsx,.xls" className="hidden" onChange={handleImport} />
              <input ref={fileRefDir} type="file" accept=".xlsx,.xls" className="hidden" onChange={handleImportDirectorio} />
              <div className="flex items-stretch rounded-xl overflow-hidden" style={{ border: '1px solid var(--color-border-strong)' }}>
                <button
                  onClick={() => fileRef.current?.click()}
                  disabled={importing}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 text-sm transition-colors hover:bg-[var(--color-surface-raised)] disabled:opacity-50"
                  style={{ color: 'var(--color-text)' }}
                >
                  <Upload size={14} /> Solo empresas
                </button>
                <button
                  onClick={handleDownloadTemplateEmpresas}
                  title="Descargar plantilla de ejemplo"
                  className="flex items-center px-2 transition-colors hover:bg-[var(--color-surface-raised)]"
                  style={{ color: 'var(--color-text-muted)', borderLeft: '1px solid var(--color-border-strong)' }}
                >
                  <FileDown size={13} />
                </button>
              </div>
              <div className="flex items-stretch rounded-xl overflow-hidden" style={{ border: '1px solid var(--color-border-strong)' }}>
                <button
                  onClick={() => fileRefDir.current?.click()}
                  disabled={importing}
                  className="flex items-center gap-1.5 px-4 py-2 text-sm transition-colors hover:bg-[var(--color-surface-raised)] disabled:opacity-50"
                  style={{ color: 'var(--color-text)' }}
                >
                  <Upload size={15} />
                  {importing ? 'Importando...' : 'Importar directorio (empresas + contactos)'}
                </button>
                <button
                  onClick={handleDownloadTemplateDirectorio}
                  title="Descargar plantilla de ejemplo"
                  className="flex items-center px-2 transition-colors hover:bg-[var(--color-surface-raised)]"
                  style={{ color: 'var(--color-text-muted)', borderLeft: '1px solid var(--color-border-strong)' }}
                >
                  <FileDown size={13} />
                </button>
              </div>
              <Button variant="outline" onClick={() => setShowMerge(true)}>
                <Merge size={14} /> Unificar duplicados
              </Button>
            </>
          )}
          {canCreate && (
            <Button onClick={() => setShowForm(true)}>
              <Plus size={15} /> Nueva empresa
            </Button>
          )}
        </div>
      </div>

      {/* Tipo: todas / clientes / prospectos / proveedores (Abba, dic. 2026) */}
      <div className="flex items-center gap-3 flex-wrap">
        <div role="tablist" aria-label="Tipo de empresa" className="inline-flex rounded-xl p-1 gap-1" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)' }}>
          {([
            ['', 'Todas'],
            ['clientes', 'Clientes'],
            ['prospectos', 'Prospectos'],
            ['proveedores', 'Proveedores'],
          ] as const).map(([v, label]) => (
            <button key={v || 'todas'} type="button" role="tab" aria-selected={tipo === v}
              onClick={() => { setTipo(v); setPage(1); if (v !== 'clientes') setCartera(false) }}
              className="px-3.5 py-1.5 text-sm font-medium rounded-lg transition-colors"
              style={tipo === v
                ? { background: 'var(--color-primary)', color: '#fff' }
                : { color: 'var(--color-text-muted)' }}>
              {label}
            </button>
          ))}
        </div>
        {user?.role === 'SELLER' && (
          <label className="flex items-center gap-2 text-sm" style={{ color: 'var(--color-text)' }}>
            <input type="checkbox" className="w-4 h-4" checked={cartera} onChange={e => { setCartera(e.target.checked); setPage(1) }} />
            Sólo mi cartera
          </label>
        )}
        {typeof data?.total === 'number' && (
          <span className="text-sm" style={{ color: 'var(--color-text-muted)' }}>{data.total} {data.total === 1 ? 'resultado' : 'resultados'}</span>
        )}
      </div>

      {/* Search + filter toggle */}
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex-1 min-w-[220px] max-w-sm">
          <Input
            placeholder="Buscar por nombre, actividad, ciudad, contacto..."
            value={searchInput}
            onChange={e => setSearchInput(e.target.value)}
            leftIcon={<Search size={15} />}
          />
        </div>
        <button
          onClick={() => setShowFilters(v => !v)}
          className="flex items-center gap-1.5 text-sm px-3 py-2 rounded-xl transition-colors border"
          style={{
            border: '1px solid var(--color-border-strong)',
            background: showFilters || activeFilters > 0 ? 'var(--color-primary)' : 'var(--color-surface)',
            color: showFilters || activeFilters > 0 ? '#fff' : 'var(--color-text-muted)',
          }}
        >
          <Filter size={14} />
          Filtros
          {activeFilters > 0 && (
            <span className="ml-1 bg-white text-[var(--color-primary)] text-xs font-bold rounded-full w-4 h-4 flex items-center justify-center">
              {activeFilters}
            </span>
          )}
        </button>
      </div>

      {/* Filter panel */}
      {showFilters && (
        <div className="rounded-xl p-4 space-y-3" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)' }}>
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--color-text-muted)' }}>Filtros específicos</span>
            {activeFilters > 0 && (
              <button onClick={clearFilters} className="flex items-center gap-1 text-xs hover:opacity-80" style={{ color: 'var(--color-primary)' }}>
                <X size={12} /> Limpiar filtros
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1" style={{ color: 'var(--color-text-muted)' }}>Actividad</label>
              <Input
                placeholder="Ej: Seguridad electrónica"
                value={filterActividadInput}
                onChange={e => setFilterActividadInput(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1" style={{ color: 'var(--color-text-muted)' }}>¿Es proveedor?</label>
              <select
                value={esProveedorFilter}
                onChange={e => { setEsProveedorFilter(e.target.value); setPage(1) }}
                className="w-full appearance-none rounded-xl px-3 py-2 text-sm outline-none transition-all"
                style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border-strong)', color: 'var(--color-text)' }}
              >
                <option value="">Todas</option>
                <option value="si">Sólo proveedores</option>
                <option value="no">Sin proveedores</option>
              </select>
            </div>
            <div>
              <label htmlFor="empresas-estado" className="block text-xs font-medium mb-1" style={{ color: 'var(--color-text-muted)' }}>Estado comercial</label>
              <select
                id="empresas-estado"
                value={estadoFilter}
                onChange={e => { setEstadoFilter(e.target.value); setPage(1) }}
                className="w-full appearance-none rounded-xl px-3 py-2 text-sm outline-none transition-all"
                style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border-strong)', color: 'var(--color-text)' }}
              >
                <option value="">Todos</option>
                {ESTADOS_COMERCIALES.map(es => <option key={es.id} value={es.id}>{es.label}</option>)}
                <option value="ALERTA">Con alerta interna</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1" style={{ color: 'var(--color-text-muted)' }}>Localidad</label>
              <Input
                placeholder="Ej: Córdoba, Rosario..."
                value={filterCiudadInput}
                onChange={e => setFilterCiudadInput(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1" style={{ color: 'var(--color-text-muted)' }}>¿Tiene web?</label>
              <select
                value={tieneWeb}
                onChange={e => { setTieneWeb(e.target.value); setPage(1) }}
                className="w-full appearance-none rounded-xl px-3 py-2 text-sm outline-none transition-all"
                style={{
                  background: 'var(--color-surface)',
                  border: '1px solid var(--color-border-strong)',
                  color: 'var(--color-text)',
                }}
              >
                <option value="">Todos</option>
                <option value="si">Sí (tiene web)</option>
                <option value="no">No (sin web)</option>
              </select>
            </div>
          </div>
        </div>
      )}

      {isError && (
        <div className="flex items-center gap-3 p-4 rounded-xl text-sm" style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.2)', color: '#f87171' }}>
          <AlertTriangle size={16} />
          Error al cargar los datos. Intentá de nuevo.
        </div>
      )}

      {/* Bulk action bar — sólo con algo seleccionado, para no marcar/quitar
          cliente una por una desde el directorio */}
      {canManage && selectedIds.size > 0 && (
        <div className="flex items-center justify-between gap-3 rounded-xl px-4 py-3 flex-wrap"
          style={{ background: 'var(--color-primary)', color: '#fff' }}>
          <span className="text-sm font-medium">
            {selectedIds.size} empresa{selectedIds.size !== 1 ? 's' : ''} seleccionada{selectedIds.size !== 1 ? 's' : ''}
          </span>
          <div className="flex items-center gap-2 flex-wrap">
            {selectedIds.size === 2 && (
              <Button size="sm" variant="secondary" disabled={bulkUpdating} onClick={abrirMergeDesdeSeleccion}>
                <Merge size={14} /> Unificar estas 2
              </Button>
            )}
            <Button size="sm" variant="secondary" disabled={bulkUpdating} onClick={() => handleBulkSetCliente(true)}>
              <UserCheck size={14} /> Marcar como cliente
            </Button>
            <Button size="sm" variant="outline" disabled={bulkUpdating} onClick={() => handleBulkSetCliente(false)}
              style={{ borderColor: 'rgba(255,255,255,0.4)', color: '#fff' }}>
              Quitar de clientes
            </Button>
            <button
              onClick={() => setSelectedIds(new Set())}
              disabled={bulkUpdating}
              className="text-xs underline opacity-90 hover:opacity-100 px-1"
            >
              Cancelar selección
            </button>
          </div>
        </div>
      )}

      {/* Table */}
      {/* overflow-x-auto, no overflow-hidden: las columnas ya se ocultan
          progresivamente en mobile (md/lg), pero un nombre de empresa
          excepcionalmente largo en la columna que SIEMPRE queda visible
          igual podía angostarse mal o recortarse en vez de poder scrollear —
          mismo criterio ya aplicado en src/components/ui/table.tsx. */}
      <div className="rounded-2xl overflow-x-auto" style={{ border: '1px solid var(--color-border)' }}>
        <table className="w-full text-sm">
          <thead>
            <tr style={{ background: 'var(--color-surface-raised)', borderBottom: '1px solid var(--color-border)' }}>
              {canManage && (
                <th className="px-3 py-3 w-10">
                  <input
                    type="checkbox"
                    className="rounded cursor-pointer"
                    checked={empresas.length > 0 && empresas.every(e => selectedIds.has(e.id))}
                    onChange={e => {
                      if (e.target.checked) setSelectedIds(new Set(empresas.map(e => e.id)))
                      else setSelectedIds(new Set())
                    }}
                    title="Seleccionar todas"
                  />
                </th>
              )}
              <th className="px-4 py-3 text-left font-semibold" style={{ color: 'var(--color-text-muted)' }}>Empresa</th>
              <th className="px-4 py-3 text-left font-semibold hidden md:table-cell" style={{ color: 'var(--color-text-muted)' }}>Actividad</th>
              <th className="px-4 py-3 text-left font-semibold hidden lg:table-cell" style={{ color: 'var(--color-text-muted)' }}>Localidad</th>
              <th className="px-4 py-3 text-left font-semibold hidden lg:table-cell" style={{ color: 'var(--color-text-muted)' }}>Web</th>
              <th className="px-4 py-3 text-center font-semibold" style={{ color: 'var(--color-text-muted)' }}>Contactos</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              Array.from({ length: 5 }).map((_, i) => (
                <tr key={i} style={{ borderBottom: '1px solid var(--color-border)' }}>
                  {Array.from({ length: canManage ? 7 : 6 }).map((_, j) => (
                    <td key={j} className="px-4 py-3">
                      <div className="h-4 rounded animate-pulse" style={{ background: 'var(--color-border)', width: j === 0 ? '60%' : '40%' }} />
                    </td>
                  ))}
                </tr>
              ))
            ) : empresas.length === 0 ? (
              <tr>
                <td colSpan={canManage ? 7 : 6} className="px-4 py-12 text-center" style={{ color: 'var(--color-text-muted)' }}>
                  <Building2 size={32} className="mx-auto mb-3 opacity-30" />
                  <p className="font-medium">No hay empresas aún</p>
                  <p className="text-xs mt-1">Cargá una manualmente o importá un Excel</p>
                </td>
              </tr>
            ) : (
              empresas.map(e => (
                <tr
                  key={e.id}
                  className={`cursor-pointer transition-colors ${selectedIds.has(e.id) ? 'bg-[var(--color-primary)]/5' : 'hover:bg-[var(--color-surface-raised)]'}`}
                  style={{ borderBottom: '1px solid var(--color-border)' }}
                  onClick={() => router.push(`/empresas/${e.id}`)}
                >
                  {canManage && (
                    <td className="px-3 py-3" onClick={ev => ev.stopPropagation()}>
                      <input
                        type="checkbox"
                        className="rounded cursor-pointer"
                        checked={selectedIds.has(e.id)}
                        onChange={() => toggleSelected(e.id)}
                      />
                    </td>
                  )}
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                        style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)' }}>
                        <Building2 size={14} style={{ color: 'var(--color-text-muted)' }} />
                      </div>
                      <span className="font-medium" style={{ color: 'var(--color-text)' }}>{e.name}</span>
                      <EstadoComercialBadge estado={e.estadoEfectivo} manual={!!e.estadoComercial} />
                      {e.alertaInterna && <AlertTriangle size={14} className="shrink-0" style={{ color: '#dc2626' }} aria-label={`Alerta interna: ${e.alertaInterna}`} />}
                    </div>
                  </td>
                  <td className="px-4 py-3 hidden md:table-cell" style={{ color: 'var(--color-text-muted)' }}>
                    {e.activity ?? '—'}
                  </td>
                  <td className="px-4 py-3 hidden lg:table-cell" style={{ color: 'var(--color-text-muted)' }}>
                    {e.city && e.province ? (
                      <span className="flex items-center gap-1">
                        <MapPin size={12} /> {e.city}, {e.province}
                      </span>
                    ) : e.city || e.province || '—'}
                  </td>
                  <td className="px-4 py-3 hidden lg:table-cell" style={{ color: 'var(--color-text-muted)' }}>
                    {e.website ? (
                      <a
                        href={e.website.startsWith('http') ? e.website : `https://${e.website}`}
                        target="_blank" rel="noopener noreferrer"
                        onClick={ev => ev.stopPropagation()}
                        className="flex items-center gap-1 hover:underline"
                        style={{ color: 'var(--color-primary)' }}
                      >
                        <Globe size={12} /> {e.website.replace(/^https?:\/\//, '')}
                      </a>
                    ) : '—'}
                  </td>
                  <td className="px-4 py-3 text-center">
                    <span className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-full"
                      style={{ background: 'var(--color-surface-raised)', color: 'var(--color-text-muted)' }}>
                      <Users size={11} /> {e._count?.contactos ?? 0}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right" onClick={ev => ev.stopPropagation()}>
                    {canManage && (
                      <button
                        onClick={() => setDeleteId(e.id)}
                        className="p-1.5 rounded-lg transition-colors hover:bg-red-500/10 hover:text-red-400"
                        style={{ color: 'var(--color-text-muted)' }}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <Pagination page={page} totalPages={totalPages} total={total} limit={20} onPageChange={setPage} />
      )}

      {/* Create modal */}
      <ImportBaseModal
        open={!!pendingDirImport}
        fileName={pendingDirImport?.fileName ?? ''}
        rowCount={pendingDirImport?.rows.length ?? 0}
        onCancel={() => setPendingDirImport(null)}
        onConfirm={(base) => {
          const rows = pendingDirImport?.rows ?? []
          setPendingDirImport(null)
          runImportDirectorio(rows, base)
        }}
      />

      <Modal open={showForm} onClose={() => setShowForm(false)} title="Nueva empresa" size="md">
        <EmpresaForm onSuccess={() => { setShowForm(false); qc.invalidateQueries({ queryKey: ['empresas'] }) }} />
      </Modal>

      {/* Delete confirm */}
      <Modal open={!!deleteId} onClose={() => setDeleteId(null)} title="Eliminar empresa" size="sm">
        <p className="text-sm mb-4" style={{ color: 'var(--color-text-muted)' }}>
          ¿Eliminás esta empresa? Los contactos vinculados quedarán sin vínculo.
        </p>
        <div className="flex justify-end gap-3">
          <Button variant="outline" onClick={() => setDeleteId(null)}>Cancelar</Button>
          <Button variant="danger" onClick={handleDelete} disabled={deleting}>
            {deleting ? 'Eliminando...' : 'Eliminar'}
          </Button>
        </div>
      </Modal>

      {/* Merge modal */}
      <Modal open={showMerge} onClose={() => { setShowMerge(false); setMergePrimary(''); setMergeSecond('') }} title="Unificar empresas duplicadas" size="sm">
        <div className="space-y-4">
          <p className="text-sm" style={{ color: 'var(--color-text-muted)' }}>
            Seleccioná las dos empresas a unificar. La <strong>empresa principal</strong> conserva su nombre y sus datos tienen prioridad. Todo lo de la empresa a eliminar (contactos, facturas, servicios, tareas, oportunidades, tickets, cotizaciones, notas, accesos al portal y compras) pasa a la principal antes de borrarla — no se pierde nada. Si una de las dos es cliente, conviene que sea la principal.
          </p>

          <div>
            <label className="block text-sm font-medium mb-1" style={{ color: 'var(--color-text)' }}>
              Empresa principal (se conserva)
            </label>
            <select
              value={mergePrimary}
              onChange={e => setMergePrimary(e.target.value)}
              className="w-full appearance-none rounded-xl px-3 py-2.5 text-sm outline-none"
              style={{
                background: 'var(--color-surface)',
                border: '1px solid var(--color-border-strong)',
                color: 'var(--color-text)',
              }}
            >
              <option value="">— Seleccionar empresa principal —</option>
              {allEmpresas.map(e => (
                <option key={e.id} value={e.id} disabled={e.id === mergeSecond}>
                  {etiquetaMerge(e)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium mb-1" style={{ color: 'var(--color-text)' }}>
              Empresa a eliminar (se fusiona en la principal)
            </label>
            <select
              value={mergeSecond}
              onChange={e => setMergeSecond(e.target.value)}
              className="w-full appearance-none rounded-xl px-3 py-2.5 text-sm outline-none"
              style={{
                background: 'var(--color-surface)',
                border: '1px solid var(--color-border-strong)',
                color: 'var(--color-text)',
              }}
            >
              <option value="">— Seleccionar empresa a eliminar —</option>
              {allEmpresas.map(e => (
                <option key={e.id} value={e.id} disabled={e.id === mergePrimary}>
                  {etiquetaMerge(e)}
                </option>
              ))}
            </select>
          </div>

          {mergePrimary && mergeSecond && (
            <button
              type="button"
              onClick={() => { setMergePrimary(mergeSecond); setMergeSecond(mergePrimary) }}
              className="text-xs underline"
              style={{ color: 'var(--color-primary)' }}
            >
              Invertir: conservar la otra
            </button>
          )}

          {mergePrimary && mergeSecond && allEmpresas.find(e => e.id === mergeSecond)?.isCliente && !allEmpresas.find(e => e.id === mergePrimary)?.isCliente && (
            <div className="rounded-xl p-3 text-xs" style={{ background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(245,158,11,0.3)', color: '#b45309' }}>
              Ojo: vas a eliminar la que es cliente y conservar el prospecto. La principal queda marcada como cliente igual, pero se queda con el nombre del prospecto.
            </div>
          )}

          {mergePrimary && mergeSecond && (
            <div className="rounded-xl p-3 text-xs" style={{ background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.2)', color: '#ef4444' }}>
              La empresa "{allEmpresas.find(e => e.id === mergeSecond)?.name}" será <strong>eliminada permanentemente</strong>. Todo lo suyo pasará a "{allEmpresas.find(e => e.id === mergePrimary)?.name}".
            </div>
          )}

          <div className="flex justify-end gap-3 pt-1">
            <Button variant="outline" onClick={() => { setShowMerge(false); setMergePrimary(''); setMergeSecond('') }}>
              Cancelar
            </Button>
            <Button
              variant="danger"
              onClick={handleMerge}
              disabled={merging || !mergePrimary || !mergeSecond}
            >
              {merging ? 'Unificando...' : 'Unificar empresas'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Import progress modal */}
      <Modal
        open={!!progress}
        onClose={() => { if (progress?.done || progress?.error) setProgress(null) }}
        title="Importando directorio"
        size="sm"
        showClose={!!(progress?.done || progress?.error)}
      >
        {progress && (
          <div className="space-y-5">
            <div>
              <div className="flex justify-between text-xs mb-2" style={{ color: 'var(--color-text-muted)' }}>
                <span>{progress.done ? 'Completado' : `Procesando fila ${progress.processed} de ${progress.total}...`}</span>
                <span>{pct}%</span>
              </div>
              <div className="w-full h-2 rounded-full overflow-hidden" style={{ background: 'var(--color-border)' }}>
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${pct}%`,
                    background: progress.error ? '#ef4444' : progress.done ? '#10b981' : 'var(--color-primary)',
                  }}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {[
                { label: 'Empresas nuevas',       value: progress.empresasCreadas,       color: '#10b981' },
                { label: 'Empresas actualizadas', value: progress.empresasActualizadas,  color: '#f59e0b' },
                { label: 'Contactos creados',     value: progress.contactosCreados,      color: 'var(--color-primary)' },
                { label: 'Contactos actualizados',value: progress.contactosActualizados, color: '#f59e0b' },
                { label: 'Filas omitidas',        value: progress.filasOmitidas,         color: 'var(--color-text-muted)' },
              ].map(s => (
                <div key={s.label} className="rounded-xl p-3 text-center"
                  style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)' }}>
                  <p className="text-xl font-bold" style={{ color: s.color }}>{s.value}</p>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--color-text-muted)' }}>{s.label}</p>
                </div>
              ))}
            </div>

            {progress.baseName && (
              <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                Base <span className="font-medium" style={{ color: 'var(--color-text)' }}>{progress.baseName}</span>: {progress.agregadosABase ?? 0} contacto{progress.agregadosABase !== 1 ? 's' : ''} sumado{progress.agregadosABase !== 1 ? 's' : ''} (nuevos + ya existentes)
              </p>
            )}
            {progress.done && (
              <div className="flex items-center gap-2 text-sm font-medium" style={{ color: '#10b981' }}>
                <CheckCircle2 size={16} /> Importación completada exitosamente
              </div>
            )}
            {progress.done && progress.omitidas.length > 0 && (
              <div className="rounded-xl p-3 space-y-2" style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)' }}>
                <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                  {progress.omitidas.length} fila{progress.omitidas.length !== 1 ? 's' : ''} no se cargaron. Descargá el detalle para ver cuáles y por qué.
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  leftIcon={<Download size={14} />}
                  onClick={() => exportToExcel(
                    `filas-omitidas-${new Date().toISOString().slice(0, 10)}.xlsx`,
                    'Omitidas',
                    progress.omitidas.map(o => ({
                      'Fila del Excel': o.fila,
                      'Empresa': o.empresa,
                      'Nombre': o.nombre,
                      'Apellido': o.apellido,
                      'Mail': o.mail,
                      'Motivo': o.motivo,
                    })),
                  )}
                >
                  Descargar filas omitidas ({progress.omitidas.length})
                </Button>
              </div>
            )}
            {progress.error && (
              <div className="flex items-center gap-2 text-sm font-medium text-red-500">
                <XCircle size={16} /> {progress.error}
              </div>
            )}
            {!progress.done && !progress.error && (
              <p className="text-xs text-center" style={{ color: 'var(--color-text-muted)' }}>
                No cierres esta ventana mientras se importa...
              </p>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}
