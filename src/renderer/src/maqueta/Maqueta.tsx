/**
 * BONK Móvil (rama `movil`, 21/12/2026). Empezó como maqueta; desde el 21/12 por la
 * noche es la página del móvil y guarda de verdad (lo pidió él: «conéctalo todo»).
 *
 * Él lo pidió: «en lugar de hacer cuatro cosas para salir del paso, replantear el
 * diseño para adaptarlo al móvil». Esto es la propuesta, pensada para el iPhone
 * desde cero y no encogiendo la del PC. Se abre con el mismo enlace y `&maqueta`
 * al final; lo de siempre sigue igual.
 *
 * Lee y escribe con las mismas funciones que BONK del PC (brain-ii-movil/bonk.ts):
 * cada botón manda lo mismo que su gemelo del escritorio.
 *
 * Pestañas: cinco, tras la investigación (Apple: no más de cinco ni «Más»;
 * Money Flow junta presupuestos y objetivos en «Plan»). Lo eligió él:
 * Movimientos, Programados, Cuentas, Informes y Plan (Presupuestos | Ahorro |
 * Deudas). Categorías, a un toque desde Informes. Meses en tira deslizable.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode, type TouchEvent } from 'react'
import { createPortal } from 'react-dom'
import { Icon, PALETTE, ALL_ICONS, ACCOUNT_ICONS } from '@/components/Icon'
import { formatMoney } from '@shared/money'
import { AVISO_CERCA } from '@shared/presupuestos'
import { findLender, LENDERS } from '@shared/lenders'
import { parseAmount } from '@shared/money'
import { ColaDeAvisos, encolar, useAvisos } from './Avisos'
import { BarraCuotas } from '@/components/ui'
import { today } from '@shared/dates'
import { CADENCIAS, describeFrequency } from '@/lib/frecuencias'
import type {
  AccountType,
  AccountWithBalance,
  Category,
  CategoryTotal,
  DebtProgress,
  EstadoPresupuesto,
  FilterTotals,
  ProjectedTransaction,
  GoalProgress,
  MonthlyPoint,
  PuntoPatrimonio,
  ScheduledOccurrence,
  ScheduledView,
  TransactionView
} from '@shared/types'
import './maqueta.css'

type Pestaña = 'mov' | 'prog' | 'cuentas' | 'informes' | 'plan'

const PESTAÑAS: Array<{ id: Pestaña; nombre: string; icono: string }> = [
  { id: 'mov', nombre: 'Movimientos', icono: 'list' },
  { id: 'prog', nombre: 'Programados', icono: 'calendar' },
  { id: 'cuentas', nombre: 'Cuentas', icono: 'wallet' },
  { id: 'informes', nombre: 'Informes', icono: 'chart' },
  { id: 'plan', nombre: 'Plan', icono: 'target' }
]

const EUR = 'EUR'
const dinero = (m: number, signo = false): string => formatMoney(m, EUR, { sign: signo })

/* ---------- Fechas ---------- */

function mesDe(iso: string): string {
  return iso.slice(0, 7)
}
function limitesMes(mes: string): { from: string; to: string } {
  const [a, m] = mes.split('-').map(Number)
  const ultimo = new Date(a, m, 0).getDate()
  return { from: `${mes}-01`, to: `${mes}-${String(ultimo).padStart(2, '0')}` }
}
function nombreMes(mes: string): string {
  const [a, m] = mes.split('-').map(Number)
  const t = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' }).format(new Date(a, m - 1, 1))
  return t.charAt(0).toUpperCase() + t.slice(1)
}
function sumarDias(iso: string, n: number): string {
  const d = new Date(iso + 'T12:00:00')
  d.setDate(d.getDate() + n)
  return d.toISOString().slice(0, 10)
}
function nombreDia(iso: string): string {
  const hoy = today()
  if (iso === hoy) return 'Hoy'
  if (iso === sumarDias(hoy, -1)) return 'Ayer'
  if (iso === sumarDias(hoy, 1)) return 'Mañana'
  const t = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'short' })
    .format(new Date(iso + 'T12:00:00'))
    .replace('.', '')
  return t.charAt(0).toUpperCase() + t.slice(1)
}
function diaCorto(iso: string): { dia: string; mes: string } {
  const d = new Date(iso + 'T12:00:00')
  return {
    dia: String(d.getDate()),
    // Si no es de este año, con el año: «11 DIC» a secas parecería el de ahora.
    mes:
      new Intl.DateTimeFormat('es-ES', { month: 'short' }).format(d).replace('.', '').toUpperCase() +
      (iso.slice(0, 4) !== today().slice(0, 4) ? ` ${iso.slice(2, 4)}` : '')
  }
}

/* ---------- Piezas ---------- */

function tinta(color: string | null | undefined): string | undefined {
  const hex = /^#?([0-9a-f]{6})$/i.exec(color ?? '')
  if (!hex) return undefined
  const n = parseInt(hex[1], 16)
  const luz = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255
  return luz > 0.68 ? '#15171b' : '#fff'
}

/** Los mismos que el escritorio: azul para los traspasos, gris si no hay categoría. */
const TRASPASO = '#0A84FF'
const SIN_COLOR = '#8E8E93'

function Ficha({ icono, color, tam = 40 }: { icono: string | null; color: string | null; tam?: number }): ReactNode {
  const tono = color ?? SIN_COLOR
  const negro = tono.toUpperCase() === '#1C1C1E'
  return (
    <span
      className={`mq-ficha${negro ? ' negra' : ''}`}
      style={{ width: tam, height: tam, background: negro ? '#000' : tono, color: tinta(tono) }}
    >
      <Icon name={icono ?? 'tag'} size={Math.round(tam * 0.5)} strokeWidth={1.9} />
    </span>
  )
}

/**
 * Una cifra con el color del escritorio: verde lo que entra, rojo lo que sale, y
 * el traspaso en gris apagado. `plano` es una cifra que solo informa (un total,
 * lo pagado), en el color del texto y sin signo.
 */
function Importe({ m, tipo, grande }: { m: number; tipo?: string; grande?: boolean }): ReactNode {
  const clase = tipo === 'plano' ? 'plano' : tipo === 'transfer' ? 'neutro' : m < 0 ? 'neg' : m > 0 ? 'pos' : 'neutro'
  const signo = m > 0 && tipo !== 'transfer' && tipo !== 'plano'
  return <span className={`mq-importe ${clase}${grande ? ' grande' : ''}`}>{dinero(m, signo)}</span>
}

/**
 * El tono del saldo, con la regla del escritorio: rojo en negativo, ámbar si
 * alguna de las cuentas que suma está por debajo de su aviso, verde en positivo.
 */
function tonoSaldo(valor: number, cuentas: AccountWithBalance[]): string {
  if (valor < 0) return 'neg'
  if (cuentas.some((c) => c.lowBalanceThreshold > 0 && c.balance < c.lowBalanceThreshold)) return 'aviso'
  return valor > 0 ? 'pos' : ''
}

/**
 * Las barras del escritorio (lo pidió él: «mismo estilo que en escritorio»):
 * - `progreso` es `ProgressBar`: 8 px, redonda; con `rojoDesde`, lo que pasa de
 *   esa raya va en rojo y la raya negra marca el límite (presupuestos, al 80 %).
 * - `reparto` es la `.cat-bar` de Informes: 6 px y esquinas de 3 px.
 */
function Barra({
  pct,
  color,
  rojoDesde,
  reparto
}: {
  pct: number
  color?: string
  rojoDesde?: number
  reparto?: boolean
}): ReactNode {
  const tope = Math.min(100, Math.max(0, pct))
  const lleno = rojoDesde != null ? Math.min(tope, rojoDesde) : tope
  const exceso = rojoDesde != null && tope > rojoDesde ? tope - rojoDesde : 0
  return (
    <div className={`mq-barra${reparto ? ' reparto' : ''}`}>
      <div className={exceso > 0 ? 'a-escuadra' : undefined} style={{ width: `${lleno}%`, background: color }} />
      {exceso > 0 && <div className="exceso" style={{ left: `${rojoDesde}%`, width: `${exceso}%` }} />}
      {rojoDesde != null && rojoDesde > 0 && rojoDesde < 100 && <div className="marca" style={{ left: `${rojoDesde}%` }} />}
    </div>
  )
}

/** Los meses en fila, como Money Flow: se desliza con el dedo y se toca el que se quiere.
 *  Solo los del año en curso (lo pidió él); los que aún no han llegado, apagados. */
function SelectorMes({ mes, cambiar }: { mes: string; cambiar: (m: string) => void }): ReactNode {
  const actual = mesDe(today())
  const año = actual.slice(0, 4)
  const meses = Array.from({ length: 12 }, (_, i) => `${año}-${String(i + 1).padStart(2, '0')}`)
  const tira = useRef<HTMLDivElement>(null)
  const primera = useRef(true)
  useEffect(() => {
    const t = tira.current
    const el = t?.querySelector<HTMLElement>('.activo')
    if (!t || !el) return
    const dentro = el.getBoundingClientRect().left - t.getBoundingClientRect().left + t.scrollLeft
    t.scrollTo({ left: dentro - (t.clientWidth - el.offsetWidth) / 2, behavior: primera.current ? 'auto' : 'smooth' })
    primera.current = false
  }, [mes])
  return (
    <div className="mq-meses" ref={tira}>
      {meses.map((m) => {
        const [a, n] = m.split('-').map(Number)
        const corto = new Intl.DateTimeFormat('es-ES', { month: 'short' }).format(new Date(a, n - 1, 1)).replace('.', '')
        return (
          <button key={m} className={m === mes ? 'activo' : undefined} disabled={m > actual} onClick={() => cambiar(m)}>
            {corto.charAt(0).toUpperCase() + corto.slice(1)}
          </button>
        )
      })}
    </div>
  )
}

function Hoja({ titulo, cerrar, children, pie }: { titulo: string; cerrar: () => void; children: ReactNode; pie?: ReactNode }): ReactNode {
  /*
   * El asa (y la cabecera) se arrastran hacia abajo, como las hojas del iPhone
   * (lo pidió él): la hoja sigue al dedo y, al soltar, se cierra si ha bajado
   * bastante o se ha lanzado deprisa; si no, vuelve a su sitio. Se mueve a mano
   * con `style` para no repintar React en cada fotograma del dedo.
   */
  const velo = useRef<HTMLDivElement>(null)
  const hoja = useRef<HTMLDivElement>(null)
  const agarre = useRef<{ y: number; t: number; dy: number } | null>(null)
  const mover = (dy: number, suave: boolean): void => {
    const h = hoja.current
    const v = velo.current
    if (!h || !v) return
    const transicion = suave ? '0.22s cubic-bezier(0.2, 0.9, 0.3, 1)' : 'none'
    h.style.transition = suave ? `transform ${transicion}` : 'none'
    v.style.transition = suave ? `background-color ${transicion}` : 'none'
    h.style.transform = dy ? `translateY(${dy}px)` : ''
    const alto = h.offsetHeight || 1
    v.style.backgroundColor = `rgb(0 0 0 / ${0.5 * Math.max(0, 1 - dy / alto)})`
  }
  const empezar = (e: TouchEvent<HTMLDivElement>): void => {
    agarre.current = { y: e.touches[0].clientY, t: performance.now(), dy: 0 }
  }
  const arrastrar = (e: TouchEvent<HTMLDivElement>): void => {
    const a = agarre.current
    if (!a) return
    a.dy = Math.max(0, e.touches[0].clientY - a.y)
    mover(a.dy, false)
  }
  const soltar = (): void => {
    const a = agarre.current
    agarre.current = null
    if (!a || a.dy < 4) {
      if (a) mover(0, true)
      return
    }
    const rapido = a.dy / Math.max(1, performance.now() - a.t) > 0.6
    const h = hoja.current
    if (h && (a.dy > h.offsetHeight * 0.25 || (rapido && a.dy > 30))) {
      mover(h.offsetHeight, true)
      setTimeout(cerrar, 200)
    } else {
      mover(0, true)
    }
  }
  return (
    <div className="mq-velo" ref={velo} onClick={cerrar}>
      <div className="mq-hoja" ref={hoja} onClick={(e) => e.stopPropagation()}>
        <div className="mq-agarre" onTouchStart={empezar} onTouchMove={arrastrar} onTouchEnd={soltar} onTouchCancel={soltar}>
          <div className="mq-asa" />
          {/* Sin «Cerrar»: se cierra arrastrando el asa o tocando fuera (lo pidió él). */}
          <div className="mq-hoja-cab">
            <strong>{titulo}</strong>
          </div>
        </div>
        <div className="mq-hoja-cuerpo">{children}</div>
        {pie && <div className="mq-hoja-pie">{pie}</div>}
      </div>
    </div>
  )
}

/**
 * Un selector con estilo (lo pidió él, en vez de pastillas o del desplegable del
 * sistema): una línea con su valor y, al tocarla, una hoja con las opciones y una
 * marca en la elegida. La hoja va fuera de la que la contiene, encima de todo.
 */
function Selector<T extends string>({
  icono,
  rotulo,
  valor,
  opciones,
  cambiar
}: {
  icono: string
  rotulo: string
  valor: T
  opciones: Array<{ value: T; label: string; icon?: string }>
  cambiar: (v: T) => void
}): ReactNode {
  const [abierto, setAbierto] = useState(false)
  const actual = opciones.find((o) => o.value === valor)
  const raiz = document.querySelector('.mq') ?? document.body
  return (
    <>
      <button className="mq-selector" onClick={() => setAbierto(true)}>
        <Icon name={icono} size={18} />
        <span>{rotulo}</span>
        <b>{actual?.label ?? '…'}</b>
        <Icon name="chevronRight" size={16} />
      </button>
      {abierto &&
        createPortal(
          <Hoja titulo={rotulo} cerrar={() => setAbierto(false)}>
            <div className="mq-lista mq-opciones">
              {opciones.map((o) => (
                <button
                  key={o.value}
                  className={`mq-fila${o.value === valor ? ' elegida' : ''}`}
                  onClick={() => {
                    cambiar(o.value)
                    setAbierto(false)
                  }}
                >
                  {o.icon && <Icon name={o.icon} size={19} />}
                  <span className="mq-fila-texto">
                    <b>{o.label}</b>
                  </span>
                  {o.value === valor && <Icon name="check" size={18} />}
                </button>
              ))}
            </div>
          </Hoja>,
          raiz
        )}
    </>
  )
}

/* ---------- Guardar de verdad: avisos, errores y confirmaciones ---------- */

type Aviso = { texto: string; error?: boolean }
let ponerAviso: ((a: Aviso) => void) | null = null

/** Un aviso abajo, como los `toast` del escritorio. */
function avisar(texto: string, error = false): void {
  ponerAviso?.({ texto, error })
}

/**
 * Lo que hace `run` en el escritorio: hace la acción y, si sale bien, dice lo que
 * ha pasado; si falla, enseña el error de BONK tal cual y devuelve `null`.
 */
async function hacer<T>(accion: () => Promise<T>, exito?: string): Promise<T | null> {
  try {
    const r = await accion()
    if (exito) avisar(exito)
    return r
  } catch (e) {
    avisar(e instanceof Error ? e.message : String(e), true)
    return null
  }
}

/**
 * Lo que celebra el escritorio en el mismo gesto (`celebrate` de ipc.ts): una
 * deuda que queda pagada, un plan que llega a su meta y un presupuesto que se
 * cruza. Se mira antes y después de la acción, y lo nuevo sale en la cola de avisos.
 */
