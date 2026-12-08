import {
  Fragment,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode
} from 'react'
import { useStore, usePreferredAccountId } from '../lib/store'
import { useEntrada } from '../lib/animaciones'
import { Icon } from '../components/Icon'
import { Segmented, Loading, EmptyState, Avatar } from '../components/ui'
import { MenuContextual, type OpcionMenu } from '../components/MenuContextual'
import { CategoriaRapida } from '../components/CategoriaRapida'
import { PresupuestoRapido } from '../components/PresupuestoRapido'
import { MonthlyBars, NetLine } from '../components/charts'
import { formatMoney, currencySymbol } from '@shared/money'
import { today, daysBetween, formatDate, formatShortMonth } from '@shared/dates'
import { CalendarioDeTramo } from '../components/DateInput'
import { Teletipo, type Dato } from '../components/Teletipo'
import {
  NOMBRES_DE_RANGO,
  rangoDe,
  comparacionDe,
  comparacionDelMes,
  esDeUnMes,
  mesesAnteriores,
  mesesCerrados,
  nombreDeMes,
  type RangoId
} from '@shared/rangos'
import { repartoComparado } from '@shared/reparto'
import type { Category, CategoryKind, CategoryTotal, MonthlyPoint } from '@shared/types'

const api = window.bonk

/*
 * Los mismos periodos que en Movimientos, y calculados por la misma función.
 *
 * Aquí «Este año» llegaba a fin de año mientras allí llegaba a fin de mes, y de
 * esa diferencia salía que la media diaria del mismo periodo dijera 45,84 € en
 * una pantalla y 59,21 € en la otra.
 *
 * Los mismos y ninguno más: «Año pasado» tuvo su botón hasta que «Personalizado»
 * llegó a esta pantalla, y con dos fechas se pide igual. Siete pastillas para lo
 * que hacen seis es una fila más larga de leer a cambio de nada.
 */
const PERIODS: RangoId[] = ['month', 'prev', 'quarter', 'year', 'all', 'custom']

/**
 * Una categoría se puede abrir cuando tiene desglose y al menos dos entradas,
 * o una sola que no sea el cajón «Sin nota»: abrir una fila para enseñar la
 * misma cifra otra vez no aporta nada.
 */
function hasBreakdown(row: CategoryTotal): boolean {
  if (row.categoryId === null || row.notes.length === 0) return false
  return row.notes.length > 1 || row.notes[0].note !== 'Sin nota'
}

/** Cómo se llama el periodo con el que se compara cada pastilla. */
const CONTRA: Partial<Record<RangoId, string>> = {
  month: 'el mes pasado',
  prev: 'el mes anterior',
  quarter: 'los tres meses de antes',
  year: 'el año pasado',
  custom: 'los mismos días de antes'
}

/**
 * Si esa diferencia es buena o mala.
 *
 * No lo decide el signo sino lo que significa: gastar más es rojo y gastar menos
 * es verde, pero en los ingresos es justo al revés. Sin esa vuelta, un mes en el
 * que has cobrado menos saldría en verde por ser un número más pequeño.
 */
/**
 * «Frente a el mes pasado» no lo dice nadie: en castellano a + el es al.
 *
 * Solo se contrae cuando el nombre del periodo empieza por el artículo. «Los
 * tres meses de antes» y «los mismos días de antes» van en plural y se quedan
 * como están.
 */
function frenteA(contra: string): string {
  return contra.startsWith('el ') ? `Frente al ${contra.slice(3)}` : `Frente a ${contra}`
}

function tonoDe(delta: number, kind: CategoryKind): string {
  if (delta === 0) return 'muted'
  return delta > 0 === (kind === 'expense') ? 'negative' : 'positive'
}

/**
 * Cuánto ha cambiado una cifra, a la derecha de ella y en pequeño.
 *
 * La misma insignia para las tarjetas de arriba y para las filas de la tabla:
 * un triángulo, una cifra y su color. Sin coletilla debajo, porque contra qué se
 * compara ya lo dice una vez la cabecera y repetirlo en cada línea es llenar la
 * pantalla de la misma frase.
 *
 * Los dos casos que no son un porcentaje se dicen con un signo y no con una
 * palabra: «=» cuando no ha cambiado y «-» cuando no hay con qué comparar. Una
 * palabra al lado de una cifra pesa más que la cifra.
 */