async function conCelebracion<T>(accion: () => Promise<T | null>, mes = today().slice(0, 7)): Promise<T | null> {
  const b = window.bonk
  const [deudas, planes, presupuestos] = await Promise.all([
    b.scheduled.debts().catch(() => [] as DebtProgress[]),
    b.goals.progress().catch(() => [] as GoalProgress[]),
    b.categories.presupuestos(mes).catch(() => [] as EstadoPresupuesto[])
  ])
  const r = await accion()
  if (r === null) return r
  try {
    const [deudas2, planes2, presupuestos2, ajustes] = await Promise.all([
      b.scheduled.debts(),
      b.goals.progress(),
      b.categories.presupuestos(mes),
      b.settings.get()
    ])
    const moneda = ajustes.baseCurrency
    for (const d of deudas2) {
      const antes = deudas.find((x) => x.scheduledId === d.scheduledId)
      if (antes && !antes.settled && d.settled) {
        encolar({
          tipo: 'deuda',
          settlement: {
            id: d.scheduledId,
            title: d.title,
            count: d.paidCount,
            total: d.paid,
            currency: moneda,
            firstDate: d.firstDate,
            lastDate: d.settledAt ?? today()
          }
        })
      }
    }
    for (const g of planes2) {
      const antes = planes.find((x) => x.id === g.id)
      if (antes && antes.missing > 0 && g.missing === 0 && !g.achievedAt) {
        encolar({
          tipo: 'plan',
          goal: {
            id: g.id,
            title: g.name,
            total: g.targetAmount,
            currency: moneda,
            accountName: g.accountName,
            since: g.createdAt.slice(0, 10),
            targetDate: g.targetDate
          }
        })
      }
    }
    for (const p of presupuestos2) {
      const antes = presupuestos.find((x) => x.categoryId === p.categoryId)
      if (p.spent > p.limit && (!antes || antes.spent <= antes.limit)) {
        encolar({
          tipo: 'pasado',
          presupuesto: { categoryId: p.categoryId, name: p.name, icon: p.icon, color: p.color, spent: p.spent, limit: p.limit, currency: moneda }
        })
      }
    }
  } catch {
    // Si no se puede mirar, no se celebra: lo guardado ya está guardado.
  }
  return r
}

/** Euros escritos («12,5») a céntimos, como el `AmountInput` del escritorio. */
function centimos(texto: string): number {
  return parseAmount(texto, 'EUR', { grouping: false }) ?? 0
}

/** Céntimos a lo que se escribe en el campo («12,50»), o vacío si es cero. */
function aCampo(c: number | null | undefined): string {
  return c ? (c / 100).toFixed(2).replace('.', ',') : ''
}

/** Lo que el escritorio pregunta antes de borrar (su `Confirm`), en hoja. */
function Confirmar({
  titulo,
  texto,
  boton,
  hacerlo,
  cerrar
}: {
  titulo: string
  texto: ReactNode
  boton: string
  hacerlo: () => Promise<unknown>
  cerrar: () => void
}): ReactNode {
  const [enviando, setEnviando] = useState(false)
  return createPortal(
    <Hoja
      titulo={titulo}
      cerrar={cerrar}
      pie={
        <button
          className="mq-btn peligro lleno-peligro"
          disabled={enviando}
          onClick={async () => {
            setEnviando(true)
            await hacerlo()
            setEnviando(false)
            cerrar()
          }}
        >
          {boton}
        </button>
      }
    >
      <p className="mq-confirmar">{texto}</p>
    </Hoja>,
    document.querySelector('.mq') ?? document.body
  )
}

function Vacio({ texto }: { texto: string }): ReactNode {
  return <div className="mq-vacio">{texto}</div>
}

/* ---------- Datos ---------- */

/**
 * Lo último que se cargó de cada `clave`: una hoja que lo pide empieza ya con ello y no va
 * rellenándose mientras sube (21/12/2026: en el iPhone, por Tailscale, las categorías del
 * «Nuevo movimiento» llegaban a medio subir la hoja y daba tirones).
 */
const guardados = new Map<string, unknown>()

function useDato<T>(cargar: () => Promise<T>, deps: unknown[], clave?: string): T | null {
  const [dato, setDato] = useState<T | null>(() => (clave && guardados.has(clave) ? (guardados.get(clave) as T) : null))
  const [vuelta, setVuelta] = useState(0)
  useEffect(() => {
    return window.bonk.events.on('data:changed', () => setVuelta((v) => v + 1))
  }, [])
  useEffect(() => {
    let vivo = true
    cargar()
      .then((d) => {
        if (clave) guardados.set(clave, d)
        if (vivo) setDato(d)
      })
      .catch(() => vivo && setDato(null))
    return () => {
      vivo = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, vuelta])
  return dato
}

/* ================================================================
   Movimientos
   ================================================================ */

function Movimientos({
  abrir,
  cuenta,
  setCuenta
}: {
  abrir: (t: TransactionView) => void
  cuenta: number | null
  setCuenta: (id: number | null) => void
}): ReactNode {
  const [mes, setMes] = useState(mesDe(today()))
  const [buscando, setBuscando] = useState(false)
  const [texto, setTexto] = useState('')
  const lim = limitesMes(mes)
  const cuentas = useDato(() => window.bonk.accounts.withBalance(), [], 'cuentas')
  const filtro = { ...lim, ...(cuenta ? { accountIds: [cuenta] } : {}) }
  const lista = useDato(() => window.bonk.transactions.list({ ...filtro, limit: 2000 }), [mes, cuenta])
  const tot = useDato<FilterTotals>(() => window.bonk.transactions.totals(filtro), [mes, cuenta])

  /*
   * «Programados», el botón del escritorio (lo pidió él: ver las que quedan del
   * mes). Añade a la lista lo que está por llegar, de hoy al final del mes que se
   * mira, y lo suma a las cifras; apagado, todo vuelve a lo real.
   */
  const [programados, setProgramados] = useState(false)
  const hoy = today()
  const puedeProyectar = programados && lim.to >= hoy
  const previstasTodas = useDato<ProjectedTransaction[]>(
    () => (puedeProyectar ? window.bonk.scheduled.project(lim.from > hoy ? lim.from : hoy, lim.to) : Promise.resolve([])),
    [mes, puedeProyectar]
  )
  const previstas = useMemo(() => {
    const q = texto.trim().toLowerCase()
    return (previstasTodas ?? []).filter(
      (p) =>
        (cuenta === null || p.accountId === cuenta || p.toAccountId === cuenta) &&
        (!q || [p.categoryName, p.name, p.note, p.payee, p.accountName, p.toAccountName].some((x) => x?.toLowerCase().includes(q)))
    )
  }, [previstasTodas, cuenta, texto])
  const conPrevistas = previstas.length > 0
  // Los totales, como `totals` del escritorio: lo real más lo previsto.
  const cifras = useMemo(() => {
    let income = tot?.income ?? 0
    let expense = tot?.expense ?? 0
    // Mirando una hucha, sus traspasos cuentan: lo que entra es ingreso y lo que
    // sale, gasto (como el escritorio; ver `totalsForFilter`).
    const tipo = cuentas?.find((c) => c.id === cuenta)?.type
    const hucha = tipo === 'savings' || tipo === 'investment'
    for (const p of previstas) {
      if (p.type === 'transfer' && hucha) {
        const efecto = efectoEn(p, cuenta)
        if (efecto > 0) income += efecto
        else expense -= efecto
      } else if (p.type === 'income') income += p.amountInBase
      else if (p.type === 'expense') expense += Math.abs(p.amountInBase)
      else if (p.type === 'refund') expense -= p.amountInBase
    }
    return { income, expense, net: income - expense }
  }, [tot, previstas, cuentas, cuenta])
  const sufijo = conPrevistas ? ' previstos' : ''

  const total = (cuentas ?? []).filter((c) => !c.excludeFromTotal).reduce((s, c) => s + c.balanceInBase, 0)
  const mirada = cuentas?.find((c) => c.id === cuenta)
  // El saldo cuenta también lo previsto mientras se enseñe, como el escritorio.
  const saldoMirada = (mirada?.balance ?? 0) + previstas.reduce((s, p) => s + efectoEn(p, cuenta), 0)

  /*
   * Como el escritorio: se mira una cuenta cada vez, y al abrir, la primera de la
   * lista (la principal). No hay «Todas», y el total de todas tampoco: lo quitó él,
   * ya está en la pestaña Cuentas. Por eso un traspaso que llega a CaixaBank sale en verde, como allí.
   */
  useEffect(() => {
    if (cuenta === null && cuentas?.length) setCuenta(cuentas[0].id)
  }, [cuenta, cuentas, setCuenta])

  const dias = useMemo(() => {
    const q = texto.trim().toLowerCase()
    const filas = (lista ?? []).filter(
      (t) =>
        !q ||
        [t.categoryName, t.note, t.payee, t.accountName, t.toAccountName].some((s) => s?.toLowerCase().includes(q))
    )
    const grupos = new Map<string, { real: TransactionView[]; previstas: ProjectedTransaction[] }>()
    const de = (fecha: string): { real: TransactionView[]; previstas: ProjectedTransaction[] } => {
      if (!grupos.has(fecha)) grupos.set(fecha, { real: [], previstas: [] })
      return grupos.get(fecha)!
    }
    for (const t of filas) de(t.date).real.push(t)
    for (const p of previstas) de(p.date).previstas.push(p)
    return [...grupos.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1))
  }, [lista, texto, previstas])

  return (
    <>
      <Cabecera
        titulo="Movimientos"
        accion={
          <span className="mq-cab-botones">
            <button
              className={`mq-redondo${programados ? ' activo' : ''}`}
              onClick={() => setProgramados((v) => !v)}
              aria-label={programados ? 'Ocultar las programadas' : 'Ver las programadas que quedan'}
              title={programados ? 'Ocultar lo que está por venir' : 'Ver las programadas que quedan por llegar'}
            >
              <Icon name="calendar" size={18} />
            </button>
            <button className="mq-redondo" onClick={() => setBuscando((b) => !b)} aria-label="Buscar">
              <Icon name={buscando ? 'close' : 'search'} size={19} />
            </button>
          </span>
        }
      />
      {buscando && (
        <div className="mq-buscar">
          <Icon name="search" size={17} />
          <input autoFocus placeholder={`Buscar en ${nombreMes(mes).toLowerCase()}`} value={texto} onChange={(e) => setTexto(e.target.value)} />
        </div>
      )}

      <section className="mq-saldo">
        <span className="mq-rotulo">{mirada ? `Saldo · ${mirada.name}` : 'Saldo total'}</span>
        <span
          className={`mq-saldo-cifra ${tonoSaldo(
            mirada ? saldoMirada : total,
            mirada ? [mirada] : (cuentas ?? []).filter((c) => !c.excludeFromTotal)
          )}`}
        >
          {dinero(mirada ? saldoMirada : total)}
        </span>
        <div className="mq-chips">
          {(cuentas ?? []).map((c) => (
            <button key={c.id} className={cuenta === c.id ? 'activo' : undefined} onClick={() => setCuenta(c.id)}>
              <i style={{ background: c.color }} />
              {c.name}
            </button>
          ))}
        </div>
      </section>

      <SelectorMes mes={mes} cambiar={setMes} />

      <div className="mq-tres">
        <div>
          <span>Ingresos{sufijo}</span>
          <b className="pos">{dinero(cifras.income)}</b>
        </div>
        <div>
          <span>Gastos{sufijo}</span>
          <b className="neg">{dinero(-cifras.expense)}</b>
        </div>
        <div>
          <span>Balance{conPrevistas ? ' previsto' : ''}</span>
          <b className={cifras.net < 0 ? 'neg' : 'pos'}>{dinero(cifras.net, true)}</b>
        </div>
      </div>

      {lista && dias.length === 0 && <Vacio texto={texto ? 'Nada con eso este mes.' : 'Sin movimientos este mes.'} />}
      {programados && lim.to < hoy && <p className="mq-pista mq-pista-mes">Este mes ya ha pasado: no queda nada programado.</p>}
      {dias.map(([fecha, { real: filas, previstas: futuras }]) => {
        // Como el escritorio: lo que el día le hace a lo que se mira, siempre con su
        // signo, y contando lo previsto mientras se enseñe.
        const neto = [...filas, ...futuras].reduce((s, t) => s + efectoEn(t, cuenta), 0)
        return (
          <section key={fecha} className="mq-dia">
            <header>
              <span>{nombreDia(fecha)}</span>
              <span className={`mq-importe ${neto >= 0 ? 'pos' : 'neg'}`}>{dinero(neto, true)}</span>
            </header>
            <div className="mq-lista">
              {futuras.map((p) => (
                <FilaPrevista key={`${p.scheduledId}-${p.date}-${p.type}`} t={p} cuenta={cuenta} />
              ))}
              {filas.map((t) => (
                <FilaMovimiento key={t.id} t={t} pulsar={() => abrir(t)} cuenta={cuenta} />
              ))}
            </div>
          </section>
        )
      })}
    </>
  )
}

/**
 * Lo que un movimiento le hace a la cuenta que se mira, con la regla del
 * escritorio (`efectoSobre`): un traspaso entre dos cuentas de las que se miran
 * no suma ni resta; saliendo de la mirada resta, llegando a ella suma.
 */
/** Lo que hace falta de un movimiento, real o previsto, para contarlo. */
type Mov = Pick<TransactionView, 'type' | 'amount' | 'amountTo' | 'amountInBase' | 'accountId' | 'toAccountId'>

function efectoEn(t: Mov, cuenta: number | null): number {
  if (t.type !== 'transfer') return t.amountInBase
  if (cuenta === null) return 0
  if (t.accountId === cuenta) return -t.amount
  if (t.toAccountId === cuenta) return t.amountTo ?? t.amount
  return 0
}

/** De qué lado del traspaso está la cuenta mirada (`sentidoDelTraspaso` del escritorio). */
function sentidoDe(t: Mov, cuenta: number | null): 'sale' | 'entra' | null {
  if (t.type !== 'transfer' || cuenta === null) return null
  if (t.accountId === cuenta) return 'sale'
  if (t.toAccountId === cuenta) return 'entra'
  return null
}

/**
 * La cifra de un traspaso, como el escritorio: saliendo, en gris y con el menos
 * (sigue siendo tuyo, no es un gasto); llegando, en verde y con el más; mirando
 * las dos cuentas a la vez, en gris y sin signo.
 */
function CifraTraspaso({ t, cuenta, grande }: { t: Mov; cuenta: number | null; grande?: boolean }): ReactNode {
  const sentido = sentidoDe(t, cuenta)
  const clase = sentido === 'entra' ? 'pos' : 'neutro'
  const texto =
    sentido === 'sale'
      ? dinero(-t.amount, true)
      : sentido === 'entra'
        ? dinero(t.amountTo ?? t.amount, true)
        : dinero(t.amount)
  return <span className={`mq-importe ${clase}${grande ? ' grande' : ''}`}>{texto}</span>
}

/**
 * Una programada que aún no ha llegado (`ProjectedRow` del escritorio): a medio
 * tono, con la marca «Programado» junto al título y las mismas reglas de cifra.
 */
function FilaPrevista({ t, cuenta }: { t: ProjectedTransaction; cuenta: number | null }): ReactNode {
  const traspaso = t.type === 'transfer'
  const titulo = traspaso ? `${t.accountName} → ${t.toAccountName ?? '—'}` : (t.categoryName ?? t.name ?? 'Sin categoría')
  const detalle = t.name || t.note
  const sub = [detalle, traspaso ? null : t.accountName].filter(Boolean).join(' · ')
  return (
    <div className="mq-fila prevista">
      <Ficha icono={traspaso ? 'transfer' : (t.categoryIcon ?? 'calendar')} color={traspaso ? TRASPASO : t.categoryColor} />
      <span className="mq-fila-texto">
        <span className="mq-fila-linea">
          <b>{titulo}</b>
          <span className="mq-marca">
            <Icon name="calendar" size={11} /> Programado
          </span>
        </span>
        {sub && <small>{sub}</small>}
      </span>
      {traspaso ? (
        <CifraTraspaso t={t} cuenta={cuenta} />
      ) : (
        <Importe m={t.type === 'expense' ? -t.amount : t.amount} tipo={t.type} />
      )}
    </div>
  )
}

function FilaMovimiento({ t, pulsar, cuenta }: { t: TransactionView; pulsar: () => void; cuenta: number | null }): ReactNode {
  const traspaso = t.type === 'transfer'
  const titulo = traspaso ? `${t.accountName} → ${t.toAccountName}` : (t.categoryName ?? 'Sin categoría')
  const sub = [t.type === 'refund' ? 'Reembolso' : null, t.note || t.payee, traspaso ? null : t.accountName]
    .filter(Boolean)
    .join(' · ')
  return (
    <button className="mq-fila" onClick={pulsar}>
      <Ficha icono={traspaso ? 'transfer' : t.categoryIcon} color={traspaso ? TRASPASO : t.categoryColor} />
      <span className="mq-fila-texto">
        <b>{titulo}</b>
        {sub && <small>{sub}</small>}
      </span>
      {traspaso ? <CifraTraspaso t={t} cuenta={cuenta} /> : <Importe m={t.amountInBase} tipo={t.type} />}
    </button>
  )
}

function DetalleMovimiento({
  t,
  cuenta,
  cerrar,
  reembolsar,
  editar
}: {
  t: TransactionView
  cuenta: number | null
  cerrar: () => void
  reembolsar: (t: TransactionView) => void
  editar: (t: TransactionView) => void
}): ReactNode {
  const [borrando, setBorrando] = useState(false)
  const traspaso = t.type === 'transfer'
  // Como en el PC: se devuelve un gasto, y nunca la cuota de una deuda.
  const devolvible = t.type === 'expense' && !t.isDebt
  return (
    <Hoja
      titulo={traspaso ? 'Traspaso' : t.type === 'income' ? 'Ingreso' : t.type === 'refund' ? 'Reembolso' : 'Gasto'}
      cerrar={cerrar}
      pie={
        <div className={`mq-acciones${devolvible ? ' cuatro' : ''}`}>
          {devolvible && (
            <button className="mq-btn" onClick={() => reembolsar(t)}>
              <Icon name="refund" size={17} /> Reembolso
            </button>
          )}
          <button className="mq-btn" onClick={() => editar(t)}>
            <Icon name="edit" size={17} /> Editar
          </button>
          <button
            className="mq-btn"
            onClick={async () => {
              const r = await conCelebracion(() => hacer(() => window.bonk.transactions.duplicate(t.id), 'Movimiento duplicado'))
              if (r !== null) cerrar()
            }}
          >
            <Icon name="copy" size={17} /> Duplicar
          </button>
          <button className="mq-btn peligro" onClick={() => setBorrando(true)}>
            <Icon name="trash" size={17} /> Borrar
          </button>
        </div>
      }
    >
      <div className="mq-detalle-cima">
        <Ficha icono={traspaso ? 'transfer' : t.categoryIcon} color={traspaso ? TRASPASO : t.categoryColor} tam={56} />
        {traspaso ? <CifraTraspaso t={t} cuenta={cuenta} grande /> : <Importe m={t.amountInBase} tipo={t.type} grande />}
        <span>{traspaso ? `${t.accountName} → ${t.toAccountName}` : t.categoryName}</span>
      </div>
      <dl className="mq-datos">
        <dt>Fecha</dt>
        <dd>{nombreDia(t.date)}</dd>
        {!traspaso && (
          <>
            <dt>Cuenta</dt>
            <dd>{t.accountName}</dd>
          </>
        )}
        {t.note && (
          <>
            <dt>Nota</dt>
            <dd>{t.note}</dd>
          </>
        )}
        {t.payee && (
          <>
            <dt>Quién</dt>
            <dd>{t.payee}</dd>
          </>
        )}
        {t.refundedTotal > 0 && (
          <>
            <dt>Ya reembolsado</dt>
            <dd className="pos">{dinero(t.refundedTotal)}</dd>
          </>
        )}
      </dl>
      {borrando && (
        <Confirmar
          titulo="Borrar movimiento"
          texto={<>Se borra este movimiento y el saldo de {t.accountName} se recalcula.</>}
          boton="Borrar"
          cerrar={() => setBorrando(false)}
          hacerlo={async () => {
            const r = await hacer(() => window.bonk.transactions.remove(t.id), 'Movimiento borrado')
            if (r !== null) cerrar()
          }}
        />
      )}
    </Hoja>
  )
}

/* ---------- Nuevo movimiento ---------- */

function NuevoMovimiento({
  cerrar,
  cuentaMirada,
  devuelve,
  editar
}: {
  cerrar: () => void
  cuentaMirada: number | null
  /** Llega desde la ficha de un gasto: el reembolso ya va enlazado a él. */
  devuelve: TransactionView | null
  /** El movimiento que se cambia (Editar en su ficha). */
  editar?: TransactionView
}): ReactNode {
  const [tipo, setTipo] = useState<'expense' | 'income' | 'transfer' | 'refund'>(
    editar ? (editar.type as 'expense' | 'income' | 'transfer' | 'refund') : devuelve ? 'refund' : 'expense'
  )
  // Crear una categoría sin salir del movimiento (lo pidió él).
  const [creandoCat, setCreandoCat] = useState(false)
  // Reembolso suelto: los gastos del día a los que puede ir, como en el PC.
  const [fecha, setFecha] = useState(editar?.date ?? today())
  const candidatos = useDato<TransactionView[]>(
    () => (tipo === 'refund' && !devuelve && !editar ? window.bonk.transactions.refundCandidates(fecha) : Promise.resolve([])),
    [tipo, fecha]
  )
  const [gasto, setGasto] = useState<number | null>(editar?.refundForId ?? null)
  const [cifra, setCifra] = useState(aCampo(editar?.amount))
  const [cat, setCat] = useState<number | null>(editar?.categoryId ?? null)
  const [nota, setNota] = useState(editar?.note ?? '')
  const [catsVersion, setCatsVersion] = useState(0)
  const cats = useDato<Category[]>(() => window.bonk.categories.list(), [catsVersion], 'categorias')
  const cuentas = useDato<AccountWithBalance[]>(() => window.bonk.accounts.withBalance(), [], 'cuentas')
  const [cuenta, setCuenta] = useState<number | null>(editar?.accountId ?? cuentaMirada)
  const [destino, setDestino] = useState<number | null>(editar?.toAccountId ?? null)
  const principal = cuentas?.find((c) => c.isPrimary) ?? cuentas?.[0]
  const cuentaId = cuenta ?? principal?.id ?? null
  const destinoId = destino ?? (cuentas ?? []).find((c) => c.id !== cuentaId)?.id ?? null
  const importe = centimos(cifra)
  const [enviando, setEnviando] = useState(false)
  // El aviso del ahorro automático, como en el escritorio: se pregunta antes de guardar.
  const [preguntaAhorro, setPreguntaAhorro] = useState(false)

  // Por orden alfabético, como el escritorio (`listCategories` ya las da así); antes, las más usadas primero.
  const deTipo = (cats ?? []).filter((c) => !c.archived && !c.parentId && c.kind === (tipo === 'income' ? 'income' : 'expense'))

  // `reglaDelIngreso` de TransactionForm: un ingreso nuevo de una categoría que aparta.
  const catIngreso = (cats ?? []).find((c) => c.id === cat)
  const regla =
    tipo === 'income' &&
    !editar &&
    catIngreso?.kind === 'income' &&
    catIngreso.saveAccountId != null &&
    catIngreso.saveAccountId !== cuentaId &&
    (catIngreso.saveAmount ?? catIngreso.savePercent ?? 0) > 0
      ? catIngreso
      : null
  const apartado = regla
    ? Math.min(
        importe,
        regla.saveAmount != null ? regla.saveAmount : Math.round((importe * Math.min(100, regla.savePercent ?? 0)) / 100)
      )
    : 0

  // La cifra se teclea con el teclado numérico del iPhone (lo pidió él: sin
  // teclado propio en la hoja). Coma como decimal y dos decimales como mucho.
  const escribir = (texto: string): void => {
    const limpio = texto.replace(/[^0-9,.]/g, '').replace('.', ',')
    const [entera, ...resto] = limpio.split(',')
    setCifra(resto.length ? `${entera.slice(0, 7)},${resto.join('').slice(0, 2)}` : entera.slice(0, 7))
  }

  /** Lo que hace `save` de TransactionForm del escritorio. */
  const guardar = async (apartarEn?: number | false): Promise<void> => {
    if (cuentaId == null) return avisar('Elige una cuenta', true)
    if (importe <= 0) return avisar('Escribe un importe mayor que cero', true)
    if (tipo === 'transfer' && (destinoId == null || destinoId === cuentaId)) return avisar('Elige la cuenta de destino', true)
    const reembolsoDe = devuelve?.id ?? gasto
    if (tipo === 'refund' && !reembolsoDe) return avisar('Elige el gasto que te devuelven', true)
    if (regla && apartado > 0 && apartarEn === undefined) {
      setPreguntaAhorro(true)
      return
    }
    const futuro = fecha > today()
    setEnviando(true)
    const r =
      futuro && tipo !== 'refund'
        ? await conCelebracion(
            () =>
              hacer(
                () =>
                  window.bonk.transactions.program({
                    id: editar?.id,
                    type: tipo,
                    date: fecha,
                    accountId: cuentaId,
                    toAccountId: tipo === 'transfer' ? destinoId : null,
                    goalId: editar?.goalId ?? null,
                    categoryId: tipo === 'transfer' ? null : cat,
                    amount: importe,
                    note: nota.trim() || null,
                    cadencia: null,
                    isDebt: false,
                    lender: null
                  }),
                `Programado para el ${nombreDia(fecha).toLowerCase()}`
              ),
            fecha.slice(0, 7)
          )
        : await conCelebracion(
            () =>
              hacer(
                () =>
                  window.bonk.transactions.save({
                    id: editar?.id,
                    type: tipo,
                    date: fecha,
                    time: editar?.time ?? null,
                    accountId: cuentaId,
                    toAccountId: tipo === 'transfer' ? destinoId : null,
                    goalId: editar?.goalId ?? null,
                    apartarEn: regla ? apartarEn : undefined,
                    categoryId: tipo === 'transfer' ? null : cat,
                    amount: importe,
                    note: nota.trim() || null,
                    refundForId: tipo === 'refund' ? reembolsoDe : null
                  }),
                futuro ? 'Un reembolso no se puede programar: se queda como movimiento' : editar ? 'Movimiento actualizado' : 'Movimiento guardado'
              ),
            fecha.slice(0, 7)
          )
    setEnviando(false)
    if (r !== null) cerrar()
  }

  const opcionesCuenta = (cuentas ?? []).map((c) => ({ value: String(c.id), label: c.name }))

  return (
    <>
      <Hoja
        titulo={editar ? 'Editar movimiento' : devuelve ? 'Registrar reembolso' : 'Nuevo movimiento'}
        cerrar={cerrar}
        pie={
          <button className="mq-btn lleno" disabled={enviando || importe <= 0} onClick={() => void guardar()}>
            Guardar
          </button>
        }
      >
        {!devuelve && !editar && (
          <div className="mq-segmento">
            {(
              [
                ['expense', 'Gasto'],
                ['income', 'Ingreso'],
                ['transfer', 'Traspaso'],
                ['refund', 'Reembolso']
              ] as const
            ).map(([v, n]) => (
              <button
                key={v}
                className={tipo === v ? 'activo' : undefined}
                onClick={() => {
                  setTipo(v)
                  setCat(null)
                }}
              >
                {n}
              </button>
            ))}
          </div>
        )}

        {devuelve && (
          <div className="mq-devuelve">
            <Ficha icono={devuelve.categoryIcon} color={devuelve.categoryColor} tam={38} />
            <span className="mq-fila-texto">
              <small>Reembolso de</small>
              <b>
                {devuelve.categoryName}
                {devuelve.note ? ` · ${devuelve.note}` : ''}
              </b>
            </span>
            <span className="mq-devuelve-cifra">
              <Importe m={devuelve.amountInBase} />
              {devuelve.refundedTotal > 0 && <small>quedan {dinero(devuelve.amount - devuelve.refundedTotal)}</small>}
            </span>
          </div>
        )}

        {/* Como el `AmountInput` del escritorio: sin signo y del color del texto;
            el tipo ya lo dice el selector de arriba. */}
        <label className="mq-cifra mq-cifra-campo">
          <input
            inputMode="decimal"
            placeholder="0"
            aria-label="Importe"
            style={{ width: `${Math.max(1, cifra.length) + 0.2}ch` }}
            value={cifra}
            onChange={(e) => escribir(e.target.value)}
          />
          <small>€</small>
        </label>

        {tipo === 'refund' ? (
          !devuelve &&
          !editar && (
            <>
              <span className="mq-rotulo mq-rotulo-lista">¿Qué gasto te devuelven?</span>
              {candidatos && candidatos.length === 0 && <Vacio texto="Ese día no hay gastos a los que enlazarlo." />}
              <div className="mq-lista mq-elegir">
                {(candidatos ?? []).map((c) => (
                  <button key={c.id} className={`mq-fila${gasto === c.id ? ' elegida' : ''}`} onClick={() => setGasto(c.id)}>
                    <Ficha icono={c.categoryIcon} color={c.categoryColor} tam={34} />
                    <span className="mq-fila-texto">
                      <b>{c.categoryName}</b>
                      {(c.note || c.payee) && <small>{c.note || c.payee}</small>}
                    </span>
                    <Importe m={c.amountInBase} />
                    {gasto === c.id && <Icon name="check" size={18} />}
                  </button>
                ))}
              </div>
            </>
          )
        ) : (
          tipo !== 'transfer' && (
            <div className="mq-cats">
              {deTipo.map((c) => (
                <button key={c.id} className={cat === c.id ? 'activo' : undefined} onClick={() => setCat(c.id)}>
                  <Ficha icono={c.icon} color={c.color} tam={38} />
                  <span>{c.name}</span>
                </button>
              ))}
              <button className="mq-cat-nueva" onClick={() => setCreandoCat(true)}>
                <span className="mq-cat-mas">
                  <Icon name="plus" size={20} />
                </span>
                <span>Nueva</span>
              </button>
            </div>
          )
        )}

        <div className="mq-lineas">
          <Selector
            icono="wallet"
            rotulo={tipo === 'transfer' ? 'Desde' : 'Cuenta'}
            valor={String(cuentaId ?? '')}
            opciones={opcionesCuenta}
            cambiar={(v) => setCuenta(Number(v))}
          />
          {tipo === 'transfer' && (
            <Selector
              icono="transfer"
              rotulo="Hacia"
              valor={String(destinoId ?? '')}
              opciones={opcionesCuenta.filter((o) => o.value !== String(cuentaId))}
              cambiar={(v) => setDestino(Number(v))}
            />
          )}
          <label className="mq-linea-fecha">
            <Icon name="calendar" size={18} />
            <span>Fecha</span>
            <input type="date" value={fecha} onChange={(e) => e.target.value && setFecha(e.target.value)} />
          </label>
          <label className="mq-linea-campo">
            <Icon name="edit" size={18} />
            <input placeholder="Nota" value={nota} onChange={(e) => setNota(e.target.value)} />
          </label>
        </div>
      </Hoja>
      {creandoCat && (
        <NuevaCategoria
          clase={tipo === 'income' ? 'income' : 'expense'}
          cerrar={() => setCreandoCat(false)}
          creada={(c) => {
            setCatsVersion((v) => v + 1)
            setCat(c.id)
          }}
        />
      )}
      {preguntaAhorro && regla && (
        <AhorroAutomatico
          regla={regla}
          apartado={apartado}
          cuentas={(cuentas ?? []).filter((c) => c.type === 'savings' && c.id !== cuentaId)}
          cerrar={() => setPreguntaAhorro(false)}
          decidir={(destino) => {
            setPreguntaAhorro(false)
            void guardar(destino)
          }}
        />
      )}
    </>
  )
}

/** «Ahorro automático» del escritorio: lo que aparta este ingreso, y dónde. */
function AhorroAutomatico({
  regla,
  apartado,
  cuentas,
  cerrar,
  decidir
}: {
  regla: Category
  apartado: number
  cuentas: AccountWithBalance[]
  cerrar: () => void
  decidir: (destino: number | false) => void
}): ReactNode {
  const [destino, setDestino] = useState(String(regla.saveAccountId ?? ''))
  return createPortal(
    <Hoja
      titulo="Ahorro automático"
      cerrar={cerrar}
      pie={
        <div className="mq-acciones dos">
          <button className="mq-btn" onClick={() => decidir(false)}>
            Esta vez no
          </button>
          <button className="mq-btn lleno" onClick={() => decidir(Number(destino))}>
            Apartar y guardar
          </button>
        </div>
      }
    >
      <p className="mq-confirmar">
        De este ingreso se apartarán <strong className="pos">{dinero(apartado)}</strong>, que es{' '}
        {regla.saveAmount != null ? 'lo que tienes puesto' : `el ${regla.savePercent} %`} en la categoría {regla.name}.
      </p>
      <div className="mq-lineas">
        <Selector
          icono="piggy"
          rotulo="¿Dónde?"
          valor={destino}
          opciones={cuentas.map((c) => ({ value: String(c.id), label: c.name }))}
          cambiar={setDestino}
        />
      </div>
    </Hoja>,
    document.querySelector('.mq') ?? document.body
  )
}

/* ---------- Nueva programada ---------- */

/**
 * Lo pidió él: «quiero poder crear nuevas programadas». Los mismos campos que el
 * escritorio (tipo, título, importe, categoría, cuenta, repetición, próxima
 * fecha, fin, aviso y deuda a plazos), a pantalla de móvil. El importe, con el
 * teclado numérico del iPhone: aquí hay más campos y el teclado propio no cabe.
 */