export function Cambio({
  ahora,
  antes,
  kind,
  pista,
  unidad = 'porcentaje',
  formatea
}: {
  ahora: number
  antes: number
  kind: CategoryKind
  /** Las dos cifras crudas, para el rótulo de al pasar por encima. */
  pista: string
  /**
   * En qué se mide la diferencia.
   *
   * El porcentaje dice si algo se ha disparado, y los euros dicen cuánto es eso
   * en dinero: un 40 % más en Restaurantes y un 40 % más en Alquiler no cuestan
   * lo mismo, y mirando solo el porcentaje las categorías pequeñas parecen el
   * problema. Ninguna de las dos sobra, así que se elige.
   */
  unidad?: 'porcentaje' | 'valor'
  /**
   * Cómo se escribe la diferencia cuando no va en porcentaje.
   *
   * Lo pone quien llama porque no todas las cifras son dinero: la diferencia de
   * «Gasto total» son euros y la de «Movimientos» son movimientos, y un «▲ 3 €»
   * donde han entrado tres apuntes más sería mentira.
   */
  formatea?: (valor: number) => string
}): ReactNode {
  const delta = ahora - antes

  // Clavado, en cualquiera de las dos unidades.
  if (delta === 0) {
    return (
      <span className="cambio signo muted" title={pista}>
        =
      </span>
    )
  }

  if (unidad === 'valor') {
    /*
     * En valor absoluto no hay división, así que tampoco hay caso imposible: una
     * categoría que antes no existía ha subido justo lo que vale ahora, y eso
     * es una diferencia perfectamente decible.
     */
    return (
      <span className={`cambio ${tonoDe(delta, kind)}`} title={pista}>
        {delta > 0 ? '▲' : '▼'} {(formatea ?? String)(Math.abs(delta))}
      </span>
    )
  }

  /*
   * Sin nada antes no hay porcentaje: dividir entre cero no da un número, y un
   * «+100 %» diría que se ha doblado cuando no había nada que doblar.
   */
  if (antes === 0) {
    return (
      <span className="cambio signo muted" title={pista}>
        -
      </span>
    )
  }

  const porcentaje = Math.round((delta / antes) * 100)
  // Por debajo del uno por ciento no ha cambiado nada que merezca decirse.
  if (porcentaje === 0) {
    return (
      <span className="cambio signo muted" title={pista}>
        =
      </span>
    )
  }

  return (
    <span className={`cambio ${tonoDe(delta, kind)}`} title={pista}>
      {delta > 0 ? '▲' : '▼'} {Math.abs(porcentaje)}%
    </span>
  )
}