function NuevaProgramada({ cerrar, nuevaDeuda = false }: { cerrar: () => void; nuevaDeuda?: boolean }): ReactNode {
  const [tipo, setTipo] = useState<'expense' | 'income' | 'transfer'>('expense')
  const [cifra, setCifra] = useState('')
  const [titulo, setTitulo] = useState('')
  const [cat, setCat] = useState<number | null>(null)
  const [cadencia, setCadencia] = useState('Mensual')
  const [proxima, setProxima] = useState(today())
  const [fin, setFin] = useState('')
  const [avisar_, setAvisar] = useState(false)
  const [deuda, setDeuda] = useState(nuevaDeuda)
  const cats = useDato<Category[]>(() => window.bonk.categories.list(), [])
  const cuentas = useDato<AccountWithBalance[]>(() => window.bonk.accounts.withBalance(), [])
  const [cuenta, setCuenta] = useState<number | null>(null)
  const [destino, setDestino] = useState<number | null>(null)
  const principal = cuentas?.find((c) => c.isPrimary) ?? cuentas?.[0]
  const cuentaId = cuenta ?? principal?.id ?? null
  const otra = (cuentas ?? []).find((c) => c.id !== cuentaId)
  const destinoId = destino ?? otra?.id ?? null
  const nombreCuenta = (id: number | null): string => cuentas?.find((c) => c.id === id)?.name ?? '…'
  const siguiente = (id: number | null, set: (n: number) => void): void => {
    const i = (cuentas ?? []).findIndex((c) => c.id === id)
    const sig = cuentas?.[(i + 1) % (cuentas?.length || 1)]
    if (sig) set(sig.id)
  }
  const deTipo = (cats ?? [])
    .filter((c) => !c.archived && !c.parentId && c.kind === (tipo === 'income' ? 'income' : 'expense'))
    .sort((a, b) => a.sortOrder - b.sortOrder)
  const unaVez = cadencia === 'Una vez'
  const [cobrador, setCobrador] = useState('')
  const importe = centimos(cifra)
  const [enviando, setEnviando] = useState(false)
  const esDeuda = deuda && tipo === 'expense'

  // Lo mismo que guarda «Nueva programación» del escritorio (Schedules.tsx).
  const guardar = async (): Promise<void> => {
    if (cuentaId == null) return avisar('Elige una cuenta', true)
    if (tipo === 'transfer' && (destinoId == null || destinoId === cuentaId)) return avisar('Elige la cuenta de destino', true)
    if (!unaVez && fin && fin < proxima) {
      return avisar('La fecha de fin cae antes que la próxima: así no queda ninguna por delante.', true)
    }
    const c = CADENCIAS.find((x) => x.nombre === cadencia)
    setEnviando(true)
    const r = await hacer(
      () =>
        window.bonk.scheduled.save({
          name: null,
          type: tipo,
          accountId: cuentaId,
          toAccountId: tipo === 'transfer' ? destinoId : null,
          categoryId: tipo === 'transfer' ? null : cat,
          amount: importe,
          note: titulo.trim() || null,
          freq: unaVez ? 'once' : (c?.freq ?? 'monthly'),
          interval: unaVez ? 1 : (c?.interval ?? 1),
          nextDate: proxima,
          endDate: unaVez ? null : fin || null,
          autoPost: true,
          remind: avisar_,
          active: true,
          refundForScheduledId: null,
          goalId: null,
          lender: esDeuda ? cobrador || null : null,
          isDebt: esDeuda
        }),
      nuevaDeuda ? 'Deuda creada' : 'Programación creada'
    )
    setEnviando(false)
    if (r) cerrar()
  }

  return (
    <Hoja
      titulo={nuevaDeuda ? 'Nueva deuda' : 'Nueva programada'}
      cerrar={cerrar}
      pie={
        <button className="mq-btn lleno" disabled={enviando || importe <= 0 || !proxima} onClick={guardar}>
          Guardar
        </button>
      }
    >
      {/* Una deuda es siempre un gasto: sin elegir el tipo, como en el escritorio. */}
      {!nuevaDeuda && (
        <div className="mq-segmento">
          {(
            [
              ['expense', 'Gasto'],
              ['income', 'Ingreso'],
              ['transfer', 'Traspaso']
            ] as const
          ).map(([v, n]) => (
            <button key={v} className={tipo === v ? 'activo' : undefined} onClick={() => setTipo(v)}>
              {n}
            </button>
          ))}
        </div>
      )}

      <label className="mq-cifra mq-cifra-campo">
        <input
          inputMode="decimal"
          placeholder="0"
          // Tan ancho como lo escrito: así el signo y el € van pegados a la cifra.
          style={{ width: `${Math.max(1, cifra.length) + 0.2}ch` }}
          value={cifra}
          onChange={(e) => setCifra(e.target.value.replace(/[^0-9,.]/g, '').replace('.', ','))}
        />
        <small>€</small>
      </label>

      <div className="mq-lineas">
        <label className="mq-linea-campo">
          <Icon name="edit" size={18} />
          <input placeholder="Título (Alquiler, Nómina, Netflix…)" value={titulo} onChange={(e) => setTitulo(e.target.value)} />
        </label>
      </div>

      {tipo !== 'transfer' && (
        <div className="mq-cats">
          {deTipo.map((c) => (
            <button key={c.id} className={cat === c.id ? 'activo' : undefined} onClick={() => setCat(c.id)}>
              <Ficha icono={c.icon} color={c.color} tam={38} />
              <span>{c.name}</span>
            </button>
          ))}
        </div>
      )}

      {/* Selector y no pastillas, como el tipo de cuenta (lo pidió él). */}
      <div className="mq-lineas">
        <Selector
          icono="repeat"
          rotulo="Repetición"
          valor={cadencia}
          opciones={['Una vez', ...CADENCIAS.map((c) => c.nombre)].map((n) => ({ value: n, label: n }))}
          cambiar={setCadencia}
        />
      </div>

      <div className="mq-lineas">
        <button onClick={() => siguiente(cuentaId, setCuenta)}>
          <Icon name="wallet" size={18} />
          <span>{tipo === 'transfer' ? 'Desde' : 'Cuenta'}</span>
          <b>{nombreCuenta(cuentaId)}</b>
        </button>
        {tipo === 'transfer' && (
          <button onClick={() => siguiente(destinoId, setDestino)}>
            <Icon name="transfer" size={18} />
            <span>Hacia</span>
            <b>{nombreCuenta(destinoId)}</b>
          </button>
        )}
        <label className="mq-linea-fecha">
          <Icon name="calendar" size={18} />
          <span>{unaVez ? 'Cuándo' : 'Próxima fecha'}</span>
          <input type="date" value={proxima} onChange={(e) => setProxima(e.target.value)} />
        </label>
        {!unaVez && (
          <label className="mq-linea-fecha">
            <Icon name="finish" size={18} />
            <span>Termina el</span>
            <input type="date" value={fin} onChange={(e) => setFin(e.target.value)} />
            {!fin && <b className="tenue">Sin fin</b>}
          </label>
        )}
      </div>

      <div className="mq-lineas">
        <button className="mq-interruptor" onClick={() => setAvisar((v) => !v)}>
          <Icon name="alert" size={18} />
          <span>Avisarme el día antes</span>
          <i className={avisar_ ? 'si' : undefined} />
        </button>
        {tipo === 'expense' && (
          <button className="mq-interruptor" onClick={() => setDeuda((v) => !v)}>
            <Icon name="invest" size={18} />
            <span>Deuda a plazos</span>
            <i className={deuda ? 'si' : undefined} />
          </button>
        )}
        {esDeuda && (
          <Selector
            icono="bank"
            rotulo="Quién cobra"
            valor={cobrador}
            opciones={[{ value: '', label: 'Nadie en concreto' }, ...LENDERS.map((l) => ({ value: l.id, label: l.name }))]}
            cambiar={setCobrador}
          />
        )}
      </div>
    </Hoja>
  )
}

/* ---------- Nuevo presupuesto y nuevo plan (los del escritorio) ---------- */

/** Campo de cifra grande, el de Nueva programada. */
function CampoCifra({ cifra, setCifra }: { cifra: string; setCifra: (v: string) => void }): ReactNode {
  return (
    <label className="mq-cifra mq-cifra-campo">
      <input
        inputMode="decimal"
        placeholder="0"
        style={{ width: `${Math.max(1, cifra.length) + 0.2}ch` }}
        value={cifra}
        onChange={(e) => setCifra(e.target.value.replace(/[^0-9,.]/g, '').replace('.', ','))}
      />
      <small>€</small>
    </label>
  )
}

/** `NuevoPresupuesto` del escritorio: una categoría de gasto sin presupuesto y la cifra al mes. */
/* ---------- Elegir color con barras (lo pidió él, en vez de la rejilla) ---------- */

function hexAHsl(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16)
  const r = ((n >> 16) & 255) / 255
  const g = ((n >> 8) & 255) / 255
  const b = (n & 255) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, Math.round(l * 100)]
  const d = max - min
  const sat = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [Math.round(h * 60), Math.round(sat * 100), Math.round(l * 100)]
}

function hslAHex(h: number, sat: number, l: number): string {
  const s1 = sat / 100
  const l1 = l / 100
  const k = (n: number): number => (n + h / 30) % 12
  const a = s1 * Math.min(l1, 1 - l1)
  const f = (n: number): number => l1 - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return '#' + [f(0), f(8), f(4)].map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('').toUpperCase()
}

/**
 * Dos barras: el color (la del arcoíris) y la luz (de oscuro a claro, con el
 * gris al principio para poder sacar negros, grises y blancos). La vista previa
 * es la ficha grande de arriba de cada hoja.
 */
function SelectorColor({ color, cambiar }: { color: string; cambiar: (c: string) => void }): ReactNode {
  const [h0, s0, l0] = hexAHsl(color)
  const [tono, setTono] = useState(h0)
  const [sat, setSat] = useState(s0 < 15 ? 0 : 78)
  const [luz, setLuz] = useState(Math.min(92, Math.max(8, l0)))
  const poner = (h: number, s2: number, l: number): void => {
    setTono(h)
    setSat(s2)
    setLuz(l)
    cambiar(hslAHex(h, s2, l))
  }
  return (
    <div className="mq-color">
      <div className="mq-color-fila">
        <button
          className={`mq-color-gris${sat === 0 ? ' activo' : ''}`}
          onClick={() => poner(tono, sat === 0 ? 78 : 0, luz)}
          aria-label="Gris"
          title="Sin color: negros, grises y blancos"
        />
        <input
          type="range"
          min={0}
          max={359}
          value={tono}
          aria-label="Color"
          className="mq-barra-color arcoiris"
          onChange={(e) => poner(Number(e.target.value), sat === 0 ? 78 : sat, luz)}
        />
      </div>
      <input
        type="range"
        min={8}
        max={92}
        value={luz}
        aria-label="Luz"
        className="mq-barra-color"
        style={{
          background: `linear-gradient(to right, ${hslAHex(tono, sat, 8)}, ${hslAHex(tono, sat, 50)}, ${hslAHex(tono, sat, 92)})`
        }}
        onChange={(e) => poner(tono, sat, Number(e.target.value))}
      />
    </div>
  )
}

/**
 * «Nueva categoría», la ficha del escritorio (`CategoryForm`): título, tipo,
 * icono, color, presupuesto mensual (solo gasto) y las dos casillas de Informes.
 * Sale del tipo del movimiento que se está creando.
 */
function NuevaCategoria({
  clase,
  cerrar,
  creada
}: {
  clase: 'expense' | 'income'
  cerrar: () => void
  /** La recién creada, para dejarla elegida en el movimiento. */
  creada?: (c: Category) => void
}): ReactNode {
  const [nombre, setNombre] = useState('')
  const [tipo, setTipo] = useState(clase)
  const [icono, setIcono] = useState('tag')
  const [color, setColor] = useState(PALETTE[0])
  const [limite, setLimite] = useState('')
  const [desglose, setDesglose] = useState(true)
  const [comparar, setComparar] = useState(false)
  const [enviando, setEnviando] = useState(false)
  // Lo que manda `CategoryForm` del escritorio.
  const guardar = async (): Promise<void> => {
    setEnviando(true)
    const r = await hacer(
      () =>
        window.bonk.categories.save({
          name: nombre.trim(),
          kind: tipo,
          icon: icono,
          color,
          archived: false,
          breakdownByNote: desglose,
          compareNotes: desglose && comparar,
          spendLimit: tipo === 'expense' && centimos(limite) > 0 ? centimos(limite) : null,
          savePercent: null,
          saveAmount: null,
          saveAccountId: null,
          saveGoalId: null
        }),
      'Categoría creada'
    )
    setEnviando(false)
    if (r) {
      creada?.(r)
      cerrar()
    }
  }
  return (
    <Hoja
      titulo="Nueva categoría"
      cerrar={cerrar}
      pie={
        <button className="mq-btn lleno" disabled={enviando || !nombre.trim()} onClick={guardar}>
          Guardar
        </button>
      }
    >
      <div className="mq-detalle-cima">
        <Ficha icono={icono} color={color} tam={56} />
      </div>
      <div className="mq-segmento">
        <button className={tipo === 'expense' ? 'activo' : undefined} onClick={() => setTipo('expense')}>
          Gasto
        </button>
        <button className={tipo === 'income' ? 'activo' : undefined} onClick={() => setTipo('income')}>
          Ingreso
        </button>
      </div>
      <div className="mq-lineas">
        <label className="mq-linea-campo">
          <Icon name="edit" size={18} />
          <input placeholder="Título" value={nombre} onChange={(e) => setNombre(e.target.value)} />
        </label>
        {tipo === 'expense' && (
          <label className="mq-linea-campo">
            <Icon name="chart" size={18} />
            <span className="mq-linea-rotulo">Presupuesto mensual</span>
            <input
              className="derecha"
              inputMode="decimal"
              placeholder="0"
              value={limite}
              onChange={(e) => setLimite(e.target.value.replace(/[^0-9,.]/g, '').replace('.', ','))}
            />
            <small>€</small>
          </label>
        )}
      </div>

      <div className="mq-lineas">
        <button className="mq-interruptor" onClick={() => setDesglose((v) => !v)}>
          <Icon name="list" size={18} />
          <span>
            Desglose en la pestaña Informes
          </span>
          <i className={desglose ? 'si' : undefined} />
        </button>
        {/* Cuelga del desglose: sin notas no hay nada que comparar. */}
        <button className={`mq-interruptor${desglose ? '' : ' apagado'}`} onClick={() => desglose && setComparar((v) => !v)}>
          <Icon name="chart" size={18} />
          <span>
            Comparar cada nota
          </span>
          <i className={desglose && comparar ? 'si' : undefined} />
        </button>
      </div>

      <span className="mq-rotulo mq-rotulo-lista">Color</span>
      <SelectorColor color={color} cambiar={setColor} />
      <span className="mq-rotulo mq-rotulo-lista">Icono</span>
      <div className="mq-iconos">
        {ALL_ICONS.map((i) => (
          <button key={i} className={i === icono ? 'activo' : undefined} onClick={() => setIcono(i)} aria-label={i}>
            <Icon name={i} size={20} />
          </button>
        ))}
      </div>
    </Hoja>
  )
}

function NuevoPresupuesto({ cerrar }: { cerrar: () => void }): ReactNode {
  const [cifra, setCifra] = useState('')
  const [cat, setCat] = useState<number | null>(null)
  const cats = useDato<Category[]>(() => window.bonk.categories.list(), [])
  // Las de `NuevoPresupuesto` del escritorio: de gasto, vivas y sin raya puesta.
  const candidatas = (cats ?? [])
    .filter((c) => c.kind === 'expense' && !c.archived && !(c.spendLimit ?? 0))
    .sort((a, b) => a.sortOrder - b.sortOrder)
  const rotulo = (c: Category): string => {
    const padre = c.parentId == null ? undefined : cats?.find((x) => x.id === c.parentId)
    return padre ? `${padre.name} › ${c.name}` : c.name
  }
  const elegida = candidatas.find((c) => c.id === cat)
  const importe = centimos(cifra)
  const [enviando, setEnviando] = useState(false)
  const guardar = async (): Promise<void> => {
    if (!elegida) return
    setEnviando(true)
    const r = await hacer(() => window.bonk.categories.save({ ...elegida, spendLimit: importe }), 'Presupuesto guardado')
    setEnviando(false)
    if (r) cerrar()
  }
  return (
    <Hoja
      titulo="Nuevo presupuesto"
      cerrar={cerrar}
      pie={
        <button className="mq-btn lleno" disabled={enviando || !elegida || importe <= 0} onClick={guardar}>
          Guardar
        </button>
      }
    >
      <span className="mq-rotulo mq-rotulo-lista">Presupuesto mensual</span>
      <CampoCifra cifra={cifra} setCifra={setCifra} />
      <span className="mq-rotulo mq-rotulo-lista">Categoría</span>
      {cats && candidatas.length === 0 ? (
        <p className="mq-pista">Todas tus categorías de gasto tienen ya presupuesto.</p>
      ) : (
        <div className="mq-cats">
          {candidatas.map((c) => (
            <button key={c.id} className={cat === c.id ? 'activo' : undefined} onClick={() => setCat(c.id)}>
              <Ficha icono={c.icon} color={c.color} tam={38} />
              <span>{rotulo(c)}</span>
            </button>
          ))}
        </div>
      )}
    </Hoja>
  )
}

/** «Nuevo plan de ahorro» del escritorio: título, cuánto, para cuándo, icono y color. */
function NuevoPlan({ cerrar, plan }: { cerrar: () => void; plan?: GoalProgress }): ReactNode {
  const [cifra, setCifra] = useState(aCampo(plan?.targetAmount))
  const [titulo, setTitulo] = useState(plan?.name ?? '')
  const [fecha, setFecha] = useState(plan?.targetDate ?? '')
  const [icono, setIcono] = useState(plan?.icon ?? 'piggy')
  const [color, setColor] = useState(plan?.color ?? PALETTE[0])
  const cuentas = useDato<AccountWithBalance[]>(() => window.bonk.accounts.withBalance(), [])
  // Como en el escritorio, el plan es de la hucha: la principal de ahorro.
  const huchas = (cuentas ?? []).filter((c) => c.type === 'savings')
  const hucha = plan?.accountId ?? (huchas.find((c) => c.isPrimary) ?? huchas[0])?.id ?? null
  const importe = centimos(cifra)
  const [enviando, setEnviando] = useState(false)
  const guardar = async (): Promise<void> => {
    if (hucha == null) return avisar('Hace falta una cuenta de ahorro', true)
    if (fecha && fecha < today() && !plan) return avisar('Esa fecha ya ha pasado', true)
    setEnviando(true)
    const r = await hacer(
      () =>
        window.bonk.goals.save({
          id: plan?.id,
          name: titulo.trim(),
          accountId: hucha,
          targetAmount: importe,
          targetDate: fecha || null,
          icon: icono,
          color,
          note: plan?.note ?? null,
          achievedAt: plan?.achievedAt ?? null
        }),
      plan ? 'Plan guardado' : 'Plan creado'
    )
    setEnviando(false)
    if (r) cerrar()
  }
  return (
    <Hoja
      titulo={plan ? 'Editar plan' : 'Nuevo plan de ahorro'}
      cerrar={cerrar}
      pie={
        <button className="mq-btn lleno" disabled={enviando || !titulo.trim() || importe <= 0} onClick={guardar}>
          Guardar
        </button>
      }
    >
      <div className="mq-detalle-cima">
        <Ficha icono={icono} color={color} tam={56} />
      </div>
      <CampoCifra cifra={cifra} setCifra={setCifra} />
      <div className="mq-lineas">
        <label className="mq-linea-campo">
          <Icon name="edit" size={18} />
          <input placeholder="Título (un PC, el viaje a Japón…)" value={titulo} onChange={(e) => setTitulo(e.target.value)} />
        </label>
        <label className="mq-linea-fecha">
          <Icon name="calendar" size={18} />
          <span>Para cuándo</span>
          <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
          {!fecha && <b className="tenue">Sin fecha</b>}
        </label>
      </div>
      <span className="mq-rotulo mq-rotulo-lista">Color</span>
      <SelectorColor color={color} cambiar={setColor} />
      <span className="mq-rotulo mq-rotulo-lista">Icono</span>
      <div className="mq-iconos">
        {ALL_ICONS.map((i) => (
          <button key={i} className={i === icono ? 'activo' : undefined} onClick={() => setIcono(i)} aria-label={i}>
            <Icon name={i} size={20} />
          </button>
        ))}
      </div>
    </Hoja>
  )
}

/* ================================================================
   Programados
   ================================================================ */

/**
 * Todas las programadas, cada una una vez (lo pidió él: «quiero verlos todos»; lo
 * de «Próximos» y «Últimos 30 días» no se entendía). Las que siguen, por la fecha
 * de la próxima; debajo, las pausadas y las terminadas.
 */
function Programados(): ReactNode {
  const hoy = today()
  const [abierta, setAbierta] = useState<ScheduledView | null>(null)
  const deudas = useDato<DebtProgress[]>(() => window.bonk.scheduled.debts(), [])
  const todas = useDato<ScheduledView[]>(() => window.bonk.scheduled.list(), [])
  const finMes = limitesMes(mesDe(hoy)).to
  const ocs = useDato<ScheduledOccurrence[]>(() => window.bonk.scheduled.occurrences(hoy, finMes), [])
  const quedaMes = (ocs ?? [])
    .filter((o) => o.status === 'pending' && o.type !== 'transfer')
    .reduce((s, o) => s + o.amountInBase, 0)

  const activas = (todas ?? []).filter((p) => p.active).sort((a, b) => a.nextDate.localeCompare(b.nextDate))
  const pausadas = (todas ?? []).filter((p) => !p.active && !p.settledAt)
  const terminadas = (todas ?? []).filter((p) => !p.active && p.settledAt)

  const fila = (p: ScheduledView, apagada = false): ReactNode => {
    const titulo = p.name || p.note || p.categoryName || 'Programado'
    const signo = p.type === 'expense' ? -1 : p.type === 'transfer' ? 0 : 1
    const d = diaCorto(p.nextDate)
    const detalle = [
      p.type === 'refund' ? 'Reembolso' : p.type === 'transfer' ? `${p.accountName} → ${p.toAccountName}` : null,
      p.freq === 'once' ? 'Una vez' : describeFrequency(p.freq, p.interval),
      p.categoryName !== titulo ? p.categoryName : null
    ]
      .filter(Boolean)
      .join(' · ')
    return (
      <button key={p.id} className={`mq-fila${apagada ? ' apagada' : ''}`} onClick={() => setAbierta(p)}>
        {apagada ? (
          <Ficha icono={p.type === 'transfer' ? 'transfer' : p.categoryIcon} color={p.type === 'transfer' ? TRASPASO : p.categoryColor} />
        ) : (
          <span className="mq-fecha">
            <b>{d.dia}</b>
            <small>{d.mes}</small>
          </span>
        )}
        <span className="mq-fila-texto">
          <b>{titulo}</b>
          <small>{detalle}</small>
        </span>
        <Importe m={signo === 0 ? p.amount : signo * p.amount} tipo={p.type === 'transfer' ? 'transfer' : undefined} />
      </button>
    )
  }

  return (
    <>
      <Cabecera titulo="Programados" />
      <section className="mq-tarjeta mq-resumen">
        <span className="mq-rotulo">Lo que queda este mes</span>
        <Importe m={quedaMes} grande />
      </section>
      {todas && todas.length === 0 && <Vacio texto="No hay nada programado." />}
      {activas.length > 0 && <div className="mq-lista">{activas.map((p) => fila(p))}</div>}
      {pausadas.length > 0 && (
        <>
          <h3 className="mq-sub">Pausados</h3>
          <div className="mq-lista">{pausadas.map((p) => fila(p, true))}</div>
        </>
      )}
      {terminadas.length > 0 && (
        <>
          <h3 className="mq-sub">Terminados</h3>
          <div className="mq-lista">{terminadas.map((p) => fila(p, true))}</div>
        </>
      )}
      {abierta && (
        <FichaProgramada
          p={abierta}
          deuda={(deudas ?? []).find((d) => d.scheduledId === abierta.id) ?? null}
          cerrar={() => setAbierta(null)}
        />
      )}
    </>
  )
}

/**
 * Lo que sale al tocar una programada (lo pidió él: «activar ya o pausar»). Los
 * mismos mandos y las mismas palabras que la fila del escritorio:
 * - «Registrar ya» (en una deuda, «Pagar cuota actual»): apunta el movimiento sin
 *   esperar a la fecha.
 * - «Pausar» / «Reanudar». En una deuda con algo pendiente, en su lugar «Pagar
 *   todo ahora», como allí.
 * - Terminada: solo «Reanudar», y no en las deudas ni en las de una vez.
 */
function FichaProgramada({ p, deuda, cerrar }: { p: ScheduledView; deuda: DebtProgress | null; cerrar: () => void }): ReactNode {
  const titulo = p.name || p.note || p.categoryName || 'Programado'
  const terminada = !p.active && !!p.settledAt
  const signo = p.type === 'expense' ? -1 : 1
  const quedaDeuda = deuda?.left ?? 0
  const [saldando, setSaldando] = useState(false)
  const [reanudando, setReanudando] = useState(false)
  const botones: ReactNode[] = []
  if (!terminada) {
    botones.push(
      <button
        key="ya"
        className="mq-btn lleno"
        onClick={async () => {
          const r = await conCelebracion(() => hacer(() => window.bonk.scheduled.postNow(p.id), 'Movimiento registrado'))
          if (r !== null) cerrar()
        }}
      >
        <Icon name="check" size={17} /> {p.isDebt ? 'Pagar cuota actual' : 'Registrar ya'}
      </button>
    )
    if (p.isDebt && p.active && quedaDeuda > 0)
      botones.push(
        <button key="todo" className="mq-btn" onClick={() => setSaldando(true)}>
          <Icon name="invest" size={17} /> Pagar todo ahora
        </button>
      )
    else
      botones.push(
        <button
          key="pausa"
          className="mq-btn"
          onClick={async () => {
            const r = await hacer(
              () => window.bonk.scheduled.setActive(p.id, !p.active),
              p.active ? 'Programación en pausa' : 'Programación reanudada'
            )
            if (r !== null) cerrar()
          }}
        >
          <Icon name={p.active ? 'pause' : 'play'} size={17} /> {p.active ? 'Pausar' : 'Reanudar'}
        </button>
      )
  } else if (!p.isDebt && p.freq !== 'once') {
    botones.push(
      <button key="reanudar" className="mq-btn lleno" onClick={() => setReanudando(true)}>
        <Icon name="play" size={17} /> Reanudar
      </button>
    )
  }
  if (saldando && deuda) return <SaldarDeuda deuda={deuda} cerrar={cerrar} />
  if (reanudando) return <Reanudar p={p} titulo={titulo} cerrar={cerrar} />
  return (
    <Hoja
      titulo={terminada ? 'Programada terminada' : p.active ? 'Programada' : 'Programada en pausa'}
      cerrar={cerrar}
      pie={botones.length ? <div className={`mq-acciones ${botones.length === 1 ? 'una' : 'dos'}`}>{botones}</div> : undefined}
    >
      <div className="mq-detalle-cima">
        <Ficha icono={p.type === 'transfer' ? 'transfer' : p.categoryIcon} color={p.type === 'transfer' ? TRASPASO : p.categoryColor} tam={56} />
        {p.type === 'transfer' ? (
          <span className="mq-importe neutro grande">{dinero(p.amount)}</span>
        ) : (
          <Importe m={signo * p.amount} tipo={p.type} grande />
        )}
        <span>{titulo}</span>
      </div>
      <dl className="mq-datos">
        <dt>Repetición</dt>
        <dd>{p.freq === 'once' ? 'Una vez' : describeFrequency(p.freq, p.interval)}</dd>
        {!terminada && (
          <>
            <dt>{p.freq === 'once' ? 'Cuándo' : 'Próxima'}</dt>
            <dd>{nombreDia(p.nextDate)}</dd>
          </>
        )}
        {p.endDate && p.freq !== 'once' && (
          <>
            <dt>Termina</dt>
            <dd>{nombreDia(p.endDate)}</dd>
          </>
        )}
        <dt>{p.type === 'transfer' ? 'De → a' : 'Cuenta'}</dt>
        <dd>{p.type === 'transfer' ? `${p.accountName} → ${p.toAccountName}` : p.accountName}</dd>
        {p.categoryName && p.type !== 'transfer' && (
          <>
            <dt>Categoría</dt>
            <dd>{p.categoryName}</dd>
          </>
        )}
        {p.isDebt && quedaDeuda > 0 && (
          <>
            <dt>Queda por pagar</dt>
            <dd className="neg">{dinero(quedaDeuda)}</dd>
          </>
        )}
      </dl>
    </Hoja>
  )
}

/* ================================================================
   Cuentas
   ================================================================ */