export function ReportsView(): ReactNode {
  // El catálogo de categorías, con su ficha completa. Se llama así y no
  // `categories` porque ese nombre ya lo lleva aquí el desglose del periodo,
  // que son totales y no fichas.
  const { settings, accounts, categories: catalogo, revision, run, toast, fail, updateSettings } =
    useStore()
  const [period, setPeriod] = useState<RangoId>('month')
  const [kind, setKind] = useState<CategoryKind>('expense')
  /** Las barras del reparto crecen al asomar, y al cambiar de periodo van de un largo al otro. */
  const [entradaReparto, estadoReparto] = useEntrada<HTMLTableElement>()
  /*
   * De qué cuenta va el informe.
   *
   * Siempre de una, la principal al abrir. No hay «todas juntas»: un informe de
   * todo mete por medio la hucha y lo apartado, y la cifra que sale no es de
   * nadie. `null` es el caso degenerado de no tener ni una cuenta.
   *
   * Se mira una cada vez, como en Movimientos: pulsar otra cambia de cuenta, y
   * volver a pulsar la que ya está puesta no hace nada.
   */
  const cuentaPrincipal = usePreferredAccountId()
  const [cuenta, setCuenta] = useState<number | null>(() => cuentaPrincipal || null)
  const [categories, setCategories] = useState<CategoryTotal[]>([])
  const [monthly, setMonthly] = useState<MonthlyPoint[]>([])
  /*
   * Solo se enseña el cargando la primera vez.
   *
   * Cualquier recarga posterior —cambiar de periodo, mover una categoría—
   * llegaba vaciando la pantalla y volviéndola a montar, y en el camino la
   * cabecera entera daba un salto. Los datos de antes siguen siendo válidos
   * mientras llegan los nuevos: se quedan puestos y se cambian de golpe.
   */
  const [cargado, setCargado] = useState(false)
  const [expanded, setExpanded] = useState<Set<number>>(new Set())
  /*
   * Editar una categoría sin salir del informe.
   *
   * El informe es donde se ve que una categoría está mal puesta —el color que no
   * distingue, el nombre que no dice nada, la que habría que archivar—, y hasta
   * ahora había que irse a Categorías, buscarla y volver. Va por clic derecho y
   * no por un lápiz en la fila: la fila ya se pulsa para desplegar el desglose,
   * y un botón encima competiría con eso en todas las filas para lo que se usa
   * de vez en cuando.
   */
  const [menu, setMenu] = useState<{ categoria: Category; x: number; y: number } | null>(null)
  const [moviendo, setMoviendo] = useState<{ categoria: Category; ids: number[] } | null>(null)
  /** La categoría a la que se le está poniendo presupuesto desde su clic derecho. */
  const [poniendoPresupuesto, setPoniendoPresupuesto] = useState<Category | null>(null)
  /*
   * En qué se miden las diferencias: la columna Balance y la cinta de arriba.
   *
   * Las dos comparan contra el mismo periodo, así que no pueden medirlo cada una
   * a su manera. El porcentaje enseña qué se ha disparado y el valor enseña
   * cuánto es eso —de dinero en las cifras de dinero, de movimientos en el
   * recuento—, y ninguna de las dos sobra.
   *
   * No se guarda en los ajustes: es cómo se está mirando esto ahora mismo, y se
   * cambia varias veces en la misma sesión. Un ajuste que se toca cada dos
   * minutos no es un ajuste.
   */
  const balanceEn = settings.balanceEn
  const [span, setSpan] = useState<{ from: string; to: string } | null>(null)
  /** El mismo reparto, del periodo de antes: es contra lo que se compara. */
  const [antes, setAntes] = useState<CategoryTotal[]>([])
  /** El reparto de los meses cerrados del periodo: de él sale la media al mes. */
  const [cerrado, setCerrado] = useState<CategoryTotal[]>([])
  /*
   * El tramo de «Personalizado», o `null` mientras no se haya elegido ninguno.
   *
   * Arrancaban valiendo el mes en curso, y esas fechas heredadas se escribían al
   * lado del botón en cuanto se pulsaba «Personalizado» —antes de tocar el
   * calendario— como si las hubiera elegido alguien.
   */
  const [customFrom, setCustomFrom] = useState<string | null>(null)
  const [customTo, setCustomTo] = useState<string | null>(null)
  /** El calendario del tramo está abierto. Lo abre «Personalizado» y nada más. */
  const [eligiendoTramo, setEligiendoTramo] = useState(false)
  /*
   * El mes contra el que se compara, cuando no es el de justo antes.
   *
   * `null` es la comparación de siempre, y a ella se vuelve al cambiar de
   * pastilla: julio elegido mirando septiembre no significa nada mirando «Mes
   * pasado». Cambiar de cuenta no lo toca, que ahí se sigue queriendo ver lo
   * mismo de otra cuenta. Solo lo leen las pastillas de un mes.
   */
  const [contraMes, setContraMes] = useState<string | null>(null)
  /** Dónde se abre la lista de meses, o `null` si está cerrada. */
  const [listaDeMeses, setListaDeMeses] = useState<{ x: number; y: number } | null>(null)

  useEffect(() => {
    // También por cuenta: si no, «Todo» arrancaría en el primer movimiento de
    // cualquier cuenta y el informe empezaría con meses vacíos por delante.
    api.reports.span(cuenta).then(setSpan).catch(fail('el histórico'))
  }, [cuenta, revision])

  const toggle = (categoryId: number): void => {
    setExpanded((current) => {
      const next = new Set(current)
      if (!next.delete(categoryId)) next.add(categoryId)
      return next
    })
  }

  /*
   * Los dos que no salen de la fecha de hoy.
   *
   * «Todo» va del primer movimiento al último, así que se le pregunta a los
   * datos; mientras la respuesta no ha llegado se enseña el día de hoy, que es
   * un rango vacío y no una fecha rara. «Personalizado» lo escribes tú.
   */
  const range = useMemo(() => {
    // Sin tramo elegido todavía —el calendario está delante— el informe sigue
    // enseñando el mes en curso, que es de donde se viene al pulsar el botón.
    if (period === 'custom') {
      if (customFrom && customTo) return { from: customFrom, to: customTo }
      return rangoDe('month') ?? { from: today(), to: today() }
    }
    if (period === 'all') return span ?? { from: today(), to: today() }
    return rangoDe(period) ?? { from: today(), to: today() }
  }, [period, span, customFrom, customTo])
  // Con qué se compara y hasta dónde. «Todo» no tiene un antes.
  const mesElegido = esDeUnMes(period) ? contraMes : null
  const comparacion = useMemo(
    () => (mesElegido ? comparacionDelMes(mesElegido) : comparacionDe(period, range)),
    [period, range, mesElegido]
  )
  // «el mes pasado» cuando es el de siempre; «julio» cuando se ha elegido otro.
  const contra = mesElegido ? nombreDeMes(mesElegido, range.from) : (CONTRA[period] ?? 'antes')
  // En el rótulo de al pasar por encima va detrás de una cifra: «399 € en julio».
  const contraEnPista = mesElegido ? `en ${contra}` : contra
  const currency = settings.baseCurrency
  /*
   * Los meses que reparte la media al mes: los enteros y ya acabados. Sin dos de
   * ellos no hay columna. Ver `mesesCerrados`.
   */
  const cerrados = useMemo(() => mesesCerrados(range), [range])

  useEffect(() => {
    Promise.all([
      api.reports.categories(range.from, range.to, kind, cuenta),
      api.reports.monthly(12, cuenta),
      // El de antes se pide igual: es la misma consulta con otras fechas.
      comparacion
        ? api.reports.categories(comparacion.from, comparacion.to, kind, cuenta)
        : Promise.resolve([] as CategoryTotal[]),
      cerrados
        ? api.reports.categories(cerrados.from, cerrados.to, kind, cuenta)
        : Promise.resolve([] as CategoryTotal[])
    ])
      .then(([nextCategories, nextMonthly, nextAntes, nextCerrado]) => {
        setCategories(nextCategories)
        setMonthly(nextMonthly)
        setAntes(nextAntes)
        setCerrado(nextCerrado)
      })
      .catch(fail('los informes'))
      .finally(() => setCargado(true))
  }, [range, kind, comparacion, cerrados, cuenta, revision])

  const total = categories.reduce((sum, item) => sum + item.total, 0)
  const totalAntes = antes.reduce((sum, item) => sum + item.total, 0)

  /**
   * Cada categoría de este periodo con lo que llevaba en el anterior al lado, y
   * a cero las que solo salen en el anterior.
   */
  const filas = useMemo(() => repartoComparado(categories, antes), [categories, antes])
  /**
   * Lo de cada categoría y de cada nota suya en los meses cerrados, para
   * dividirlo entre ellos. Es el mismo emparejamiento que el de la comparación,
   * fila a fila con `filas`: ahí el «antes» es el otro periodo y aquí los meses
   * cerrados.
   */
  const enCerrados = useMemo(() => repartoComparado(categories, cerrado), [categories, cerrado])
  /*
   * Qué meses cuenta la media, escrito bajo su título: «ene – sep». Con el año
   * cuando el tramo cruza uno, que «sep – sep» no dice nada.
   */
  const mesesDeLaMedia = cerrados
    ? cerrados.from.slice(0, 4) === cerrados.to.slice(0, 4)
      ? `${formatShortMonth(cerrados.from)} – ${formatShortMonth(cerrados.to)}`
      : `${formatShortMonth(cerrados.from)} ${cerrados.from.slice(0, 4)} – ${formatShortMonth(cerrados.to)} ${cerrados.to.slice(0, 4)}`
    : ''

  /*
   * Los movimientos que se van a mudar de categoría.
   *
   * Se piden al abrir el cuadro y no al aceptarlo, para poder decir cuántos son
   * antes de que se decida nada: mover cuarenta movimientos de golpe no puede
   * ser una sorpresa. Y los mismos ids que se cuentan son los que luego se
   * mueven, así que la cifra que se enseña no puede desmentirse después.
   *
   * Solo los del periodo que se está mirando, que es lo que la fila cuenta. Una
   * categoría arrastra años de movimientos, y mover en silencio los de enero
   * porque estabas mirando agosto es tocar datos que no tenías delante.
   *
   * Se piden a la lista y no se sacan del desglose porque el desglose son
   * totales, no movimientos: no lleva ni un id. De paso entran los reembolsos,
   * que el desglose no cuenta pero que llevan la categoría del gasto que
   * devuelven: dejarlos atrás partiría el gasto y su devolución en dos
   * categorías distintas.
   */
  const abrirMudanza = async (categoria: Category): Promise<void> => {
    const filas = await run(() =>
      api.transactions.list({
        from: range.from,
        to: range.to,
        categoryIds: [categoria.id],
        // Y solo los de la cuenta que se está mirando, por lo mismo que el
        // periodo: la fila cuenta esos, y arrastrar los de otra cuenta sería
        // mover datos que no estaban delante.
        accountIds: cuenta == null ? undefined : [cuenta],
        limit: 100000
      })
    )
    if (!filas) return
    if (filas.length === 0) {
      toast(`${categoria.name} no tiene movimientos en este periodo`, 'error')
      return
    }
    setMoviendo({ categoria, ids: filas.map((item) => item.id) })
  }

  const mover = async (hasta: number | null): Promise<void> => {
    if (!moviendo || hasta === moviendo.categoria.id) return
    const nombre = hasta == null ? 'Sin categoría' : catalogo.find((item) => item.id === hasta)?.name
    const cuantos = moviendo.ids.length
    await run(
      () => api.transactions.setCategory(moviendo.ids, hasta),
      `${cuantos} ${cuantos === 1 ? 'movimiento pasa' : 'movimientos pasan'} a ${nombre}`
    )
  }

  // La barra de cada fila se mide contra la categoría más grande, no contra el
  // total: si se midiera contra el total, todas saldrían diminutas.
  const widest = Math.max(1, ...categories.map((item) => item.total))
  const movements = categories.reduce((sum, item) => sum + item.count, 0)
  /*
   * Entre los días que han pasado, no entre los que mide el rango.
   *
   * Dividiendo por el rango entero, «Este mes» a día 3 decía que gastas la
   * décima parte de lo que gastas, y «Este año» en agosto repartía entre los
   * doce meses cuatro que aún no han llegado. Además decía una cosa distinta de
   * la que dice Movimientos del mismo periodo, que es peor que las dos.
   *
   * Las fechas se leen con `parseISO` y no con `new Date`, que interpreta
   * «YYYY-MM-DD» como UTC y en España cambia el día.
   */
  const movimientosAntes = antes.reduce((sum, item) => sum + item.count, 0)

  /*
   * La media del periodo anterior se reparte entre sus días, todos.
   *
   * El de ahora se reparte entre los transcurridos, porque los que faltan no han
   * pasado; el de antes ya está cerrado, así que sus días son los suyos. Comparar
   * dos ritmos así es lo único que tiene sentido: son euros por día, y da igual
   * que un mes tenga treinta y el otro treinta y uno.
   */
  const mediaAntes = (() => {
    if (!comparacion) return 0
    const dias = Math.max(1, daysBetween(comparacion.from, comparacion.to) + 1)
    return Math.round(totalAntes / dias)
  })()

  const dailyAverage = (() => {
    const hoy = today()
    const fin = range.to > hoy ? hoy : range.to
    const days = Math.max(1, daysBetween(range.from, fin) + 1)
    return Math.round(total / days)
  })()

  /*
   * Lo que desfila por la cinta.
   *
   * Las tres primeras son las que llevaban las tarjetas. Las otras dos salen de
   * lo que ya está calculado —no se le pregunta nada nuevo a los datos— y están
   * porque tres cifras dando vueltas se ven raras: un teletipo necesita algo
   * que contar.
   *
   * No va en un `useMemo`: el bucle de la cinta no depende de esta lista sino
   * de cuántas cifras tiene, así que volver a construirla en cada dibujo no
   * reinicia nada. Memorizarla obligaría a listar media pantalla de
   * dependencias para no ganar nada.
   */
  const euros = (valor: number): string => formatMoney(valor, currency)
  const insignia = (
    ahora: number,
    valorAntes: number,
    formatea: (valor: number) => string
  ): ReactNode =>
    comparacion ? (
      <Cambio
        ahora={ahora}
        antes={valorAntes}
        kind={kind}
        unidad={balanceEn}
        formatea={formatea}
        pista={`${formatea(ahora)} ahora · ${formatea(valorAntes)} ${contraEnPista}`}
      />
    ) : undefined

  // Lo que cuesta un movimiento de media, que no es lo mismo que lo que cuesta
  // un día: un día con ocho compras y otro con una valen igual aquí.
  const porMovimiento = movements > 0 ? Math.round(total / movements) : 0
  const porMovimientoAntes = movimientosAntes > 0 ? Math.round(totalAntes / movimientosAntes) : 0

  const cifras: Dato[] = [
    {
      // Gasto e ingreso, aunque en una cuenta de ahorro o de inversión aquí
      // dentro vayan también sus traspasos.
      //
      // La 2.24.0 los llamó salidas y entradas por eso mismo, porque un traspaso
      // no es ni una cosa ni la otra: el dinero sigue siendo tuyo y solo cambia
      // de bolsillo. Duró tres días. Leído en la pantalla no ayudaba —«salidas»
      // no es como se piensa el gasto de un mes—, y el matiz que ganaba el
      // rótulo no compensaba lo que costaba entenderlo. La cuenta que hay
      // debajo no ha cambiado: en una hucha, el traspaso sigue contando.
      label: kind === 'expense' ? 'Gasto total' : 'Ingreso total',
      value: euros(total),
      tone: kind === 'expense' ? 'negative' : 'positive',
      cambio: insignia(total, totalAntes, euros)
    },
    {
      label: 'Movimientos',
      value: String(movements),
      cambio: insignia(movements, movimientosAntes, String)
    },
    {
      label: 'Media diaria',
      value: euros(dailyAverage),
      cambio: insignia(dailyAverage, mediaAntes, euros)
    },
    {
      label: 'Por movimiento',
      value: euros(porMovimiento),
      cambio: insignia(porMovimiento, porMovimientoAntes, euros)
    }
  ]

  /*
   * La diferencia en euros, que es la que se le quitó a la insignia.
   *
   * En la tabla estorbaba: una cifra en euros dentro de una columna de
   * porcentajes canta, y allí lo que se comparan son categorías entre sí. Aquí
   * hay sitio de sobra y es el número que de verdad se busca —«¿cuánto más he
   * gastado este mes?»—, que un porcentaje solo no responde.
   */
  if (comparacion) {
    const diferencia = total - totalAntes
    const tono = tonoDe(diferencia, kind)
    cifras.push({
      label: frenteA(contra),
      value: formatMoney(diferencia, currency, { sign: true }),
      tone: tono === 'muted' ? 'neutral' : (tono as 'positive' | 'negative')
    })
  }

  /** El tramo elegido escrito, cuando hay uno. Se pinta en dos sitios. */
  const tramo =
    period === 'custom' && customFrom && customTo
      ? `${formatDate(customFrom)} – ${formatDate(customTo)}`
      : null

  return (
    <>
      <div className="card">
        <div className="card-header" style={{ flexWrap: 'wrap' }}>
          {/* Parte la fila: en ventana estrecha los seis botones no caben en
              un renglón y «Personalizado» se salía de la tarjeta. */}
          <div className="row tight wrap">
            {PERIODS.map((id) => (
              <button
                key={id}
                className={`btn small${period === id ? ' primary' : ' ghost'}`}
                onClick={() => {
                  // Otra pastilla vuelve a la comparación de siempre. La misma
                  // otra vez no cambia nada, así que tampoco lo elegido.
                  if (id !== period) setContraMes(null)
                  setPeriod(id)
                  // «Personalizado» no dice nada por sí solo: lo que se pide al
                  // pulsarlo es elegir los dos días, así que el calendario sale
                  // sin tener que ir a buscarlo. Y vuelve a salir si se pulsa
                  // otra vez estando ya puesto, que es cómo se cambia el tramo.
                  if (id === 'custom') {
                    // Se entra a elegir uno nuevo, así que el de antes deja de
                    // enseñarse mientras tanto: es lo mismo que hace el
                    // calendario, que abre en blanco. Pulsarlo estando ya en
                    // «Personalizado» es solo volver a mirar, y ahí el tramo
                    // puesto se queda.
                    if (period !== 'custom') {
                      setCustomFrom(null)
                      setCustomTo(null)
                    }
                    setEligiendoTramo(true)
                  }
                }}
              >
                {NOMBRES_DE_RANGO[id]}
              </button>
            ))}

            {/* El tramo elegido, escrito al lado del botón que lo pone. Es un
                rótulo y no un campo: no hay nada que tocar ahí, para cambiarlo
                se vuelve a pulsar «Personalizado».

                Aquí mientras la cabecera quepa en un renglón; si se parte, se
                enseña el gemelo que hay abajo, junto al botón de descargar. Lo
                decide la hoja de estilos. */}
            {tramo && (
              <span className="small muted tramo-elegido con-el-periodo">{tramo}</span>
            )}
          </div>
          <div className="spacer" />

          {/*
            El tramo y el botón, en el mismo grupo.
            Sueltos, al estrecharse la ventana bajaba solo el botón y el tramo se
            quedaba arriba, con el hueco del botón por medio: parecía de otra
            fila. Juntos bajan a la vez y siguen leyéndose como lo que son, el
            periodo y qué hacer con él.
          */}
          <div className="row tight">
            {/* El gemelo del rótulo de arriba: este es el que se ve cuando la
                cabecera se parte, para que el tramo baje con su botón. */}
            {tramo && <span className="small muted tramo-elegido con-el-boton">{tramo}</span>}

            <button
              className="btn small mini contorno"
              onClick={async () => {
                const result = await run(() =>
                  api.informe.exportPdf({
                    from: range.from,
                    to: range.to,
                    // El PDF es lo que hay en pantalla: si el informe va de una
                    // cuenta, el documento va de esa cuenta.
                    accountIds: cuenta == null ? undefined : [cuenta]
                  })
                )
                if (result) toast(`${result.count} movimientos exportados`, 'success')
              }}
            >
              <Icon name="download" size={14} />
              Descargar PDF
            </button>
          </div>

          {eligiendoTramo && (
            <CalendarioDeTramo
              desde={customFrom ?? undefined}
              onChange={(from, to) => {
                setCustomFrom(from)
                setCustomTo(to)
                setEligiendoTramo(false)
              }}
              onClose={() => {
                setEligiendoTramo(false)
                // Cerrado sin elegir y sin tramo de antes: «Personalizado» no
                // tiene nada que decir, así que se vuelve de donde se vino.
                if (customFrom == null) setPeriod('month')
              }}
            />
          )}
        </div>

        {/*
          De qué cuenta va todo lo de abajo.
          Va en su propia fila y no con los periodos: son dos preguntas
          distintas —cuándo y de dónde— y en el mismo renglón la cabecera se
          partía en cuanto la ventana se estrechaba un poco.
        */}
        <div className="card-body">
          <div className="accounts-block">
            <div className="label">Cuentas</div>
            <div className="account-chips">
              {accounts.map((account) => {
                const activa = cuenta === account.id
                const tono =
                  account.balance < 0
                    ? 'negative'
                    : account.balance > 0
                      ? 'positive'
                      : 'neutral'
                return (
                  <button
                    key={account.id}
                    className={`account-chip${activa ? ' active' : ''}`}
                    onClick={() => setCuenta(account.id)}
                    title={activa ? `Estás viendo ${account.name}` : `Ver solo ${account.name}`}
                  >
                    <Avatar icon={account.icon} color={account.color} size="small" />
                    <span className="chip-text">
                      <span className="chip-name truncate">{account.name}</span>
                      <span className={`chip-balance amount ${tono}`}>
                        {formatMoney(account.balance, account.currency)}
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      </div>

      {!cargado ? (
        <Loading />
      ) : (
        <>
          <Teletipo datos={cifras} />

          <div className="card">
            <div className="card-header">
              {/* «Del periodo» y no «por categorías»: los traspasos entran aquí
                  y categoría no tienen ninguna. */}
              <h2>Reparto del periodo</h2>
              {/*
                Los mandos, todos juntos a la derecha.
                El % / € iba justo detrás del título y quedaba flotando a media
                tarjeta, ni centrado ni pegado a nada. Ahora el título tiene la
                izquierda para él y los mandos se leen de corrido: contra qué mes,
                en qué unidad, y de qué.
              */}
              <div className="spacer" />
              {/*
                Contra qué mes, en las pastillas de un mes.
                Cada periodo se comparaba solo con el de justo detrás, así que
                septiembre contra julio no había forma de verlo. Va al lado del
                % / €, porque manda en lo mismo que él: las flechas de la tabla y
                la cinta de arriba. En las demás pastillas no sale, y ahí contra
                qué se compara lo sigue diciendo el rótulo de la columna.
              */}
              {comparacion && esDeUnMes(period) && (
                <div className="row tight">
                  <span className="small muted">frente a</span>
                  <button
                    type="button"
                    className="btn small contorno"
                    aria-haspopup="menu"
                    aria-expanded={listaDeMeses != null}
                    onClick={(event) => {
                      const caja = event.currentTarget.getBoundingClientRect()
                      setListaDeMeses({ x: caja.left, y: caja.bottom + 6 })
                    }}
                  >
                    {nombreDeMes(comparacion.from, range.from)}
                    <Icon name="chevronDown" size={14} />
                  </button>
                </div>
              )}
              {/* En qué se lee la diferencia, aquí y en la cinta de arriba: las
                  dos comparan contra lo mismo, así que no pueden medirla cada una
                  a su manera. */}
              {comparacion && (
                <Segmented
                  value={balanceEn}
                  onChange={(value) => updateSettings({ balanceEn: value })}
                  options={[
                    { value: 'porcentaje', label: '%' },
                    { value: 'valor', label: currencySymbol(currency) }
                  ]}
                />
              )}
              <Segmented
                value={kind}
                onChange={setKind}
                options={[
                  { value: 'expense', label: 'Gastos', tone: 'expense' },
                  { value: 'income', label: 'Ingresos', tone: 'income' }
                ]}
              />
            </div>
            <div className="card-body">
              {/* Solo lo que ha tenido movimiento en el periodo: las categorías
                  que este mes no han visto un euro no salen, aunque lo tuvieran
                  en el mes de al lado. Ver `repartoComparado`. */}
              {filas.length === 0 ? (
                <EmptyState
                  icon="chart"
                  title="Sin datos en este periodo"
                  message="Cambia el periodo o registra algún movimiento."
                />
              ) : (
                <table className="table breakdown" ref={entradaReparto} data-entrada={estadoReparto}>
                  <thead>
                    <tr>
                      <th>Concepto</th>
                      {/* En ventana estrecha los dos rótulos largos ceden a su
                          abreviatura: «MOVIMIENTOS» sobre un «3» era lo que
                          echaba la tabla fuera de la tarjeta. */}
                      <th className="num" title="Movimientos">
                        <span className="rotulo-largo">Movimientos</span>
                        <span className="rotulo-corto">Nº</span>
                      </th>
                      <th className="num" title="Porcentaje">
                        <span className="rotulo-largo">Porcentaje</span>
                        <span className="rotulo-corto">%</span>
                      </th>
                      <th className="num">Total</th>
                      {/* Solo con dos meses cerrados o más: en «Este mes» y «Mes
                          pasado» repetiría el total. */}
                      {cerrados && (
                        <th
                          className="num media-al-mes"
                          title={`Lo de ${mesesDeLaMedia} entre ${cerrados.meses} meses. El mes en curso no entra hasta que acabe.`}
                        >
                          <span className="rotulo-largo">Media al mes</span>
                          <span className="rotulo-corto">Media</span>
                          <span className="meses-de-la-media">{mesesDeLaMedia}</span>
                        </th>
                      )}
                      {/* Solo si hay con qué comparar: «Todo» no tiene un antes
                          y una columna entera vacía no la quiere nadie. */}
                      {comparacion && (
                        <th className="balance" title={`Comparado con ${contra}`}>
                          Balance
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {filas.map(({ row, antes: gastoAntes, notasAntes }, indice) => {
                      const key = row.categoryId ?? 'none'
                      const openable = hasBreakdown(row)
                      const open = expanded.has(row.categoryId ?? -1)
                      // Dentro de una categoría, la nota mayor marca el ancho:
                      // medirlas contra el total del periodo las dejaría planas.
                      const biggestNote = Math.max(1, ...row.notes.map((note) => note.total))
                      return (
                        <Fragment key={key}>
                          <tr
                            className={`${openable ? 'expandable' : ''}${
                              menu?.categoria.id === row.categoryId ? ' marcada' : ''
                            }`.trim() || undefined}
                            // Todas se alcanzan con el teclado, se abran o no: la
                            // que no tiene desglose sigue teniendo su menú.
                            tabIndex={0}
                            data-fila
                            onContextMenu={(event) => {
                              // «Sin categoría» no es una categoría: es el cajón
                              // de los que no tienen ninguna, y no hay ficha que
                              // abrir.
                              const categoria = catalogo.find((item) => item.id === row.categoryId)
                              if (!categoria) return
                              event.preventDefault()
                              setMenu({ categoria, x: event.clientX, y: event.clientY })
                            }}
                            {...(openable
                              ? {
                                  role: 'button',
                                  'aria-expanded': open,
                                  onClick: () => toggle(row.categoryId!),
                                  onKeyDown: (event: KeyboardEvent<HTMLTableRowElement>) => {
                                    if (event.key !== 'Enter' && event.key !== ' ') return
                                    event.preventDefault()
                                    toggle(row.categoryId!)
                                  }
                                }
                              : {})}
                          >
                            <td>
                              <div className={`row tight${openable ? '' : ' breakdown-flat'}`}>
                                {openable && (
                                  <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
                                )}
                                <Avatar icon={row.icon} color={row.color} size="small" />
                                {row.name}
                              </div>
                              <div className="cat-bar">
                                <div
                                  style={
                                    {
                                      width: `${Math.max(0, row.total / widest) * 100}%`,
                                      background: row.color,
                                      // El turno en la cola: crecen una detrás de otra.
                                      '--i': indice
                                    } as CSSProperties
                                  }
                                />
                              </div>
                            </td>
                            <td className="num muted">{row.count}</td>
                            <td className="num muted">{row.percent.toFixed(1)}%</td>
                            <td className="num amount">{formatMoney(row.total, currency)}</td>
                            {cerrados && (
                              <td className="num amount media-al-mes">
                                {formatMoney(
                                  Math.round(enCerrados[indice].antes / cerrados.meses),
                                  currency
                                )}
                              </td>
                            )}
                            {comparacion && (
                              <td className="balance">
                                <Cambio
                                  ahora={row.total}
                                  antes={gastoAntes}
                                  kind={kind}
                                  unidad={balanceEn}
                                  formatea={euros}
                                  pista={`${formatMoney(row.total, currency)} ahora · ${formatMoney(gastoAntes, currency)} entre el ${formatDate(comparacion.from)} y el ${formatDate(comparacion.to)}`}
                                />
                              </td>
                            )}
                          </tr>

                          {open &&
                            row.notes.map((note, posicion) => (
                              <tr className="subrow" key={`${key}-${note.note}`}>
                                <td>
                                  <span className="note-name">{note.note}</span>
                                  <div className="cat-bar">
                                    <div
                                      style={{
                                        width: `${Math.max(0, note.total / biggestNote) * 100}%`,
                                        // Más apagado que el de la categoría: es
                                        // una rama suya, no otra categoría.
                                        background: `color-mix(in srgb, ${row.color} 70%, transparent)`
                                      }}
                                    />
                                  </div>
                                </td>
                                <td className="num muted">{note.count}</td>
                                <td className="num muted">{note.percent.toFixed(1)}%</td>
                                <td className="num amount">{formatMoney(note.total, currency)}</td>
                                {/* La media y la flecha, solo donde la
                                    categoría lo pide («Comparar cada nota»):
                                    en Facturas la luz contra la luz; en Compras
                                    cada nota es una cosa comprada una vez. */}
                                {cerrados && !row.compareNotes && <td />}
                                {cerrados && row.compareNotes && (
                                  <td className="num amount media-al-mes">
                                    {formatMoney(
                                      Math.round(enCerrados[indice].notasAntes[posicion] / cerrados.meses),
                                      currency
                                    )}
                                  </td>
                                )}
                                {comparacion && !row.compareNotes && <td />}
                                {comparacion && row.compareNotes && (
                                  <td className="balance">
                                    <Cambio
                                      ahora={note.total}
                                      antes={notasAntes[posicion]}
                                      kind={kind}
                                      unidad={balanceEn}
                                      formatea={euros}
                                      pista={`${formatMoney(note.total, currency)} ahora · ${formatMoney(notasAntes[posicion], currency)} entre el ${formatDate(comparacion.from)} y el ${formatDate(comparacion.to)}`}
                                    />
                                  </td>
                                )}
                              </tr>
                            ))}
                        </Fragment>
                      )
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          <div className="grid cols-2 graficas">
            <div className="card">
              <div className="card-header">
                <h2>Ingresos y gastos por mes</h2>
              </div>
              <div className="card-body">
                <MonthlyBars points={monthly} currency={currency} />
              </div>
            </div>

            <div className="card">
              <div className="card-header">
                <h2>Balance mensual</h2>
                <span className="small muted">Lo que sube o baja la cuenta cada mes.</span>
              </div>
              <div className="card-body">
                <NetLine points={monthly} currency={currency} />
              </div>
            </div>
          </div>


        </>
      )}

      {/* Una sola opción, la misma que en Movimientos: el informe es donde se
          ve que algo está mal clasificado —una fila que no debería pesar tanto,
          o que no debería existir— y hasta ahora había que irse a la lista,
          buscar sus movimientos y cambiarlos de uno en uno. */}
      {listaDeMeses && comparacion && (
        <MenuContextual
          x={listaDeMeses.x}
          y={listaDeMeses.y}
          opciones={mesesAnteriores(range.from, span?.from ?? null).map((mes, indice) => {
            const nombre = nombreDeMes(mes, range.from)
            return {
              etiqueta: nombre.charAt(0).toUpperCase() + nombre.slice(1),
              marcada: mes === comparacion.from,
              // El primero es el de siempre: se dice, y elegirlo es volver a él.
              pista: indice === 0 ? CONTRA[period] : undefined,
              onElegir: () => setContraMes(indice === 0 ? null : mes)
            }
          })}
          onCerrar={() => setListaDeMeses(null)}
        />
      )}

      {menu && (
        <MenuContextual
          x={menu.x}
          y={menu.y}
          opciones={
            [
              {
                etiqueta: 'Cambiar categoría',
                icono: 'tag',
                onElegir: () => abrirMudanza(menu.categoria)
              },
              // Solo en las de gasto: en un ingreso no hay presupuesto que poner.
              ...(menu.categoria.kind === 'expense'
                ? [
                    {
                      etiqueta: menu.categoria.spendLimit ? 'Cambiar el presupuesto' : 'Poner un presupuesto',
                      icono: 'chart',
                      onElegir: () => setPoniendoPresupuesto(menu.categoria)
                    }
                  ]
                : [])
            ] satisfies OpcionMenu[]
          }
          onCerrar={() => setMenu(null)}
        />
      )}

      {poniendoPresupuesto && (
        <PresupuestoRapido category={poniendoPresupuesto} onClose={() => setPoniendoPresupuesto(null)} />
      )}

      {moviendo && (
        <CategoriaRapida
          kind={moviendo.categoria.kind}
          puesta={moviendo.categoria.id}
          contexto={`${moviendo.ids.length} ${
            moviendo.ids.length === 1 ? 'movimiento' : 'movimientos'
          } de ${moviendo.categoria.name}, del ${formatDate(range.from)} al ${formatDate(range.to)}.`}
          onClose={() => setMoviendo(null)}
          onElegir={mover}
        />
      )}
    </>
  )
}