function Curva({ puntos }: { puntos: PuntoPatrimonio[] }): ReactNode {
  if (puntos.length < 2) return null
  const v = puntos.map((p) => p.value)
  const min = Math.min(...v)
  const max = Math.max(...v)
  const W = 340
  const H = 90
  const xy = puntos.map((p, i) => [(i / (puntos.length - 1)) * W, H - 6 - ((p.value - min) / (max - min || 1)) * (H - 12)])
  const linea = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('')
  return (
    <svg className="mq-curva" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
      <defs>
        <linearGradient id="mq-relleno" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="var(--accent)" stopOpacity="0.28" />
          <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${linea}L${W},${H}L0,${H}Z`} fill="url(#mq-relleno)" />
      <path d={linea} fill="none" stroke="var(--accent)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

/* ---------- Ficha de cuenta (la de «Editar cuenta» / «Nueva cuenta» del escritorio) ---------- */

const TIPOS_CUENTA: Array<{ value: AccountType; label: string; icon: string }> = [
  { value: 'cash', label: 'Efectivo', icon: 'wallet' },
  { value: 'bank', label: 'Cuenta bancaria', icon: 'bank' },
  { value: 'card', label: 'Tarjeta', icon: 'card' },
  { value: 'savings', label: 'Ahorro', icon: 'piggy' },
  { value: 'investment', label: 'Inversión', icon: 'invest' },
  { value: 'debt', label: 'Deuda o préstamo', icon: 'debt' }
]

// Las cifras van en céntimos: 6337 son 63,37 €.
const aTexto = (centimos: number): string => (centimos ? (centimos / 100).toFixed(2).replace('.', ',') : '')

function FichaCuenta({ cuenta, cerrar }: { cuenta: AccountWithBalance | null; cerrar: () => void }): ReactNode {
  const [nombre, setNombre] = useState(cuenta?.name ?? '')
  const [saldo, setSaldo] = useState(aTexto(cuenta?.balance ?? 0))
  const [tipo, setTipo] = useState<AccountType>(cuenta?.type ?? 'bank')
  const [aviso, setAviso] = useState(aTexto(cuenta?.lowBalanceThreshold ?? 0))
  const [icono, setIcono] = useState(cuenta?.icon ?? 'bank')
  const [color, setColor] = useState(cuenta?.color ?? PALETTE[0])
  const [principal, setPrincipal] = useState(cuenta?.isPrimary ?? false)
  const [fuera, setFuera] = useState(cuenta?.excludeFromTotal ?? false)
  const [enviando, setEnviando] = useState(false)
  const [borrando, setBorrando] = useState(false)
  const [ligados, setLigados] = useState(0)
  useEffect(() => {
    if (cuenta) window.bonk.accounts.countTransactions(cuenta.id).then(setLigados).catch(() => undefined)
  }, [cuenta])

  // Lo que manda la ficha de cuenta del escritorio (Accounts.tsx).
  const guardar = async (): Promise<void> => {
    if (!nombre.trim()) return avisar('La cuenta necesita un título', true)
    const ajustes = await window.bonk.settings.get()
    // Se edita el saldo de ahora; el de partida sale de restarle lo movido.
    const movido = cuenta ? cuenta.balance - cuenta.initialBalance : 0
    setEnviando(true)
    const guardada = await hacer(
      () =>
        window.bonk.accounts.save({
          id: cuenta?.id,
          name: nombre.trim(),
          type: tipo,
          currency: cuenta?.currency ?? ajustes.baseCurrency,
          initialBalance: centimos(saldo) - movido,
          icon: icono,
          color,
          excludeFromTotal: fuera,
          allowNegative: cuenta ? cuenta.allowNegative : tipo !== 'cash' && tipo !== 'savings',
          lowBalanceThreshold: Math.max(0, centimos(aviso)),
          archived: cuenta?.archived ?? false,
          note: cuenta?.note ?? null
        }),
      cuenta ? 'Cuenta actualizada' : 'Cuenta creada'
    )
    if (guardada && (principal !== (cuenta?.isPrimary ?? false) || (principal && !(cuenta?.archived ?? false)))) {
      // La principal es una por tipo: marcarla aquí desmarca la que hubiera.
      await hacer(() => window.bonk.accounts.setPrimary(guardada.id, principal && !(cuenta?.archived ?? false)))
    }
    setEnviando(false)
    if (guardada) cerrar()
  }
  return (
    <Hoja
      titulo={cuenta ? 'Editar cuenta' : 'Nueva cuenta'}
      cerrar={cerrar}
      pie={
        <div className={`mq-acciones ${cuenta ? 'dos' : 'una'}`}>
          {cuenta && (
            <button className="mq-btn peligro" onClick={() => setBorrando(true)}>
              <Icon name="trash" size={17} /> Eliminar
            </button>
          )}
          <button className="mq-btn lleno" disabled={enviando || !nombre.trim()} onClick={guardar}>
            Guardar
          </button>
        </div>
      }
    >
      {borrando && cuenta && (
        <Confirmar
          titulo="Eliminar cuenta"
          texto={
            ligados > 0
              ? `Esta cuenta tiene ${ligados} movimientos y se eliminarán con ella. Los traspasos con otras cuentas se conservan como gasto o ingreso en la cuenta que sobrevive, para que su saldo no cambie.`
              : 'La cuenta se eliminará definitivamente.'
          }
          boton="Eliminar"
          cerrar={() => setBorrando(false)}
          hacerlo={async () => {
            const r = await hacer(() => window.bonk.accounts.remove(cuenta.id), 'Cuenta eliminada')
            if (r !== null) cerrar()
          }}
        />
      )}
      <div className="mq-detalle-cima">
        <Ficha icono={icono} color={color} tam={56} />
      </div>
      <div className="mq-lineas">
        <label className="mq-linea-campo">
          <Icon name="edit" size={18} />
          <input placeholder="Título (Cuenta corriente, Efectivo…)" value={nombre} onChange={(e) => setNombre(e.target.value)} />
        </label>
        <label className="mq-linea-campo">
          <Icon name="wallet" size={18} />
          <span className="mq-linea-rotulo">{cuenta ? 'Saldo actual' : 'Saldo inicial'}</span>
          {/* Con signo: una tarjeta de crédito está en −250, y así se teclea. */}
          <input
            className="derecha"
            inputMode="decimal"
            placeholder="0"
            value={saldo}
            onChange={(e) => setSaldo(e.target.value.replace(/[^0-9,.\-−]/g, '').replace('.', ','))}
          />
          <small>€</small>
        </label>
        <label className="mq-linea-campo">
          <Icon name="alert" size={18} />
          <span className="mq-linea-rotulo">Avisarme si baja de</span>
          <input
            className="derecha"
            inputMode="decimal"
            placeholder="0"
            value={aviso}
            onChange={(e) => setAviso(e.target.value.replace(/[^0-9,.]/g, '').replace('.', ','))}
          />
          <small>€</small>
        </label>
      </div>

      {/* Un selector y no seis pastillas (lo pidió él). */}
      <div className="mq-lineas">
        <Selector
          icono={TIPOS_CUENTA.find((t) => t.value === tipo)?.icon ?? 'wallet'}
          rotulo="Tipo"
          valor={tipo}
          opciones={TIPOS_CUENTA.map((t) => ({ value: t.value, label: t.label, icon: t.icon }))}
          cambiar={(v) => {
            setTipo(v)
            if (!cuenta) setIcono(TIPOS_CUENTA.find((t) => t.value === v)!.icon)
          }}
        />
      </div>

      <div className="mq-lineas">
        <button className="mq-interruptor" onClick={() => setPrincipal((v) => !v)}>
          <Icon name="home" size={18} />
          <span>
            Usar como cuenta principal
          </span>
          <i className={principal ? 'si' : undefined} />
        </button>
        <button className="mq-interruptor" onClick={() => setFuera((v) => !v)}>
          <Icon name="lock" size={18} />
          <span>
            Excluir del patrimonio total
          </span>
          <i className={fuera ? 'si' : undefined} />
        </button>
      </div>

      <span className="mq-rotulo mq-rotulo-lista">Color</span>
      <SelectorColor color={color} cambiar={setColor} />
      <span className="mq-rotulo mq-rotulo-lista">Icono</span>
      <div className="mq-iconos">
        {ACCOUNT_ICONS.map((i) => (
          <button key={i} className={i === icono ? 'activo' : undefined} onClick={() => setIcono(i)} aria-label={i}>
            <Icon name={i} size={20} />
          </button>
        ))}
      </div>
    </Hoja>
  )
}

function Cuentas({ abrir }: { abrir: (c: AccountWithBalance) => void }): ReactNode {
  const cuentas = useDato<AccountWithBalance[]>(() => window.bonk.accounts.withBalance(), [])
  const hist = useDato<PuntoPatrimonio[]>(() => window.bonk.accounts.netWorthHistory(), [])
  const [rango, setRango] = useState<30 | 90 | 365 | 0>(90)
  const total = (cuentas ?? []).filter((c) => !c.excludeFromTotal).reduce((s, c) => s + c.balanceInBase, 0)
  const puntos = useMemo(() => {
    if (!hist) return []
    if (!rango) return hist
    const desde = sumarDias(today(), -rango)
    return hist.filter((p) => p.date >= desde)
  }, [hist, rango])
  const cambio = puntos.length ? total - puntos[0].value : 0

  return (
    <>
      <Cabecera titulo="Cuentas" />
      <section className="mq-tarjeta">
        <span className="mq-rotulo">Patrimonio</span>
        <span className={`mq-saldo-cifra ${total > 0 ? 'pos' : total < 0 ? 'neg' : ''}`}>{dinero(total)}</span>
        {puntos.length > 1 && (
          <span className={`mq-cambio ${cambio < 0 ? 'neg' : 'pos'}`}>
            {dinero(cambio, true)} {rango ? `en ${rango === 365 ? '1 año' : `${rango} días`}` : 'desde el principio'}
          </span>
        )}
        <Curva puntos={puntos} />
        <div className="mq-segmento mini">
          {(
            [
              [30, '1M'],
              [90, '3M'],
              [365, '1A'],
              [0, 'Todo']
            ] as const
          ).map(([v, n]) => (
            <button key={n} className={rango === v ? 'activo' : undefined} onClick={() => setRango(v)}>
              {n}
            </button>
          ))}
        </div>
      </section>
      <div className="mq-lista">
        {(cuentas ?? []).map((c) => (
          <button key={c.id} className="mq-fila" onClick={() => abrir(c)}>
            <Ficha icono={c.icon} color={c.color} />
            <span className="mq-fila-texto">
              <b>{c.name}</b>
              <small>
                {c.type === 'savings' ? 'Ahorro' : c.type === 'bank' ? 'Banco' : c.type}
                {c.isPrimary ? ' · principal' : ''}
              </small>
            </span>
            <span className={`mq-importe ${c.balance < 0 ? 'neg' : 'plano'}`}>{dinero(c.balance)}</span>
          </button>
        ))}
      </div>
    </>
  )
}

/* ================================================================
   Informes (y Categorías)
   ================================================================ */

/* ---------- Comparar con el mes anterior (como `Cambio` del escritorio) ---------- */

function mesAnterior(mes: string): string {
  const [a, m] = mes.split('-').map(Number)
  const d = new Date(a, m - 2, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/** `hasBreakdown` del escritorio: se despliega si tiene notas que no sean solo «Sin nota». */
function tieneDesglose(c: CategoryTotal): boolean {
  if (c.categoryId === null || c.notes.length === 0) return false
  return c.notes.length > 1 || c.notes[0].note !== 'Sin nota'
}

/**
 * La insignia del escritorio: ▲/▼ y la diferencia, en euros o en porcentaje según
 * su ajuste («Balance en»). Gastar más es rojo; ingresar más, verde. Nada si no
 * ha cambiado y «-» si no hay con qué comparar en porcentaje.
 */
function Cambio({
  ahora,
  antes,
  clase,
  unidad
}: {
  ahora: number
  antes: number
  clase: 'expense' | 'income'
  unidad: 'valor' | 'porcentaje'
}): ReactNode {
  const delta = ahora - antes
  // Igual que el mes anterior: nada (lo pidió él; el escritorio pone «=»).
  if (delta === 0) return null
  const tono = delta > 0 === (clase === 'expense') ? 'neg' : 'pos'
  if (unidad === 'valor')
    return (
      <span className={`mq-cambio ${tono}`}>
        {delta > 0 ? '▲' : '▼'} {dinero(Math.abs(delta))}
      </span>
    )
  if (antes === 0) return <span className="mq-cambio signo">-</span>
  const pct = Math.round((delta / antes) * 100)
  if (pct === 0) return null
  return (
    <span className={`mq-cambio ${tono}`}>
      {delta > 0 ? '▲' : '▼'} {Math.abs(pct)}%
    </span>
  )
}

function Informes(): ReactNode {
  const [mes, setMes] = useState(mesDe(today()))
  const [clase, setClase] = useState<'expense' | 'income'>('expense')
  const lim = limitesMes(mes)
  const cats = useDato<CategoryTotal[]>(() => window.bonk.reports.categories(lim.from, lim.to, clase), [mes, clase])
  // El mes anterior entero, como el escritorio en «Este mes» y «Mes pasado».
  const limAntes = limitesMes(mesAnterior(mes))
  const antes = useDato<CategoryTotal[]>(() => window.bonk.reports.categories(limAntes.from, limAntes.to, clase), [mes, clase])
  const ajustes = useDato(() => window.bonk.settings.get(), [])
  const unidad = ajustes?.balanceEn === 'porcentaje' ? 'porcentaje' : 'valor'
  const meses = useDato<MonthlyPoint[]>(() => window.bonk.reports.monthly(6), [])
  const total = (cats ?? []).reduce((s, c) => s + c.total, 0)
  // Las que solo estaban el mes anterior entran a cero, al final (`reparto.ts` del escritorio).
  const filas = useMemo(() => {
    const ahora = cats ?? []
    const soloAntes = (antes ?? [])
      .filter((a) => !ahora.some((c) => c.categoryId === a.categoryId))
      .map((a) => ({ ...a, total: 0, count: 0, percent: 0, notes: [] }))
    return [...ahora, ...soloAntes]
  }, [cats, antes])
  const deAntes = (c: CategoryTotal): CategoryTotal | undefined => (antes ?? []).find((a) => a.categoryId === c.categoryId)
  const widest = Math.max(1, ...filas.map((c) => c.total))
  const tope = Math.max(1, ...(meses ?? []).flatMap((m) => [m.income, m.expense]))
  const [abierta, setAbierta] = useState<number | null>(null)

  return (
    <>
      {/* Sin el botón de Categorías: lo quitó él. */}
      <Cabecera titulo="Informes" />
      <section className="mq-tarjeta">
        <span className="mq-rotulo">Últimos 6 meses</span>
        <div className="mq-columnas">
          {(meses ?? []).map((m) => (
            <button key={m.month} className={mesDe(m.month) === mes ? 'activo' : undefined} onClick={() => setMes(mesDe(m.month))}>
              <span className="mq-col-barras">
                <i className="ing" style={{ height: `${(m.income / tope) * 100}%` }} />
                <i className="gas" style={{ height: `${(m.expense / tope) * 100}%` }} />
              </span>
              <small>{new Intl.DateTimeFormat('es-ES', { month: 'short' }).format(new Date(m.month + 'T12:00:00')).replace('.', '')}</small>
            </button>
          ))}
        </div>
        <div className="mq-leyenda">
          <span>
            <i className="ing" /> Ingresos
          </span>
          <span>
            <i className="gas" /> Gastos
          </span>
        </div>
      </section>

      <SelectorMes mes={mes} cambiar={setMes} />
      <div className="mq-segmento">
        <button className={clase === 'expense' ? 'activo' : undefined} onClick={() => setClase('expense')}>
          Gastos
        </button>
        <button className={clase === 'income' ? 'activo' : undefined} onClick={() => setClase('income')}>
          Ingresos
        </button>
      </div>
      <section className="mq-tarjeta mq-resumen">
        <span className="mq-rotulo">{clase === 'expense' ? 'Gastado' : 'Ingresado'} en {nombreMes(mes).toLowerCase()}</span>
        <Importe m={clase === 'expense' ? -total : total} grande />
        {/* Sin la línea «frente a noviembre»: la quitó él; la comparación va en cada categoría. */}
      </section>
      {cats && filas.length === 0 && <Vacio texto="Nada este mes." />}
      <div className="mq-lista">
        {filas.map((c) => {
          const desplegable = tieneDesglose(c)
          const abiertaEsta = desplegable && abierta === c.categoryId
          const previa = deAntes(c)
          return (
            <div key={c.categoryId ?? c.name}>
              <button
                className={`mq-fila alta${desplegable ? '' : ' quieta'}`}
                onClick={() => desplegable && setAbierta(abiertaEsta ? null : c.categoryId)}
              >
                <Ficha icono={c.icon} color={c.color} />
                <span className="mq-fila-texto">
                  <b>{c.name}</b>
                  <Barra reparto pct={(c.total / widest) * 100} color={c.color} />
                </span>
                <span className="mq-cifra-cambio">
                  <Importe m={c.total} tipo="plano" />
                  <Cambio ahora={c.total} antes={previa?.total ?? 0} clase={clase} unidad={unidad} />
                </span>
                {/* Como el escritorio: la flechita solo en las que se despliegan. */}
                <span className="mq-despliega">
                  {desplegable && <Icon name={abiertaEsta ? 'chevronDown' : 'chevronRight'} size={16} />}
                </span>
              </button>
              {abiertaEsta &&
                c.notes.map((n) => {
                  const notaAntes = previa?.notes.find((x) => x.note === n.note)?.total ?? 0
                  return (
                    <div key={n.note} className="mq-subfila">
                      <span>{n.note}</span>
                      <span className="mq-cifra-cambio">
                        <b>{dinero(n.total)}</b>
                        {/* La flecha de cada nota, solo donde la categoría lo pide («Comparar cada nota»). */}
                        {c.compareNotes && <Cambio ahora={n.total} antes={notaAntes} clase={clase} unidad={unidad} />}
                      </span>
                    </div>
                  )
                })}
            </div>
          )
        })}
      </div>
    </>
  )
}

/* ================================================================
   Presupuestos, Planes y Deudas
   ================================================================ */

/**
 * Las opciones de algo, en hoja: las mismas del menú contextual del escritorio,
 * con sus palabras y sus dibujos. Las peligrosas, en rojo y al final.
 */
type Opcion = { etiqueta: string; icono: string; peligrosa?: boolean; elegir: () => void }

function Opciones({ titulo, opciones, cerrar }: { titulo: string; opciones: Opcion[]; cerrar: () => void }): ReactNode {
  return (
    <Hoja titulo={titulo} cerrar={cerrar}>
      <div className="mq-lista mq-opciones">
        {opciones.map((o) => (
          <button
            key={o.etiqueta}
            className={`mq-fila${o.peligrosa ? ' peligrosa' : ''}`}
            onClick={() => {
              cerrar()
              o.elegir()
            }}
          >
            <Icon name={o.icono as never} size={19} />
            <span className="mq-fila-texto">
              <b>{o.etiqueta}</b>
            </span>
          </button>
        ))}
      </div>
    </Hoja>
  )
}

/* ---------- Hojas pequeñas de Plan ---------- */

/** Una cifra y Guardar: cambiar un presupuesto, editar el ahorro de un plan. */
function HojaCifra({
  titulo,
  rotulo,
  inicial,
  boton,
  permiteCero,
  guardar,
  cerrar
}: {
  titulo: string
  rotulo: string
  inicial: number
  boton: string
  permiteCero?: boolean
  guardar: (centimos: number) => Promise<unknown>
  cerrar: () => void
}): ReactNode {
  const [cifra, setCifra] = useState(aCampo(inicial))
  const [enviando, setEnviando] = useState(false)
  const valor = centimos(cifra)
  return (
    <Hoja
      titulo={titulo}
      cerrar={cerrar}
      pie={
        <button
          className="mq-btn lleno"
          disabled={enviando || (!permiteCero && valor <= 0) || valor < 0}
          onClick={async () => {
            setEnviando(true)
            const r = await guardar(valor)
            setEnviando(false)
            if (r !== null) cerrar()
          }}
        >
          {boton}
        </button>
      }
    >
      <span className="mq-rotulo mq-rotulo-lista">{rotulo}</span>
      <CampoCifra cifra={cifra} setCifra={setCifra} />
    </Hoja>
  )
}

/** `ResumeModal` del escritorio: vuelve a generar desde la próxima, con o sin fin. */
function Reanudar({ p, titulo, cerrar }: { p: ScheduledView; titulo: string; cerrar: () => void }): ReactNode {
  const [fin, setFin] = useState('')
  return (
    <Hoja
      titulo="Reanudar"
      cerrar={cerrar}
      pie={
        <button
          className="mq-btn lleno"
          onClick={async () => {
            const r = await hacer(() => window.bonk.scheduled.resume(p.id, fin || null), 'Programación reanudada')
            if (r !== null) cerrar()
          }}
        >
          Reanudar
        </button>
      }
    >
      <p className="mq-confirmar">
        «<strong>{titulo}</strong>» volverá a generar movimientos desde el {nombreDia(p.nextDate).toLowerCase()}. Lo ya
        registrado no se toca.
      </p>
      <div className="mq-lineas">
        <label className="mq-linea-fecha">
          <Icon name="finish" size={18} />
          <span>Termina el</span>
          <input type="date" value={fin} onChange={(e) => setFin(e.target.value)} />
          {!fin && <b className="tenue">Sin fin</b>}
        </label>
      </div>
    </Hoja>
  )
}

/** «Pagar toda la deuda», con las palabras del escritorio. */
function SaldarDeuda({ deuda, cerrar }: { deuda: DebtProgress; cerrar: () => void }): ReactNode {
  return (
    <Confirmar
      titulo="Pagar toda la deuda"
      texto={
        <>
          Se apunta un pago de <strong>{dinero(deuda.left ?? 0)}</strong> en {deuda.accountName}, con fecha de hoy, y «
          {deuda.title}» pasa a terminadas.
          {deuda.leftCount != null && deuda.leftCount > 1 && <> Las {deuda.leftCount} cuotas que quedaban dejan de generarse.</>}
        </>
      }
      boton={`Pagar ${dinero(deuda.left ?? 0)}`}
      cerrar={cerrar}
      hacerlo={() => conCelebracion(() => hacer(() => window.bonk.scheduled.settleDebt(deuda.scheduledId), 'Deuda pagada'))}
    />
  )
}

/** `CuotasModal` del escritorio: cuántas quedan, de cuánto, la próxima y cada cuánto. */
function CambiarCuotas({ deuda, cerrar }: { deuda: DebtProgress; cerrar: () => void }): ReactNode {
  const [cuantas, setCuantas] = useState(String(Math.max(1, deuda.leftCount ?? 1)))
  const [cifra, setCifra] = useState(aCampo(deuda.installment))
  const [proxima, setProxima] = useState(deuda.nextDate ?? today())
  const [freq, setFreq] = useState<'weekly' | 'monthly' | 'yearly'>(
    deuda.freq === 'weekly' || deuda.freq === 'yearly' ? deuda.freq : 'monthly'
  )
  const n = Number(cuantas)
  const importe = centimos(cifra)
  const valido = Number.isInteger(n) && n >= 1 && n <= 99 && importe > 0 && proxima !== ''
  return (
    <Hoja
      titulo={`Cambiar cuotas · ${deuda.title}`}
      cerrar={cerrar}
      pie={
        <button
          className="mq-btn lleno"
          disabled={!valido}
          onClick={async () => {
            const r = await hacer(
              () => window.bonk.scheduled.changeInstallments(deuda.scheduledId, { count: n, amount: importe, nextDate: proxima, freq }),
              'Cuotas cambiadas'
            )
            if (r !== null) cerrar()
          }}
        >
          Guardar
        </button>
      }
    >
      <span className="mq-rotulo mq-rotulo-lista">Cada cuota</span>
      <CampoCifra cifra={cifra} setCifra={setCifra} />
      <div className="mq-lineas">
        <label>
          <Icon name="list" size={18} />
          <span className="mq-linea-rotulo">Cuotas que quedan</span>
          <input
            className="derecha"
            inputMode="numeric"
            value={cuantas}
            onChange={(e) => setCuantas(e.target.value.replace(/[^0-9]/g, '').slice(0, 2))}
          />
        </label>
        <label>
          <Icon name="calendar" size={18} />
          <span className="mq-linea-rotulo">La próxima</span>
          <input className="derecha" type="date" value={proxima} onChange={(e) => setProxima(e.target.value)} />
        </label>
        <Selector
          icono="repeat"
          rotulo="Cada cuánto"
          valor={freq}
          opciones={[
            { value: 'weekly', label: 'Semanal' },
            { value: 'monthly', label: 'Mensual' },
            { value: 'yearly', label: 'Anual' }
          ]}
          cambiar={setFreq}
        />
      </div>
    </Hoja>
  )
}

/** Elegir una categoría de gasto (cambiar la de una deuda). */
function ElegirCategoria({
  titulo,
  actual,
  elegir,
  cerrar
}: {
  titulo: string
  actual: number | null
  elegir: (id: number | null) => Promise<unknown>
  cerrar: () => void
}): ReactNode {
  const cats = useDato<Category[]>(() => window.bonk.categories.list(), [])
  const gastos = (cats ?? []).filter((c) => !c.archived && c.kind === 'expense').sort((a, b) => a.sortOrder - b.sortOrder)
  return (
    <Hoja titulo={titulo} cerrar={cerrar}>
      <div className="mq-lista mq-opciones">
        {gastos.map((c) => (
          <button
            key={c.id}
            className={`mq-fila${c.id === actual ? ' elegida' : ''}`}
            onClick={async () => {
              const r = await elegir(c.id)
              if (r !== null) cerrar()
            }}
          >
            <Ficha icono={c.icon} color={c.color} tam={30} />
            <span className="mq-fila-texto">
              <b>{c.name}</b>
            </span>
            {c.id === actual && <Icon name="check" size={18} />}
          </button>
        ))}
      </div>
    </Hoja>
  )
}

/**
 * «Archivar el plan» (`CompraDelPlan` del escritorio): se apunta la compra desde
 * la cuenta principal del banco, con la categoría que se elija.
 */
function ArchivarPlan({ plan, cerrar }: { plan: GoalProgress; cerrar: () => void }): ReactNode {
  const cuentas = useDato<AccountWithBalance[]>(() => window.bonk.accounts.withBalance(), [])
  const cats = useDato<Category[]>(() => window.bonk.categories.list(), [])
  const ajustes = useDato(() => window.bonk.settings.get(), [])
  const principal = cuentas?.find((c) => c.type === 'bank' && c.isPrimary)
  const [cuenta, setCuenta] = useState<number | null>(null)
  const [cat, setCat] = useState<number | null | undefined>(undefined)
  const cuentaId = cuenta ?? principal?.id ?? null
  const gastos = (cats ?? []).filter((c) => !c.archived && c.kind === 'expense').sort((a, b) => a.sortOrder - b.sortOrder)
  const recordada = gastos.find((c) => c.id === ajustes?.ultimaCategoriaDeCompra)?.id ?? null
  const catId = cat === undefined ? recordada : cat
  return (
    <Hoja
      titulo="Archivar el plan"
      cerrar={cerrar}
      pie={
        <button
          className="mq-btn lleno"
          disabled={cuentaId == null}
          onClick={async () => {
            const r = await hacer(
              () => window.bonk.goals.buy({ goalId: plan.id, accountId: cuentaId!, categoryId: catId, date: today() }),
              'Plan archivado y compra apuntada'
            )
            if (r !== null) cerrar()
          }}
        >
          Archivar y apuntar la compra
        </button>
      }
    >
      <div className="mq-detalle-cima">
        <Ficha icono={plan.icon} color={plan.color} tam={56} />
        <span>{plan.name}</span>
      </div>
      <div className="mq-lineas">
        <Selector
          icono="wallet"
          rotulo="Desde qué cuenta pagas"
          valor={String(cuentaId ?? '')}
          opciones={(cuentas ?? []).filter((c) => c.id !== plan.accountId).map((c) => ({ value: String(c.id), label: c.name }))}
          cambiar={(v) => setCuenta(Number(v))}
        />
      </div>
      <span className="mq-rotulo mq-rotulo-lista">De qué es el gasto</span>
      <div className="mq-cats">
        {gastos.map((c) => (
          <button key={c.id} className={catId === c.id ? 'activo' : undefined} onClick={() => setCat(c.id)}>
            <Ficha icono={c.icon} color={c.color} tam={38} />
            <span>{c.name}</span>
          </button>
        ))}
      </div>
    </Hoja>
  )
}

function Presupuestos(): ReactNode {
  const [mes, setMes] = useState(mesDe(today()))
  const lista = useDato<EstadoPresupuesto[]>(() => window.bonk.categories.presupuestos(mes), [mes])
  const limite = (lista ?? []).reduce((s, p) => s + p.limit, 0)
  const gastado = (lista ?? []).reduce((s, p) => s + p.spent, 0)
  const [menu, setMenu] = useState<EstadoPresupuesto | null>(null)
  const [cambiando, setCambiando] = useState<EstadoPresupuesto | null>(null)
  const cats = useDato<Category[]>(() => window.bonk.categories.list(true), [])
  const categoria = (id: number): Category | undefined => cats?.find((c) => c.id === id)
  return (
    <>
      <SelectorMes mes={mes} cambiar={setMes} />
      <section className="mq-tarjeta">
        <span className="mq-rotulo">Gastado de lo previsto</span>
        <span className="mq-saldo-cifra">
          {dinero(gastado)} <small>de {dinero(limite)}</small>
        </span>
        <Barra pct={limite ? (gastado / limite) * 100 : 0} color="var(--accent)" rojoDesde={AVISO_CERCA} />
      </section>
      {lista && lista.length === 0 && <Vacio texto="Sin presupuestos." />}
      <div className="mq-lista">
        {(lista ?? []).map((p) => {
          const pasado = p.spent > p.limit
          return (
            <button key={p.categoryId} className="mq-fila alta" onClick={() => setMenu(p)}>
              <Ficha icono={p.icon} color={p.color} />
              <span className="mq-fila-texto">
                <span className="mq-fila-linea">
                  <b>{p.name}</b>
                  <span className={`mq-pct${pasado ? ' neg' : ''}`}>{p.percent} %</span>
                </span>
                <Barra pct={p.percent} color={p.color} rojoDesde={AVISO_CERCA} />
                <small>
                  {pasado ? `Te has pasado ${dinero(p.spent - p.limit)}` : `Quedan ${dinero(p.limit - p.spent)}`} · {dinero(p.spent)} de{' '}
                  {dinero(p.limit)}
                </small>
              </span>
            </button>
          )
        })}
      </div>
      {menu && (
        <Opciones
          titulo={menu.name}
          cerrar={() => setMenu(null)}
          opciones={[
            { etiqueta: 'Cambiar el presupuesto', icono: 'chart', elegir: () => setCambiando(menu) },
            {
              etiqueta: 'Quitar el presupuesto',
              icono: 'trash',
              peligrosa: true,
              // Como `quitarPresupuesto` del escritorio: la categoría entera, sin raya.
              elegir: () => {
                const c = categoria(menu.categoryId)
                if (c) void hacer(() => window.bonk.categories.save({ ...c, spendLimit: null }), 'Presupuesto quitado')
              }
            }
          ]}
        />
      )}
      {cambiando && (
        <HojaCifra
          titulo={cambiando.name}
          rotulo="Presupuesto mensual"
          inicial={cambiando.limit}
          boton="Guardar"
          cerrar={() => setCambiando(null)}
          guardar={(c) => {
            const cat = categoria(cambiando.categoryId)
            return cat ? hacer(() => window.bonk.categories.save({ ...cat, spendLimit: c }), 'Presupuesto guardado') : Promise.resolve(null)
          }}
        />
      )}
    </>
  )
}

/** El color de la barra de un plan, el de `Goals.tsx`: verde completo, rojo fuera de plazo, ámbar por detrás. */
function colorDePlan(p: GoalProgress): string {
  return p.status === 'complete'
    ? 'var(--positive)'
    : p.status === 'late'
      ? 'var(--negative)'
      : p.status === 'behind'
        ? 'var(--warning)'
        : p.color
}

function Planes(): ReactNode {
  const planes = useDato<GoalProgress[]>(() => window.bonk.goals.progress(), [])
  const vivos = (planes ?? []).filter((p) => !p.achievedAt)
  const hechos = (planes ?? []).filter((p) => p.achievedAt)
  const [menu, setMenu] = useState<GoalProgress | null>(null)
  const [editando, setEditando] = useState<GoalProgress | null>(null)
  const [ahorrando, setAhorrando] = useState<GoalProgress | null>(null)
  const [archivando, setArchivando] = useState<GoalProgress | null>(null)
  const [borrando, setBorrando] = useState<GoalProgress | null>(null)
  // Las del escritorio: tocar el plan es editarlo; «Archivar» solo cuando ya está
  // completo; el conseguido solo se reabre o se borra.
  const opcionesDe = (p: GoalProgress): Opcion[] =>
    p.achievedAt
      ? [
          {
            etiqueta: 'Volver a ponerlo en marcha',
            icono: 'refresh',
            elegir: () => void hacer(() => window.bonk.goals.setAchieved(p.id, false), 'Plan reabierto')
          },
          { etiqueta: 'Eliminar', icono: 'trash', peligrosa: true, elegir: () => setBorrando(p) }
        ]
      : [
          { etiqueta: 'Editar plan', icono: 'edit', elegir: () => setEditando(p) },
          { etiqueta: 'Editar ahorro', icono: 'invest', elegir: () => setAhorrando(p) },
          ...(p.missing === 0 ? [{ etiqueta: 'Archivar el plan', icono: 'paquete', elegir: () => setArchivando(p) }] : []),
          { etiqueta: 'Eliminar', icono: 'trash', peligrosa: true, elegir: () => setBorrando(p) }
        ]
  return (
    <>
      {planes && vivos.length === 0 && <Vacio texto="Sin planes en marcha." />}
      {vivos.map((p) => (
        <button key={p.id} className="mq-tarjeta mq-tocable" onClick={() => setMenu(p)}>
          <div className="mq-fila sin">
            <Ficha icono={p.icon} color={p.color} />
            <span className="mq-fila-texto">
              <b>{p.name}</b>
              <small>
                {p.accountName}
                {p.daysLeft != null && ` · ${p.daysLeft >= 0 ? `quedan ${p.daysLeft} días` : 'fecha pasada'}`}
              </small>
            </span>
            {/* Sin la etiqueta de estado («Vas por detrás»…): la quitó él. */}
          </div>
          <span className="mq-saldo-cifra med">
            {dinero(p.saved)} <small>de {dinero(p.targetAmount)}</small>
          </span>
          <Barra pct={p.percent} color={colorDePlan(p)} />
          {p.perMonth != null && p.missing > 0 && (p.daysLeft ?? 0) >= 30 && <small className="mq-nota">Habría que apartar {dinero(p.perMonth)} al mes.</small>}
        </button>
      ))}
      {hechos.length > 0 && (
        <>
          <h3 className="mq-sub">Conseguidos</h3>
          <div className="mq-lista">
            {hechos.map((p) => (
              <button key={p.id} className="mq-fila" onClick={() => setMenu(p)}>
                <Ficha icono={p.icon} color={p.color} />
                <span className="mq-fila-texto">
                  <b>{p.name}</b>
                </span>
                <Importe m={p.targetAmount} tipo="plano" />
              </button>
            ))}
          </div>
        </>
      )}
      {menu && <Opciones titulo={menu.name} cerrar={() => setMenu(null)} opciones={opcionesDe(menu)} />}
      {editando && <NuevoPlan plan={editando} cerrar={() => setEditando(null)} />}
      {ahorrando && (
        <HojaCifra
          titulo={`Editar ahorro · ${ahorrando.name}`}
          rotulo="Ahorrado para este plan"
          inicial={ahorrando.reserved}
          permiteCero
          boton="Guardar"
          cerrar={() => setAhorrando(null)}
          guardar={(c) =>
            conCelebracion(() => hacer(() => window.bonk.goals.reserve([{ id: ahorrando.id, amount: c }]), 'Ahorro actualizado'))
          }
        />
      )}
      {archivando && <ArchivarPlan plan={archivando} cerrar={() => setArchivando(null)} />}
      {borrando && (
        <Confirmar
          titulo="Eliminar plan"
          texto={
            <>
              Se borra «<strong>{borrando.name}</strong>». El dinero de la hucha no se toca.
            </>
          }
          boton="Eliminar"
          cerrar={() => setBorrando(null)}
          hacerlo={() => hacer(() => window.bonk.goals.remove(borrando.id), 'Plan eliminado')}
        />
      )}
    </>
  )
}

/**
 * Quién cobra la deuda, con su logotipo de `lenders.ts` (lo pidió él: el logo en
 * vez del nombre escrito). Si no está en la lista, el nombre tal cual.
 */
function LogoCobrador({ id }: { id: string | null | undefined }): ReactNode {
  if (!id) return null
  const quien = findLender(id)
  if (!quien) return <small className="mq-cobrador-texto">{id}</small>
  return <img className="mq-cobrador" src={quien.logo} alt={quien.name} title={quien.name} />
}

function Deudas(): ReactNode {
  const deudas = useDato<DebtProgress[]>(() => window.bonk.scheduled.debts(), [])
  const pendiente = (deudas ?? []).reduce((s, d) => s + (d.left ?? 0), 0)
  // Las pagadas del todo, aparte y abajo (lo pidió él), como en Programados.
  const terminada = (d: DebtProgress): boolean => d.left === 0 || d.leftCount === 0
  const vivas = (deudas ?? []).filter((d) => !terminada(d))
  const hechas = (deudas ?? []).filter(terminada)
  const [menu, setMenu] = useState<DebtProgress | null>(null)
  const [recuotando, setRecuotando] = useState<DebtProgress | null>(null)
  const [saldando, setSaldando] = useState<DebtProgress | null>(null)
  const [recategorizando, setRecategorizando] = useState<DebtProgress | null>(null)
  const [borrando, setBorrando] = useState<DebtProgress | null>(null)
  // `opcionesDe` de Debts.tsx, tal cual.
  const opcionesDe = (d: DebtProgress): Opcion[] => [
    ...(!d.settled
      ? [
          {
            etiqueta: 'Pagar cuota actual',
            icono: 'check',
            elegir: () =>
              void conCelebracion(() => hacer(() => window.bonk.scheduled.postNow(d.scheduledId), `Cuota de ${d.title} apuntada`))
          },
          { etiqueta: 'Cambiar cuotas', icono: 'calendar', elegir: () => setRecuotando(d) }
        ]
      : []),
    ...(d.left != null && d.left > 0 ? [{ etiqueta: 'Pagar todo ahora', icono: 'invest', elegir: () => setSaldando(d) }] : []),
    { etiqueta: 'Cambiar categoría', icono: 'tag', elegir: () => setRecategorizando(d) },
    { etiqueta: 'Eliminar', icono: 'trash', peligrosa: true, elegir: () => setBorrando(d) }
  ]
  return (
    <>
      <section className="mq-tarjeta mq-resumen">
        <span className="mq-rotulo">Te queda por pagar</span>
        <Importe m={-pendiente} grande />
      </section>
      {deudas && deudas.length === 0 && <Vacio texto="Sin deudas. ¡Bien!" />}
      {vivas.map((d) => (
        <button key={d.scheduledId} className="mq-tarjeta mq-tocable" onClick={() => setMenu(d)}>
          <div className="mq-fila sin">
            <Ficha icono={d.categoryIcon} color={d.categoryColor} />
            <span className="mq-fila-texto">
              <span className="mq-fila-linea junto">
                <b>{d.title}</b>
                <LogoCobrador id={d.lender} />
              </span>
              <small>{d.once ? 'un pago' : `${dinero(d.installment)} al ${d.cadence}`}</small>
            </span>
            <Importe m={-(d.left ?? 0)} />
          </div>
          {/* Como en Deudas del escritorio: una raya por cuota; sin cuotas contadas, la barra de siempre. */}
          {d.leftCount != null ? (
            <div className="mq-cuotas">
              <BarraCuotas pagadas={d.paidCount} restantes={d.leftCount} fechas={d.leftDates} />
            </div>
          ) : (
            <Barra pct={d.percent ?? 0} color="var(--positive)" />
          )}
          <small className="mq-nota">
            {d.once
              ? `Total ${dinero(d.total ?? d.left ?? 0)}`
              : `${d.paidCount} pagadas · ${d.leftCount} por pagar`}
          </small>
        </button>
      ))}
      {hechas.length > 0 && (
        <>
          <h3 className="mq-sub">Terminadas</h3>
          <div className="mq-lista">
            {hechas.map((d) => (
              <button key={d.scheduledId} className="mq-fila" onClick={() => setMenu(d)}>
                <Ficha icono={d.categoryIcon} color={d.categoryColor} />
                <span className="mq-fila-texto">
                  <span className="mq-fila-linea junto">
                    <b>{d.title}</b>
                    <LogoCobrador id={d.lender} />
                  </span>
                  <small>
                    {d.once ? 'un pago' : `${d.paidCount} ${d.paidCount === 1 ? 'pago' : 'pagos'}`}
                    {d.lastPosted ? ` · ${diaCorto(d.lastPosted).dia} ${diaCorto(d.lastPosted).mes.toLowerCase()}` : ''}
                  </small>
                </span>
                <span className="mq-pagada">
                  <Importe m={d.paid} tipo="plano" />
                  <small>
                    <Icon name="check" size={12} /> pagada
                  </small>
                </span>
              </button>
            ))}
          </div>
        </>
      )}
      {menu && <Opciones titulo={menu.title} cerrar={() => setMenu(null)} opciones={opcionesDe(menu)} />}
      {recuotando && <CambiarCuotas deuda={recuotando} cerrar={() => setRecuotando(null)} />}
      {saldando && <SaldarDeuda deuda={saldando} cerrar={() => setSaldando(null)} />}
      {recategorizando && (
        <ElegirCategoria
          titulo={`Categoría · ${recategorizando.title}`}
          actual={recategorizando.categoryId}
          cerrar={() => setRecategorizando(null)}
          elegir={(id) =>
            hacer(() => window.bonk.scheduled.setCategory(recategorizando.scheduledId, id), 'Categoría cambiada')
          }
        />
      )}
      {borrando && (
        <Confirmar
          titulo="Eliminar deuda"
          texto={
            <>
              Se borra «<strong>{borrando.title}</strong>» y deja de generar cuotas. Las cuotas ya apuntadas se quedan
              como movimientos.
            </>
          }
          boton="Eliminar"
          cerrar={() => setBorrando(null)}
          hacerlo={() => hacer(() => window.bonk.scheduled.remove(borrando.scheduledId), 'Deuda eliminada')}
        />
      )}
    </>
  )
}

type PartePlan = 'presup' | 'ahorro' | 'deudas'

function Plan({ parte, setParte }: { parte: PartePlan; setParte: (p: PartePlan) => void }): ReactNode {
  return (
    <>
      <Cabecera titulo="Plan" />
      <div className="mq-segmento">
        {(
          [
            ['presup', 'Presupuestos'],
            ['ahorro', 'Ahorro'],
            ['deudas', 'Deudas']
          ] as const
        ).map(([v, n]) => (
          <button key={v} className={parte === v ? 'activo' : undefined} onClick={() => setParte(v)}>
            {n}
          </button>
        ))}
      </div>
      {/* Las tres montadas, como las pestañas: cambiar de una a otra no recarga nada. */}
      <div hidden={parte !== 'presup'}>
        <Presupuestos />
      </div>
      <div hidden={parte !== 'ahorro'}>
        <Planes />
      </div>
      <div hidden={parte !== 'deudas'}>
        <Deudas />
      </div>
    </>
  )
}

/* ================================================================
   El armazón
   ================================================================ */

function Cabecera({ titulo, accion }: { titulo: string; accion?: ReactNode }): ReactNode {
  return (
    <header className="mq-cab">
      <h1>{titulo}</h1>
      {accion}
    </header>
  )
}

export function Maqueta(): ReactNode {
  // Las categorías, cargadas desde el principio (y al día): el «Nuevo movimiento» sube ya con ellas.
  useDato(() => window.bonk.categories.list(), [], 'categorias')
  const [avisos, quitarAviso] = useAvisos()
  const [aviso, setAviso] = useState<Aviso | null>(null)
  useEffect(() => {
    ponerAviso = setAviso
    return () => {
      ponerAviso = null
    }
  }, [])
  useEffect(() => {
    if (!aviso) return
    const t = setTimeout(() => setAviso(null), aviso.error ? 4500 : 2200)
    return () => clearTimeout(t)
  }, [aviso])
  const [pestaña, setPestaña] = useState<Pestaña>('mov')
  const [cuenta, setCuenta] = useState<number | null>(null)
  const [detalle, setDetalle] = useState<TransactionView | null>(null)
  const [nuevo, setNuevo] = useState(false)
  const [nuevaProgramada, setNuevaProgramada] = useState(false)
  // La ficha de una cuenta: la cuenta tocada, o `nueva` desde el «+» de Cuentas.
  const [fichaCuenta, setFichaCuenta] = useState<AccountWithBalance | 'nueva' | null>(null)
  const [partePlan, setPartePlan] = useState<PartePlan>('presup')
  // El «+» de Plan crea lo del apartado que se mira (lo pidió él).
  const [nuevoEnPlan, setNuevoEnPlan] = useState<PartePlan | null>(null)
  const [devuelve, setDevuelve] = useState<TransactionView | null>(null)
  const [editando, setEditando] = useState<TransactionView | null>(null)
  // «Arriba» (lo pidió él): sale en Movimientos cuando se ha bajado más de dos pantallas.
  const [lejos, setLejos] = useState(false)
  const subir = (): void => paneles.current[indice]?.scrollTo({ top: 0, behavior: 'smooth' })

  useEffect(() => {
    document.documentElement.classList.add('maqueta')
    window.bonk.settings
      .get()
      .then((s) => {
        const oscuro = s.theme === 'dark' || (s.theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches)
        document.documentElement.dataset.theme = oscuro ? 'dark' : 'light'
        document.documentElement.dataset.palette = s.palette
      })
      .catch(() => undefined)
  }, [])

  /*
   * Las cinco pestañas van una al lado de otra en un carril que se desliza de
   * lado (lo pidió él: «cambiar entre menús deslizando», y que vaya fluido). Es
   * el deslizamiento del propio iPhone, con `scroll-snap`: sigue al dedo y
   * encaja en cada pestaña. Cada una tiene su propio scroll, así que vuelve a
   * donde la dejaste, y todas se quedan montadas: no pasan por un «0,00 €»
   * mientras llegan los datos.
   */
  const pista = useRef<HTMLDivElement>(null)
  const paneles = useRef<Array<HTMLDivElement | null>>([])
  const indice = PESTAÑAS.findIndex((p) => p.id === pestaña)
  // Al tocar una pestaña lejana, el carril pasa por las de en medio: mientras
  // viaja, la barra ya marca la de destino y no va saltando por el camino.
  const destino = useRef<number | null>(null)
  const cambiarPestaña = (p: Pestaña): void => {
    const i = PESTAÑAS.findIndex((x) => x.id === p)
    const el = pista.current
    if (!el) return
    destino.current = i
    el.scrollTo({ left: i * el.clientWidth, behavior: 'smooth' })
    setPestaña(p)
  }
  const alDeslizar = (): void => {
    const el = pista.current
    if (!el || !el.clientWidth) return
    const i = Math.round(el.scrollLeft / el.clientWidth)
    if (destino.current != null) {
      if (Math.abs(el.scrollLeft - destino.current * el.clientWidth) < 2) destino.current = null
      return
    }
    const p = PESTAÑAS[i]
    if (p && p.id !== pestaña) setPestaña(p.id)
  }
  useEffect(() => {
    const panel = paneles.current[indice]
    setLejos(!!panel && panel.scrollTop > panel.clientHeight * 2)
  }, [indice])
  // Si cambia el ancho (girar el móvil), el carril se queda en su pestaña.
  useEffect(() => {
    const recolocar = (): void => {
      const el = pista.current
      if (el) el.scrollTo({ left: indice * el.clientWidth })
    }
    window.addEventListener('resize', recolocar)
    return () => window.removeEventListener('resize', recolocar)
  }, [indice])

  return (
    <div className="mq">
      <div className="mq-carril" ref={pista} onScroll={alDeslizar}>
        {PESTAÑAS.map((p, i) => (
          <div
            key={p.id}
            className="mq-scroll"
            ref={(el) => {
              paneles.current[i] = el
            }}
            onScroll={(e) => {
              if (i === indice) setLejos(e.currentTarget.scrollTop > e.currentTarget.clientHeight * 2)
            }}
          >
            {p.id === 'mov' && <Movimientos abrir={setDetalle} cuenta={cuenta} setCuenta={setCuenta} />}
            {p.id === 'prog' && <Programados />}
            {p.id === 'cuentas' && <Cuentas abrir={setFichaCuenta} />}
            {p.id === 'informes' && <Informes />}
            {p.id === 'plan' && <Plan parte={partePlan} setParte={setPartePlan} />}
          </div>
        ))}
      </div>

      {(pestaña === 'mov' || pestaña === 'cuentas' || pestaña === 'prog' || pestaña === 'plan') && (
        <button
          className="mq-mas"
          onClick={() =>
            pestaña === 'plan'
              ? setNuevoEnPlan(partePlan)
              : pestaña === 'prog'
                ? setNuevaProgramada(true)
                : pestaña === 'cuentas'
                  ? setFichaCuenta('nueva')
                  : setNuevo(true)
          }
          aria-label={
            pestaña === 'plan'
              ? { presup: 'Nuevo presupuesto', ahorro: 'Nuevo plan', deudas: 'Nueva deuda' }[partePlan]
              : pestaña === 'prog'
                ? 'Nueva programada'
                : pestaña === 'cuentas'
                  ? 'Nueva cuenta'
                  : 'Nuevo movimiento'
          }
        >
          <Icon name="plus" size={28} strokeWidth={2.2} />
        </button>
      )}

      {pestaña === 'mov' && lejos && (
        <button className="mq-arriba" onClick={subir}>
          <Icon name="arrowUp" size={15} strokeWidth={2.2} /> Arriba
        </button>
      )}

      <nav className="mq-pestañas">
        {PESTAÑAS.map((p) => (
          <button
            key={p.id}
            className={pestaña === p.id ? 'activo' : undefined}
            // Como en cualquier app del iPhone: tocar la pestaña en la que ya estás sube arriba.
            onClick={() => (pestaña === p.id ? subir() : cambiarPestaña(p.id))}
            aria-label={p.nombre}
            title={p.nombre}
          >
            <Icon name={p.icono} size={25} />
          </button>
        ))}
      </nav>

      {detalle && (
        <DetalleMovimiento
          t={detalle}
          cuenta={cuenta}
          cerrar={() => setDetalle(null)}
          reembolsar={(t) => {
            setDetalle(null)
            setDevuelve(t)
            setNuevo(true)
          }}
          editar={(t) => {
            setDetalle(null)
            setEditando(t)
          }}
        />
      )}
      {nuevo && (
        <NuevoMovimiento
          cerrar={() => {
            setNuevo(false)
            setDevuelve(null)
          }}
          cuentaMirada={pestaña === 'mov' ? cuenta : null}
          devuelve={devuelve}
        />
      )}
      {editando && <NuevoMovimiento cerrar={() => setEditando(null)} cuentaMirada={null} devuelve={null} editar={editando} />}
      {nuevaProgramada && <NuevaProgramada cerrar={() => setNuevaProgramada(false)} />}
      {fichaCuenta && (
        <FichaCuenta cuenta={fichaCuenta === 'nueva' ? null : fichaCuenta} cerrar={() => setFichaCuenta(null)} />
      )}
      {nuevoEnPlan === 'presup' && <NuevoPresupuesto cerrar={() => setNuevoEnPlan(null)} />}
      {nuevoEnPlan === 'ahorro' && <NuevoPlan cerrar={() => setNuevoEnPlan(null)} />}
      {nuevoEnPlan === 'deudas' && <NuevaProgramada nuevaDeuda cerrar={() => setNuevoEnPlan(null)} />}
      <ColaDeAvisos cola={avisos} quitar={quitarAviso} />
      {aviso && <div className={`mq-toast${aviso.error ? ' error' : ''}`}>{aviso.texto}</div>}
    </div>
  )
}
