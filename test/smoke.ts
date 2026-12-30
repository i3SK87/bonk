/**
 * Prueba de humo de la capa de datos. Se ejecuta con Node 24 (que ya trae
 * node:sqlite) sobre una carpeta temporal, así que no toca los datos reales.
 *
 *   npm run test
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase, closeDatabase, getDb, cambiadaDesdeFuera } from '../src/main/db'
import { DatabaseSync } from 'node:sqlite'
import * as accounts from '../src/main/repos/accounts'
import * as categories from '../src/main/repos/categories'
import * as transactions from '../src/main/repos/transactions'
import * as goals from '../src/main/repos/goals'
import * as scheduled from '../src/main/repos/scheduled'
import * as reports from '../src/main/repos/reports'
import * as settings from '../src/main/repos/settings'
import * as tags from '../src/main/repos/tags'
import * as csv from '../src/main/repos/csv'
import { construirInformeHtml, escaparHtml } from '../src/main/repos/informe'
import type { CategoryTotal, DebtProgress } from '../src/shared/types'
import { LENDERS, findLender } from '../src/shared/lenders'
import { parseAmount, formatMoney, formatMoneyBreve, cabeEntero, convert, toMinor } from '../src/shared/money'
import { keepNumericChars } from '../src/shared/numbers'
import { evaluate } from '../src/shared/calc'
import { addMonths, addDays, nextOccurrence, previousOccurrence, anclaDeCadencia, startOfMonth, endOfMonth, today, msHastaElCambioDeDia, ultimaCuota } from '../src/shared/dates'
import {
  rangoDe,
  comparacionDe,
  comparacionDelMes,
  esDeUnMes,
  mesesAnteriores,
  nombreDeMes,
  mesesCerrados,
  NOMBRES_DE_RANGO,
  type RangoId
} from '../src/shared/rangos'
import { repartoComparado } from '../src/shared/reparto'
import { hexAHsl, hslAHex } from '../src/shared/color'
import { porcentajeDePresupuesto, escalonDeAviso, repasoDePresupuesto, marcaDeAviso, AVISO_CERCA } from '../src/shared/presupuestos'
import { esHalloween, esDiaDeNiebla } from '../src/shared/halloween'
import { semanasDelMes, esDelMes, cabecerasDeSemana, esFinDeSemana } from '../src/shared/calendario'
import { ordenTrasSoltar } from '../src/shared/recolocar'
import { preverCuotas, esperaPrevista, textoEspera } from '../src/shared/deudas'
import { idDeEvento, eventoDeOcurrencia, eventosDeseados, cambiosPendientes, eventoDePrueba } from '../src/shared/calendarioGoogle'
import type { ScheduledOccurrence } from '../src/shared/types'

let passed = 0
let failed = 0

function check(name: string, condition: boolean, detail = ''): void {
  if (condition) {
    passed++
    console.log(`  ok   ${name}`)
  } else {
    failed++
    console.log(`  FALLO ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

function equal(name: string, actual: unknown, expected: unknown): void {
  check(name, Object.is(actual, expected), `esperado ${String(expected)}, obtenido ${String(actual)}`)
}

function section(title: string): void {
  console.log(`\n${title}`)
}

const dir = mkdtempSync(join(tmpdir(), 'bonk-test-'))

try {
  openDatabase(dir)

  section('Semilla inicial')
  const seededCategories = categories.listCategories()
  const seededAccounts = accounts.listAccounts()
  check('crea categorías por defecto', seededCategories.length >= 25, `hay ${seededCategories.length}`)
  // Alfabéticas dentro de cada tipo, con la ñ y los acentos donde toca.
  const gastos = seededCategories.filter((category) => category.kind === 'expense').map((c) => c.name)
  const alfabeticas = [...gastos].sort(new Intl.Collator('es', { sensitivity: 'base' }).compare)
  check('las categorías salen alfabéticas', gastos.join('|') === alfabeticas.join('|'), gastos.join(', '))
  check(
    'los ingresos van delante de los gastos',
    seededCategories.findIndex((c) => c.kind === 'expense') >
      seededCategories.findLastIndex((c) => c.kind === 'income')
  )
  check('crea cuentas por defecto', seededAccounts.length === 2, `hay ${seededAccounts.length}`)
  equal('la divisa base es el euro', settings.getSettings().baseCurrency, 'EUR')
  equal('arranca con la paleta base', settings.getSettings().palette, 'grafito')
  settings.updateSettings({ palette: 'sepia' })
  equal('la paleta elegida se guarda', settings.getSettings().palette, 'sepia')
  settings.updateSettings({ palette: 'grafito' })

  // — El widget del escritorio —
  /*
   * Sus ajustes son lo único suyo que se puede probar sin abrir una ventana, y
   * es donde puede colarse el fallo: la tabla de ajustes es de texto plano, así
   * que la lista de cuentas y los números viajan escritos y hay que leerlos de
   * vuelta bien.
   */
  const conWidget = settings.getSettings()
  check('el widget sale apagado de fábrica', conWidget.widgetVisible === false)
  equal('abajo a la derecha', conWidget.widgetAnchor, 'bottomRight')
  equal('casi opaco', conWidget.widgetOpacity, 0.92)
  check('y por detrás de las ventanas', conWidget.widgetOnTop === false)
  equal('sin cuentas elegidas, que es «todas»', conWidget.widgetAccountIds.length, 0)

  // Ids inventados: aquí se prueba que la lista viaja bien, no que las cuentas
  // existan, y las de verdad todavía no se han creado a estas alturas.
  settings.updateSettings({ widgetAccountIds: [7, 12] })
  equal('la lista de cuentas va y vuelve', settings.getSettings().widgetAccountIds.join(','), '7,12')
  settings.updateSettings({ widgetAccountIds: [] })
  equal('y vaciarla la deja vacía', settings.getSettings().widgetAccountIds.length, 0)

  // La categoría de la última compra de un plan: se recuerda para dejarla puesta
  // la próxima vez, y sin ella no se adivina ningún nombre de categoría.
  equal('sin compras previas no hay categoría que recordar', settings.getSettings().ultimaCategoriaDeCompra, null)
  settings.updateSettings({ ultimaCategoriaDeCompra: 3 })
  equal('la categoría de la compra se recuerda', settings.getSettings().ultimaCategoriaDeCompra, 3)
  settings.updateSettings({ ultimaCategoriaDeCompra: null })
  equal('y se puede dejar en ninguna', settings.getSettings().ultimaCategoriaDeCompra, null)
  // Un valor a mano o corrupto no puede tumbar la lectura de los ajustes.
  settings.setSetting('widgetAccountIds', 'a,,7,-3,x')
  equal('de una lista rota se salva lo que vale', settings.getSettings().widgetAccountIds.join(','), '7')
  settings.setSetting('widgetAccountIds', '')
  equal('y vacía es vacía', settings.getSettings().widgetAccountIds.length, 0)

  settings.updateSettings({ widgetOpacity: 0.4, widgetAnchor: 'topLeft', widgetOnTop: true })
  const movido = settings.getSettings()
  equal('la transparencia se guarda como número', movido.widgetOpacity, 0.4)
  equal('el ancla también', movido.widgetAnchor, 'topLeft')
  check('y la capa', movido.widgetOnTop)
  settings.setSetting('widgetOpacity', 'nada')
  equal('un número ilegible vuelve al de fábrica', settings.getSettings().widgetOpacity, 0.92)
  // Lo guardado como «libre» es de cuando el widget se arrastraba: vuelve a su
  // esquina en vez de dejar la ventana en unas coordenadas que ya nadie escribe.
  settings.setSetting('widgetAnchor', 'libre')
  equal('un ancla libre de antes vuelve a su esquina', settings.getSettings().widgetAnchor, 'bottomRight')
  settings.updateSettings({ widgetAnchor: 'bottomRight', widgetOnTop: false })

  check('no arranca con Windows sin pedirlo', settings.getSettings().startWithWindows === false)
  check('el aspa cierra, salvo que se pida lo contrario', settings.getSettings().closeToTray === false)
  settings.updateSettings({ startWithWindows: true, closeToTray: true })
  check('el arranque con Windows se guarda', settings.getSettings().startWithWindows === true)
  check('quedarse en la bandeja se guarda', settings.getSettings().closeToTray === true)
  settings.updateSettings({ startWithWindows: false, closeToTray: false })

  section('Importes y divisas')
  equal('interpreta "1.234,56" al estilo español', parseAmount('1.234,56', 'EUR'), 123456)
  equal('interpreta "1234.56" al estilo inglés', parseAmount('1234.56', 'EUR'), 123456)
  equal('interpreta "12,5"', parseAmount('12,5', 'EUR'), 1250)
  equal('interpreta "1,234" como millar', parseAmount('1,234', 'EUR'), 123400)
  equal('descarta texto sin números', parseAmount('hola', 'EUR'), null)
  equal('interpreta "1.234" como millar', parseAmount('1.234', 'EUR'), 123400)
  equal('y "1.234.567,89" con todos los millares', parseAmount('1.234.567,89', 'EUR'), 123456789)
  // La coma y el punto valen por igual: nadie tiene que acordarse de cuál
  // acepta el campo, ni cambiar de tecla según venga del teclado numérico.
  for (const [coma, punto] of [
    ['12,50', '12.50'],
    ['0,5', '0.5'],
    ['1,234', '1.234'],
    ['1.234,56', '1,234.56'],
    ['1500', '1500']
  ]) {
    equal(
      `"${coma}" y "${punto}" se leen igual`,
      parseAmount(coma, 'EUR'),
      parseAmount(punto, 'EUR')
    )
  }
  // Y en una divisa de tres decimales esas tres cifras sí son decimales.
  equal('"1,234" en dinares son 1,234', parseAmount('1,234', 'KWD'), 1234)

  // En el campo de importe la regla es otra: un solo separador y siempre
  // decimal. Los millares son cosa de lo que llega de fuera —el CSV de un
  // banco—, no de lo que se escribe a mano.
  const escrito = (text: string): string => keepNumericChars(text, { decimals: true })
  const tecleado = (text: string): number | null =>
    parseAmount(escrito(text), 'EUR', { grouping: false })
  equal('el campo solo admite un separador', escrito('1.233,34'), '1.23334')
  equal('venga en el orden que venga', escrito('1,233.34'), '1,23334')
  equal('y ese separador es el decimal', tecleado('1,23334'), 123)
  equal('con punto, lo mismo', tecleado('1.23334'), 123)
  equal('tecleando "12,50" entran 12,50 €', tecleado('12,50'), 1250)
  equal('tecleando "12.50" entran 12,50 €', tecleado('12.50'), 1250)
  equal('un separador suelto no rompe nada', tecleado('12,'), 1200)
  // El mismo texto, dos lecturas, y las dos son la que toca donde se usa.
  equal('escribiendo "1.234" es un euro con veintitrés', tecleado('1.234'), 123)
  equal('importándolo, mil doscientos treinta y cuatro', parseAmount('1.234', 'EUR'), 123400)
  equal('el yen no tiene decimales', toMinor(1500, 'JPY'), 1500)
  // Intl separa el símbolo con espacio duro; se normaliza para poder comparar.
  const plain = (value: string): string => value.replace(/ /g, ' ')
  equal('formatea en euros', plain(formatMoney(1234567, 'EUR')), '12.345,67 €')
  // El español no agrupa los millares de cuatro cifras: 1234,56 y no 1.234,56.
  equal('no agrupa las cifras de cuatro dígitos', plain(formatMoney(123456, 'EUR')), '1234,56 €')
  equal('formatea negativos con el signo menos tipográfico', plain(formatMoney(-500, 'EUR')), '−5,00 €')
  equal('convierte con tipo de cambio', convert(10000, 'EUR', 'USD', { EUR: 1, USD: 1.1 }), 11000)

  // La cifra de la barra lateral, que tiene 208 px y ni uno más.
  equal('la cifra que cabe va entera', plain(formatMoneyBreve(1234567, 'EUR')), '12.345,67 €')
  equal('la que no cabe se abrevia en miles', plain(formatMoneyBreve(12345678, 'EUR')), '123,46k €')
  equal('y en millones cuando llega', plain(formatMoneyBreve(123456789, 'EUR')), '1,23M €')
  equal('el signo va delante de todo', plain(formatMoneyBreve(-123456789, 'EUR')), '−1,23M €')
  // Redondear no puede dejar un «1000,00k», que es un millón mal escrito.
  equal('el redondeo sube de escalón', plain(formatMoneyBreve(99999999, 'EUR')), '1,00M €')
  // Y si ni abreviada cabe, lo que se sueltan son los decimales.
  equal('sin decimales antes que salirse', plain(formatMoneyBreve(12345678901234, 'EUR')), '123.457M €')
  check('doce mil euros caben', cabeEntero(1234567, 'EUR'))
  check('ciento veintitrés mil no', !cabeEntero(12345678, 'EUR'))

  section('Campos que solo admiten números')
  equal('descarta las letras sueltas', keepNumericChars('12a3b'), '123')
  equal('descarta un texto entero', keepNumericChars('hola'), '')
  equal('descarta la notación científica', keepNumericChars('1e5'), '15')
  equal('conserva un separador decimal', keepNumericChars('12,50'), '12,50')
  equal('deja solo el primer separador', keepNumericChars('1,2,3'), '1,23')
  equal('mezcla de coma y punto: manda el primero', keepNumericChars('1.2,3'), '1.23')
  equal('en modo entero no admite decimales', keepNumericChars('12,5', { decimals: false }), '125')
  equal('sin signo permitido lo quita', keepNumericChars('-12'), '12')
  equal('con signo permitido lo conserva delante', keepNumericChars('-12', { negative: true }), '-12')
  equal('el signo en medio no cuenta', keepNumericChars('1-2', { negative: true }), '12')
  equal('descarta símbolos de moneda', keepNumericChars('12€'), '12')

  section('Calculadora')
  equal('reparte un recibo', evaluate('33,99/4'), 8.4975)
  equal('acepta el punto como decimal, que es lo que sale del teclado numérico', evaluate('33.99/4'), 8.4975)
  equal('con coma, el punto son millares', evaluate('1.234,50/2'), 617.25)
  equal('respeta la precedencia', evaluate('2+3*4'), 14)
  equal('los paréntesis mandan', evaluate('(2+3)*4'), 20)
  equal('los signos del teclado propio valen igual', evaluate('10−4×2÷4'), 8)
  equal('el porcentaje es entre cien', evaluate('33,99*25%'), 8.4975)
  equal('el menos delante niega', evaluate('-5+8'), 3)
  equal('la expresión a medias no da resultado', evaluate('12/'), null)
  equal('el paréntesis sin cerrar tampoco', evaluate('(2+3'), null)
  equal('dividir entre cero no da infinito', evaluate('5/0'), null)
  equal('las letras no cuelan', evaluate('5*a'), null)
  equal('la expresión vacía no da resultado', evaluate(''), null)

  section('Fechas')
  equal('suma meses recortando al último día', addMonths('2026-01-31', 1), '2026-02-28')
  equal('el mes siguiente de una programada mensual', nextOccurrence('2026-08-18', 'monthly', 1), '2026-09-18')
  equal('y el anterior', previousOccurrence('2026-09-18', 'monthly', 1), '2026-08-18')
  equal('la semanal cada dos, hacia atrás', previousOccurrence('2026-09-18', 'weekly', 2), '2026-09-04')
  equal('la anual, hacia atrás', previousOccurrence('2026-09-18', 'yearly', 1), '2025-09-18')
  // El recorte de los meses cortos no es reversible, y no puede serlo: es el
  // mismo que ya hace la programada al avanzar.
  equal('marzo hacia atrás cae en el último de febrero', previousOccurrence('2026-03-31', 'monthly', 1), '2026-02-28')

  /*
   * Y el día del mes no se pierde por el camino.
   *
   * Una del 31 cae en el 30 de noviembre porque no hay 31, pero en diciembre
   * vuelve al 31. Avanzando desde el día ya recortado se quedaba en el 30 para
   * siempre: la nómina de fin de mes se mudaba sola al 30 al pasar por el
   * primer mes corto.
   */
  equal('el 31 en un mes de 30 cae en el 30', nextOccurrence('2026-10-31', 'monthly', 1, 31), '2026-11-30')
  equal('y al mes siguiente vuelve al 31', nextOccurrence('2026-11-30', 'monthly', 1, 31), '2026-12-31')
  equal('sin ancla se quedaba en el 30', nextOccurrence('2026-11-30', 'monthly', 1), '2026-12-30')
  equal('hacia atrás, lo mismo', previousOccurrence('2026-12-31', 'monthly', 1, 31), '2026-11-30')
  equal('y el 29 de febrero, en año corriente, es el 28', nextOccurrence('2028-02-29', 'yearly', 1, 29), '2029-02-28')

  // De dónde sale el ancla, que no se guarda en ninguna columna.
  equal('la da la última que cayó', anclaDeCadencia('2026-09-30', '2026-08-31'), 31)
  equal('una del 30 se queda en el 30', anclaDeCadencia('2026-09-30', '2026-08-30'), 30)
  equal('sin nada anterior manda su próxima', anclaDeCadencia('2026-09-30', null), 30)
  equal('y a mitad de mes no se mira atrás', anclaDeCadencia('2026-09-05', '2026-08-31'), 5)

  /*
   * Cuánto falta para que cambie el día, que es cuando el repaso de fondo
   * tiene que despertarse: una cuota que vence hoy entra al dar las doce, no
   * media hora después ni al reiniciar la aplicación.
   */
  equal('a un segundo de las doce falta un segundo', msHastaElCambioDeDia(new Date(2026, 7, 28, 23, 59, 59)), 1000)
  equal('recién dado el día falta el día entero', msHastaElCambioDeDia(new Date(2026, 7, 29, 0, 0, 0)), 24 * 60 * 60 * 1000)
  equal('a mediodía, media jornada', msHastaElCambioDeDia(new Date(2026, 7, 29, 12, 0, 0)), 12 * 60 * 60 * 1000)
  // Nunca cero: un cero dejaría el temporizador disparándose en bucle.
  check('siempre queda algo por delante', msHastaElCambioDeDia(new Date()) > 0)

  /*
   * La rejilla del calendario de programadas.
   *
   * Es la cuenta que se equivoca por un día sin que se note hasta que llega un
   * mes que empieza en domingo, así que se comprueban los tres casos que la
   * rompen: el mes que arranca justo en el primer día de la semana, el que
   * arranca en el último, y febrero de un año no bisiesto.
   */
  {
    /*
     * Recolocar dentro del día: el lado de la fila manda.
     * El 1 lleva colgando su devolución, el 11.
     */
    const dia = [[1, 11], [2], [3]]
    const soltar = (suyo: number[], sobre: number | null, despues: boolean): string | null =>
      ordenTrasSoltar(dia, suyo, sobre, despues)?.join(' ') ?? null
    equal('el primero, a la mitad de abajo del segundo', soltar([1, 11], 2, true), '2 1 11 3')
    equal('el primero, a la de arriba del segundo, no cambia nada', soltar([1, 11], 2, false), null)
    equal('el último, encima del primero', soltar([3], 1, false), '3 1 11 2')
    equal('el último, debajo del primero, salta la devolución', soltar([3], 11, true), '1 11 3 2')
    equal('el último, debajo del todo, no cambia nada', soltar([3], 3, true), null)
    equal('sobre lo que le cuelga, no cambia nada', soltar([1, 11], 11, true), null)
    equal('el segundo, en la cabecera, se pone el primero', soltar([2], null, false), '2 1 11 3')
    equal('de otro día, debajo del último', soltar([9], 3, true), '1 11 2 3 9')
    equal('de otro día, en la cabecera', soltar([9], null, false), '9 1 11 2 3')
  }

  const sep2026 = semanasDelMes('2026-09-01')
  equal('septiembre de 2026 ocupa cinco semanas', sep2026.length, 5)
  equal('y arranca el lunes anterior al día 1', sep2026[0][0], '2026-08-31')
  equal('y acaba el domingo posterior al 30', sep2026[4][6], '2026-10-04')
  check('todas las semanas traen siete días', sep2026.every((s) => s.length === 7))

  // 1 de febrero de 2026 cae en domingo: con la semana en lunes hay que
  // retroceder seis días, y con la semana en domingo ninguno.
  equal('febrero de 2026 empezando en lunes', semanasDelMes('2026-02-01', 'monday')[0][0], '2026-01-26')
  equal('febrero de 2026 empezando en domingo', semanasDelMes('2026-02-01', 'sunday')[0][0], '2026-02-01')
  equal('y en domingo le bastan cuatro semanas', semanasDelMes('2026-02-01', 'sunday').length, 4)

  // Un mes de 31 días que empieza el último día de la semana necesita seis.
  equal('mayo de 2027 ocupa seis semanas', semanasDelMes('2027-05-01', 'monday').length, 6)

  check('el relleno del principio no es del mes', !esDelMes('2026-08-31', '2026-09-01'))
  check('el día 1 sí lo es', esDelMes('2026-09-01', '2026-09-01'))
  equal('la semana en lunes empieza por lunes', cabecerasDeSemana('monday')[0], 'lun')
  equal('la semana en domingo empieza por domingo', cabecerasDeSemana('sunday')[0], 'dom')
  check('el sábado es fin de semana', esFinDeSemana('2026-09-05'))
  check('el viernes todavía no', !esFinDeSemana('2026-09-04'))
  /*
   * Los periodos de las pastillas, que estaban escritos dos veces.
   *
   * Movimientos e Informes tenían cada uno su propia versión y no decían lo
   * mismo: «Este año» llegaba a fin de mes en una pantalla y a fin de año en la
   * otra, y de ahí salió que la media diaria del mismo periodo diera 45,84 €
   * contra 59,21 €. Ahora sale de `rangoDe`, y estas comprobaciones son las que
   * impiden que vuelvan a separarse.
   *
   * Se les pasa el día a mano: probar periodos contra el reloj daría resultados
   * distintos según el mes en que se ejecuten.
   */
  section('Periodos de las pastillas')
  const enAgosto = '2026-08-24'
  equal('este mes empieza el 1', rangoDe('month', enAgosto)!.from, '2026-08-01')
  equal('y acaba el último día del mes', rangoDe('month', enAgosto)!.to, '2026-08-31')
  equal('el mes pasado va entero', rangoDe('prev', enAgosto)!.from, '2026-07-01')
  equal('de punta a punta', rangoDe('prev', enAgosto)!.to, '2026-07-31')
  equal('tres meses son este y los dos de antes', rangoDe('quarter', enAgosto)!.from, '2026-06-01')
  equal('hasta el fin del actual', rangoDe('quarter', enAgosto)!.to, '2026-08-31')

  // La que se separaba: hasta el fin del mes en curso, nunca del año.
  equal('este año empieza en enero', rangoDe('year', enAgosto)!.from, '2026-01-01')
  equal(
    'y acaba al final del mes en curso, no del año',
    rangoDe('year', enAgosto)!.to,
    '2026-08-31'
  )

  equal('el año pasado va entero', rangoDe('prevYear', enAgosto)!.from, '2025-01-01')
  equal('hasta diciembre', rangoDe('prevYear', enAgosto)!.to, '2025-12-31')

  // «Todo» y «Personalizado» no tienen fechas propias a propósito: cada pantalla
  // decide qué hacer con ellos, y devolver `null` obliga a decidirlo.
  equal('«Todo» no trae fechas', rangoDe('all', enAgosto), null)
  equal('«Personalizado» tampoco', rangoDe('custom', enAgosto), null)

  // En diciembre, «este año» sí llega a fin de año: es el mismo día del mes.
  equal('en diciembre, este año llega a fin de año', rangoDe('year', '2026-12-05')!.to, '2026-12-31')
  // Y en enero, el mes pasado es diciembre del año anterior.
  equal('en enero, el mes pasado es del año anterior', rangoDe('prev', '2026-01-10')!.from, '2025-12-01')
  equal('tres meses en enero cruzan el año', rangoDe('quarter', '2026-01-10')!.from, '2025-11-01')

  /*
   * La media al mes de Informes: solo los meses enteros y ya acabados. El día se
   * pasa a mano, como arriba.
   */
  section('Meses cerrados de un periodo')
  // `equal` compara con `Object.is`, así que el objeto va escrito.
  const cerrados = (rango: { from: string; to: string }, hoy: string): string =>
    JSON.stringify(mesesCerrados(rango, hoy))
  const enOctubre = '2026-10-19'
  equal(
    'este año en octubre son de enero a septiembre',
    cerrados(rangoDe('year', enOctubre)!, enOctubre),
    JSON.stringify({ from: '2026-01-01', to: '2026-09-30', meses: 9 })
  )
  equal(
    'tres meses en octubre dejan fuera el mes en curso',
    cerrados(rangoDe('quarter', enOctubre)!, enOctubre),
    JSON.stringify({ from: '2026-08-01', to: '2026-09-30', meses: 2 })
  )
  equal('el mes pasado solo es uno: no hay media', cerrados(rangoDe('prev', enOctubre)!, enOctubre), 'null')
  equal('este mes no tiene ninguno cerrado', cerrados(rangoDe('month', enOctubre)!, enOctubre), 'null')
  equal('este año en febrero tampoco: solo enero', cerrados(rangoDe('year', '2026-02-10')!, '2026-02-10'), 'null')
  equal(
    '«Todo» empieza en el primer mes entero, no en el del primer movimiento',
    cerrados({ from: '2025-08-14', to: '2026-10-18' }, enOctubre),
    JSON.stringify({ from: '2025-09-01', to: '2026-09-30', meses: 13 })
  )
  equal(
    'un tramo que acaba a medio mes deja ese mes fuera',
    cerrados({ from: '2026-03-01', to: '2026-06-15' }, enOctubre),
    JSON.stringify({ from: '2026-03-01', to: '2026-05-31', meses: 3 })
  )
  equal(
    'un tramo que empieza el 31 no se salta el mes siguiente',
    cerrados({ from: '2026-01-31', to: '2026-04-30' }, enOctubre),
    JSON.stringify({ from: '2026-02-01', to: '2026-04-30', meses: 3 })
  )

  const PERIODOS: RangoId[] = ['month', 'prev', 'quarter', 'year', 'prevYear', 'all', 'custom']
  check('todos los periodos tienen nombre', PERIODOS.every((id) => NOMBRES_DE_RANGO[id].length > 0))

  /*
   * Con qué se compara cada periodo.
   *
   * Lo que se prueba de verdad aquí es el recorte: un mes en curso no se compara
   * contra el mes pasado entero. A 24 de agosto, comparar veinticuatro días
   * contra treinta y uno diría que gastas menos, y lo diría todos los meses
   * hasta el día 28.
   */
  /*
   * Con qué se compara cada periodo: con el anterior, entero.
   *
   * Valor contra valor y no fecha contra fecha. Hubo una versión que recortaba
   * el mes anterior al día de hoy, para que un mes a medias no pareciera siempre
   * más barato; cuadraba en aritmética y no cuadraba al leerla, porque el mismo
   * importe en dos meses salía con una flecha del setenta y cinco por ciento.
   */
  section('Con qué se compara un periodo')
  const compMes = comparacionDe('month', rangoDe('month', enAgosto)!)!
  equal('el mes en curso se compara con el mes pasado', compMes.from, '2026-07-01')
  equal('entero, aunque agosto vaya por el día 24', compMes.to, '2026-07-31')

  // El día del mes en que se mire da igual: la base es siempre el mes entero.
  const aPrimeros = comparacionDe('month', rangoDe('month', '2026-08-02')!)!
  equal('a primeros de mes, la misma base', aPrimeros.from, '2026-07-01')
  equal('y el mismo final', aPrimeros.to, '2026-07-31')

  const compAnterior = comparacionDe('prev', rangoDe('prev', enAgosto)!)!
  equal('el mes pasado se compara con el de antes', compAnterior.from, '2026-06-01')
  equal('también entero, aunque junio tenga un día menos', compAnterior.to, '2026-06-30')

  const compTrim = comparacionDe('quarter', rangoDe('quarter', enAgosto)!)!
  equal('tres meses se comparan con los tres de antes', compTrim.from, '2026-03-01')
  equal('hasta el final del tercero', compTrim.to, '2026-05-31')

  /*
   * «Este año» es el caso que no sale de restar días.
   *
   * De enero a agosto son ocho meses; restando ocho meses saldría de mayo a
   * diciembre del año pasado, que no significa nada. Lo que se quiere son esos
   * mismos meses del año anterior.
   */
  const compAnio = comparacionDe('year', rangoDe('year', enAgosto)!)!
  equal('este año se compara con el año pasado', compAnio.from, '2025-01-01')
  equal('por los mismos meses', compAnio.to, '2025-08-31')

  // A mano: la misma cantidad de días, pegada justo por detrás.
  const compMano = comparacionDe('custom', { from: '2026-08-10', to: '2026-08-19' })!
  equal('un rango a mano se compara con los días de justo antes', compMano.from, '2026-07-31')
  equal('y acaba la víspera del suyo', compMano.to, '2026-08-09')

  equal('«Todo» no tiene con qué compararse', comparacionDe('all', { from: '2026-01-01', to: enAgosto }), null)

  /*
   * Contra qué mes, en las pastillas de un mes.
   *
   * La lista va del de justo antes, que es el de siempre, hasta el del primer
   * movimiento. Y el de justo antes sale aunque no haya nada: el menú no puede
   * quedarse sin la comparación de siempre.
   */
  section('Comparar con otro mes')
  check('solo eligen mes las pastillas de un mes', esDeUnMes('month') && esDeUnMes('prev'))
  check(
    'las demás siguen con la de siempre',
    !esDeUnMes('quarter') && !esDeUnMes('year') && !esDeUnMes('custom') && !esDeUnMes('all')
  )
  const deSeptiembre = mesesAnteriores('2026-09-01', '2026-04-07')
  equal('de septiembre hacia atrás, hasta abril', deSeptiembre.join(' '), '2026-08-01 2026-07-01 2026-06-01 2026-05-01 2026-04-01')
  equal('el primero es el de siempre', deSeptiembre[0], comparacionDe('month', rangoDe('month', '2026-09-12')!)!.from)
  equal('sin movimientos antes, queda el de justo antes', mesesAnteriores('2026-09-01', '2026-09-03').join(' '), '2026-08-01')
  equal('sin movimientos en absoluto, también', mesesAnteriores('2026-09-01', null).join(' '), '2026-08-01')
  equal('cruza de año sin tropezar', mesesAnteriores('2027-02-01', '2026-11-20').join(' '), '2027-01-01 2026-12-01 2026-11-01')
  const julioEntero = comparacionDelMes('2026-07-01')
  equal('un mes elegido va entero desde el 1', julioEntero.from, '2026-07-01')
  equal('hasta el último día', julioEntero.to, '2026-07-31')
  equal('del mismo año, solo el mes', nombreDeMes('2026-07-01', '2026-09-01'), 'julio')
  equal('de otro año, con el año', nombreDeMes('2025-12-01', '2026-01-01'), 'diciembre de 2025')

  section('Reparto con lo de antes al lado')
  const fila = (categoryId: number | null, name: string, total: number): CategoryTotal => ({
    categoryId,
    name,
    icon: 'tag',
    color: '#888888',
    total,
    count: 1,
    percent: 0,
    notes: [{ note: 'algo', total, count: 1, percent: 100 }]
  })
  const comparado = repartoComparado(
    [fila(1, 'Alquiler', 37600), fila(2, 'Compras', 23246)],
    [fila(2, 'Compras', 68729), fila(3, 'Ropa', 6099), fila(4, 'Bienestar', 1339), fila(1, 'Alquiler', 37600), fila(5, 'Vacía', 0)]
  )
  equal(
    'solo las de este periodo, en su orden',
    comparado.map((f) => f.row.name).join(', '),
    'Alquiler, Compras'
  )
  equal('cada una con lo que llevaba antes', comparado[1].antes, 68729)
  // Las que solo tuvieron algo en el otro periodo no entran: serían filas con
  // cero movimientos, cero por ciento y cero euros de este mes.
  check(
    'las que solo tuvo el otro periodo se quedan fuera',
    !comparado.some((f) => ['Ropa', 'Bienestar', 'Vacía'].includes(f.row.name))
  )
  equal('y cada nota con lo suyo', comparado[1].notasAntes.join(), '68729')
  const conNotas = (id: number, notas: [string, number][]): CategoryTotal => ({
    ...fila(id, 'Suministros', notas.reduce((sum, [, total]) => sum + total, 0)),
    notes: notas.map(([note, total]) => ({ note, total, count: 1, percent: 0 }))
  })
  const suministros = repartoComparado(
    [conNotas(6, [['Luz', 6200], ['Agua', 2100], ['Gas', 1500]])],
    [conNotas(6, [['agua', 1900], ['luz ', 5400]])]
  )[0]
  // Cada nota contra ella misma, se escriba como se escriba, y a cero la que antes no estaba.
  equal('la luz contra la luz, el agua contra el agua', suministros.notasAntes.join(), '5400,1900,0')
  equal('sin la categoría antes, sus notas a cero', repartoComparado([conNotas(7, [['Luz', 100]])], [])[0].notasAntes.join(), '0')
  equal('sin comparación sale lo mismo', repartoComparado([fila(1, 'Alquiler', 37600)], []).length, 1)
  equal('y sin nada que mirar, nada', repartoComparado([], [fila(3, 'Ropa', 6099)]).length, 0)

  section('Cuentas y saldos')
  const cash = accounts.saveAccount({
    name: 'Cartera',
    type: 'cash',
    currency: 'EUR',
    initialBalance: 10000,
    icon: 'wallet',
    color: '#34C759',
    excludeFromTotal: false
  })
  const bank = accounts.saveAccount({
    name: 'Banco',
    type: 'bank',
    currency: 'EUR',
    initialBalance: 100000,
    icon: 'bank',
    color: '#0A84FF',
    excludeFromTotal: false
  })
  const dollars = accounts.saveAccount({
    name: 'Cuenta en dólares',
    type: 'bank',
    currency: 'USD',
    initialBalance: 0,
    icon: 'bank',
    color: '#FF9500',
    excludeFromTotal: false
  })
  settings.setRate('USD', 1.1)

  const food = categories.listCategories().find((category) => category.name === 'Alimentación')!
  const salary = categories.listCategories().find((category) => category.name === 'Nómina')!
  const day = today()

  transactions.saveTransaction({ type: 'expense', date: day, accountId: cash.id, categoryId: food.id, amount: 2550 })
  transactions.saveTransaction({ type: 'income', date: day, accountId: bank.id, categoryId: salary.id, amount: 180000 })
  transactions.saveTransaction({ type: 'transfer', date: day, accountId: bank.id, toAccountId: cash.id, amount: 5000 })

  const balances = accounts.listAccountsWithBalance()
  const cashBalance = balances.find((account) => account.id === cash.id)!
  const bankBalance = balances.find((account) => account.id === bank.id)!
  equal('el gasto y el traspaso recibido cuadran en la cartera', cashBalance.balance, 10000 - 2550 + 5000)
  equal('el ingreso y el traspaso enviado cuadran en el banco', bankBalance.balance, 100000 + 180000 - 5000)

  // Traspaso entre divisas: sale en euros y entra en dólares al cambio guardado.
  transactions.saveTransaction({ type: 'transfer', date: day, accountId: bank.id, toAccountId: dollars.id, amount: 10000 })
  const afterFx = accounts.listAccountsWithBalance()
  equal('el destino en dólares recibe el importe convertido', afterFx.find((a) => a.id === dollars.id)!.balance, 11000)
  equal('el origen descuenta los euros enviados', afterFx.find((a) => a.id === bank.id)!.balance, 100000 + 180000 - 5000 - 10000)

  const worth = accounts.netWorth()
  // Patrimonio = cartera + banco + 110 USD convertidos de vuelta a 100 EUR.
  equal('el patrimonio suma las divisas convertidas', worth, 12450 + 265000 + 10000)

  section('Patrimonio día a día')
  {
    // Un gasto de hace tres días y una cuenta fuera del total; los dos se quitan al acabar.
    const atras = transactions.saveTransaction({
      type: 'expense',
      date: addDays(day, -3),
      accountId: cash.id,
      categoryId: food.id,
      amount: 1000
    })
    const fuera = accounts.saveAccount({
      name: 'Fuera del total',
      type: 'bank',
      currency: 'EUR',
      initialBalance: 77700,
      icon: 'bank',
      color: '#888888',
      excludeFromTotal: true
    })
    transactions.saveTransaction({ type: 'income', date: addDays(day, -2), accountId: fuera.id, categoryId: salary.id, amount: 5000 })

    const historia = accounts.netWorthHistory()
    equal('un punto por día, desde el primer movimiento hasta hoy', historia.length, 4)
    equal('empieza el día del primer movimiento', historia[0].date, addDays(day, -3))
    equal('y acaba hoy', historia[historia.length - 1].date, day)
    equal('el último punto es la cifra del patrimonio', historia[historia.length - 1].value, accounts.netWorth())
    equal('el primer día ya lleva su gasto', historia[0].value, 10000 + 100000 - 1000)
    equal('la cuenta fuera del total no mueve la curva', historia[1].value, historia[0].value)
    // Hoy: −25,50 de comida y +1.800 de nómina; los traspasos no cambian el total.
    equal('hoy suma lo de hoy, con el dólar al cambio', historia[3].value - historia[2].value, 180000 - 2550)

    accounts.deleteAccount(fuera.id)
    transactions.deleteTransaction(atras.id)
    equal('sin movimientos atrás, un solo día', accounts.netWorthHistory().length, 1)
  }

  section('Validaciones')
  let rejected = false
  try {
    transactions.saveTransaction({ type: 'expense', date: day, accountId: cash.id, amount: 0 })
  } catch {
    rejected = true
  }
  check('rechaza importes de cero', rejected)

  rejected = false
  try {
    transactions.saveTransaction({ type: 'transfer', date: day, accountId: cash.id, toAccountId: cash.id, amount: 100 })
  } catch {
    rejected = true
  }
  check('rechaza un traspaso a la misma cuenta', rejected)

  rejected = false
  try {
    transactions.saveTransaction({ type: 'expense', date: '18/08/2026', accountId: cash.id, amount: 100 })
  } catch {
    rejected = true
  }
  check('rechaza fechas mal formadas', rejected)

  section('Etiquetas y búsqueda')
  const tagIds = tags.ensureTags(['viaje', 'agosto'])
  transactions.saveTransaction({
    type: 'expense',
    date: day,
    accountId: cash.id,
    categoryId: food.id,
    amount: 4000,
    payee: 'Mercadona',
    note: 'Compra grande',
    tagIds
  })
  equal('no duplica etiquetas existentes', tags.ensureTags(['viaje']).length, 1)
  equal('hay dos etiquetas en total', tags.listTags().length, 2)
  check('encuentra por beneficiario', transactions.listTransactions({ search: 'mercadona' }).length === 1)
  check('encuentra por etiqueta', transactions.listTransactions({ tagIds: [tagIds[0]] }).length === 1)
  check('encuentra por nota', transactions.listTransactions({ search: 'compra grande' }).length === 1)
  equal('sugiere el beneficiario tecleado', transactions.payeeSuggestions('merca')[0], 'Mercadona')
  equal('recuerda la categoría del beneficiario', transactions.categoryForPayee('Mercadona'), food.id)

  /*
   * Los totales del periodo se cuentan en la base de datos, no sumando la lista.
   *
   * La lista viene con tope para no traerse años enteros de golpe, y las cifras
   * de arriba se sacaban de ella: con más movimientos que el tope contaban solo
   * un trozo y lo llamaban «del periodo». En una base de casi cuatrocientos
   * apuntes al año, el balance salía en rojo estando en verde.
   */
  section('Los totales del periodo cuentan todo, no lo que quepa')
  const antes = transactions.totalsForFilter({})
  // Veinte gastos de diez euros, y una lista que solo deja ver cinco.
  for (let i = 0; i < 20; i++) {
    transactions.saveTransaction({
      type: 'expense',
      date: day,
      accountId: bank.id,
      categoryId: food.id,
      amount: 1000,
      note: `Tope ${i}`
    })
  }
  const conTope = transactions.listTransactions({ limit: 5 })
  const sumados = transactions.totalsForFilter({ limit: 5 })
  equal('la lista respeta el tope', conTope.length, 5)
  equal(
    'pero los totales cuentan los veinte',
    sumados.expense - antes.expense,
    20000
  )
  equal('y el recuento también', sumados.count - antes.count, 20)
  check(
    'sumar la lista con tope daría bastante menos',
    conTope.reduce((s, r) => s + Math.abs(r.amountInBase), 0) < sumados.expense - antes.expense
  )
  // El filtro se aplica igual que en la lista, tope aparte.
  const soloTope = transactions.totalsForFilter({ search: 'Tope' })
  equal('el filtro se respeta en los totales', soloTope.expense, 20000)
  equal('con sus fechas extremas', soloTope.firstDate, day)
  equal('y la última igual', soloTope.lastDate, day)
  // Un rango sin nada no puede reventar ni inventarse fechas.
  const vacio = transactions.totalsForFilter({ from: '1999-01-01', to: '1999-12-31' })
  equal('un periodo vacío suma cero', vacio.expense + vacio.income, 0)
  equal('y no trae fechas', vacio.firstDate, null)
  for (const fila of transactions.listTransactions({ search: 'Tope', limit: 100 })) {
    transactions.deleteTransaction(fila.id)
  }

  /*
   * El nombre lo exige quien guarda, no solo quien teclea.
   *
   * Los formularios ya lo pedían, así que por la interfaz no se colaba; pero una
   * fila sin nombre es de las que la lista no sabe enseñar, y de esas ya hemos
   * tenido una que se llevó por delante la pantalla entera.
   */
  section('Nada sin nombre')
  for (const [titulo, intento] of [
    ['una cuenta en blanco', () => accounts.saveAccount({ name: '   ', type: 'cash', currency: 'EUR', initialBalance: 0, icon: 'wallet', color: '#0A84FF', excludeFromTotal: false })],
    ['una categoría en blanco', () => categories.saveCategory({ name: '', kind: 'expense', icon: 'tag', color: '#8E8E93' })]
  ] as Array<[string, () => unknown]>) {
    let rechazado = false
    try {
      intento()
    } catch {
      rechazado = true
    }
    check(`se rechaza ${titulo}`, rechazado)
  }
  const conEspacios = accounts.saveAccount({
    name: '  Con espacios  ', type: 'cash', currency: 'EUR', initialBalance: 0,
    icon: 'wallet', color: '#0A84FF', excludeFromTotal: false
  })
  equal('y el nombre se guarda recortado', conEspacios.name, 'Con espacios')
  accounts.deleteAccount(conEspacios.id)

  section('Informes')
  const monthStart = startOfMonth(day)
  const expenses = reports.categoryTotals(monthStart, day, 'expense')
  const foodTotal = expenses.find((row) => row.categoryId === food.id)!
  equal('agrupa el gasto por categoría', foodTotal.total, 2550 + 4000)
  equal('el traspaso no cuenta como gasto', reports.totalFor('expense', monthStart, day), 6550)
  equal('el ingreso se contabiliza aparte', reports.totalFor('income', monthStart, day), 180000)
  const series = reports.monthlySeries(12)
  equal('la serie mensual trae doce puntos', series.length, 12)
  equal('el último mes acumula el gasto', series[11].expense, 6550)

  // El informe de una sola cuenta. Todo el gasto del mes está en la cartera y
  // todo el ingreso en el banco, así que cada filtro deja al otro a cero: si
  // alguna consulta se olvidara de filtrar, saldría el total de siempre.
  equal(
    'el reparto por categorías se puede pedir de una cuenta',
    reports.categoryTotals(monthStart, day, 'expense', cash.id).find((row) => row.categoryId === food.id)!.total,
    2550 + 4000
  )
  equal('sin cuenta elegida, el traspaso sigue sin contar', reports.totalFor('expense', monthStart, day), 6550)

  /*
   * Con una cuenta del día a día elegida, sus traspasos no entran.
   *
   * Del banco salieron dos traspasos (5.000 a la cartera y 10.000 a los
   * dólares) y no se gastó nada: su informe tiene que decir eso, que no se
   * gastó nada. Pasar dinero de un bolsillo a otro no es gastar.
   */
  equal('el banco no gasta, y sus traspasos no cuentan', reports.categoryTotals(monthStart, day, 'expense', bank.id).length, 0)
  equal('ni en el total de gasto', reports.totalFor('expense', monthStart, day, bank.id), 0)
  equal('y su ingreso no lo toca nadie', reports.totalFor('income', monthStart, day, bank.id), 180000)
  const soloBanco = reports.monthlySeries(12, bank.id)
  equal('ni en la serie mensual', soloBanco[11].expense, 0)
  equal('que sí cuenta lo que ingresó', soloBanco[11].income, 180000)
  equal('el gasto de la cartera es solo lo que se gastó', reports.totalFor('expense', monthStart, day, cash.id), 6550)
  equal('y el traspaso que recibió no es ingreso', reports.totalFor('income', monthStart, day, cash.id), 0)

  /*
   * Y en una de ahorro o de inversión, sí: ahí los traspasos son casi lo único
   * que pasa, y sin ellos el informe saldría en blanco. Se prueba cambiándoles
   * el tipo a la cartera y a los dólares, y devolviéndoselo al acabar.
   */
  accounts.saveAccount({ ...cash, type: 'savings' })
  accounts.saveAccount({ ...dollars, type: 'investment' })
  const entradasHucha = reports.categoryTotals(monthStart, day, 'income', cash.id)
  equal('la hucha recibe dinero', entradasHucha.length, 1)
  equal('y esa fila son sus traspasos', entradasHucha[0].name, 'Traspasos')
  equal('el que entró', entradasHucha[0].count, 1)
  equal('por lo que entró', entradasHucha[0].total, 5000)
  equal('que es el 100% de lo que entró', Math.round(entradasHucha[0].percent), 100)
  check('la fila de traspasos no cuelga de ninguna categoría', !categories.listCategories().some((item) => item.id === entradasHucha[0].categoryId))
  equal('el total de la hucha lo cuenta', reports.totalFor('income', monthStart, day, cash.id), 5000)
  equal('y la serie mensual también', reports.monthlySeries(12, cash.id)[11].income, 5000)
  equal('lo que gastó sigue siendo lo que gastó', reports.totalFor('expense', monthStart, day, cash.id), 6550)
  // Lo que entra se cuenta con el importe que de verdad llega: 11.000 dólares,
  // que al cambio guardado son los 10.000 euros que salieron.
  equal('en una de inversión, lo que entra en otra divisa se cuenta al cambio', reports.totalFor('income', monthStart, day, dollars.id), 10000)
  equal('y una cuenta que solo recibe no reparte gasto', reports.categoryTotals(monthStart, day, 'expense', dollars.id).length, 0)
  // Lo ahorrado es lo que entra en las de ahorro, y la de inversión no lo es.
  equal('lo ahorrado es lo que entró en la hucha', reports.ahorrado(monthStart, day), 5000)
  equal('el banco sigue sin contar lo que les mandó', reports.totalFor('expense', monthStart, day, bank.id), 0)
  accounts.saveAccount(cash)
  accounts.saveAccount(dollars)
  equal('el histórico de una cuenta sale de sus movimientos', reports.transactionsSpan(cash.id)!.from, day)
  equal(
    'y el de una que solo ha recibido traspasos, también',
    reports.transactionsSpan(dollars.id)!.from,
    day
  )

  section('Desglose por notas')
  const debt = categories.saveCategory({
    name: 'Deuda', kind: 'expense', icon: 'debt', color: '#FF3B30'
  })
  check('una categoría nueva se desglosa por defecto', debt.breakdownByNote)
  const debtTx = (amount: number, note: string): void => {
    transactions.saveTransaction({ type: 'expense', date: day, accountId: bank.id, categoryId: debt.id, amount, note })
  }
  debtTx(10000, '4Geeks')
  debtTx(5000, 'PC')
  // Misma nota escrita de otra forma: debe caer en el mismo grupo.
  debtTx(2500, '  pc  ')
  debtTx(3000, 'Kindle')
  // Dos devoluciones: una con la nota de su gasto y otra sin nota ninguna.
  // Ninguna de las dos pinta nada en el desglose, que cuenta en qué se gastó.
  transactions.saveTransaction({
    type: 'refund',
    date: day,
    accountId: bank.id,
    categoryId: debt.id,
    amount: 1000,
    note: 'Kindle'
  })
  transactions.saveTransaction({
    type: 'refund',
    date: day,
    accountId: bank.id,
    categoryId: debt.id,
    amount: 500,
    note: null
  })

  const withNotes = reports.categoryTotals(monthStart, day, 'expense')
  const debtRow = withNotes.find((row) => row.categoryId === debt.id)!
  equal('el desglose agrupa las notas', debtRow.notes.length, 3)
  equal('la nota mayor encabeza el desglose', debtRow.notes[0].note, '4Geeks')
  equal('suma las variantes de la misma nota', debtRow.notes[1].total, 7500)
  equal('el reembolso ya no rebaja su nota', debtRow.notes[2].total, 3000)
  check(
    'el reembolso sin nota no abre su propio cajón',
    debtRow.notes.every((item) => item.note !== 'Sin nota')
  )
  check(
    'ninguna nota del desglose sale en negativo',
    debtRow.notes.every((item) => item.total > 0)
  )
  equal('el total de la categoría sigue yendo neto', debtRow.total, 10000 + 7500 + 3000 - 1500)
  equal(
    'y el desglose suma lo gastado, sin las devoluciones',
    debtRow.notes.reduce((sum, item) => sum + item.total, 0),
    debtRow.total + 1500
  )
  check('los porcentajes del desglose suman cien', Math.abs(debtRow.notes.reduce((sum, item) => sum + item.percent, 0) - 100) < 0.01)
  check(
    'y ninguno pasa del cien',
    debtRow.notes.every((item) => item.percent <= 100)
  )

  categories.saveCategory({ ...debt, breakdownByNote: false })
  const flat = reports
    .categoryTotals(monthStart, day, 'expense')
    .find((row) => row.categoryId === debt.id)!
  equal('una categoría fija no trae desglose', flat.notes.length, 0)
  equal('apagar el desglose no cambia el total', flat.total, debtRow.total)
  categories.saveCategory({ ...debt, breakdownByNote: true })

  // «Comparar cada nota»: apagada de salida, y colgada del desglose.
  const filaDeDeuda = (): CategoryTotal =>
    reports.categoryTotals(monthStart, day, 'expense').find((row) => row.categoryId === debt.id)!
  check('las notas no se comparan hasta que se le diga', debt.compareNotes === false && filaDeDeuda().compareNotes === false)
  check('la casilla de comparar se guarda', categories.saveCategory({ ...debt, compareNotes: true }).compareNotes)
  check('y el informe la trae en su fila', filaDeDeuda().compareNotes === true)
  check(
    'sin desglose no se queda marcada',
    categories.saveCategory({ ...debt, breakdownByNote: false, compareNotes: true }).compareNotes === false
  )
  categories.saveCategory({ ...debt, breakdownByNote: true, compareNotes: false })

  section('Planes de ahorro')
  const bote = accounts.saveAccount({
    name: 'Bote', type: 'savings', currency: 'EUR', initialBalance: 30000,
    icon: 'piggy', color: '#34C759', excludeFromTotal: false
  })
  const pc = goals.saveGoal({
    name: 'PC', accountId: bote.id, targetAmount: 100000, targetDate: addMonths(day, 5)
  })
  const viaje = goals.saveGoal({
    name: 'Viaje', accountId: bote.id, targetAmount: 50000, targetDate: addMonths(day, 2)
  })

  const hitos = goals.goalProgress(day)
  const conFecha = hitos.map((item) => item.name)
  equal('el hito con la fecha más cercana va primero', conFecha[0], 'Viaje')

  // Un plan recién creado no tiene nada: el dinero de la hucha es ahorro libre
  // hasta que se reparte a mano. Antes lo suelto se repartía solo por orden de
  // fecha, que era el dinero cambiando de sitio sin que nadie lo moviera.
  equal('un plan nuevo no se lleva nada solo', hitos.find((i) => i.id === viaje.id)!.saved, 0)
  equal('ni el de fecha más cercana', hitos.find((i) => i.id === pc.id)!.saved, 0)

  goals.setGoalReserves([{ id: viaje.id, amount: 30000 }])
  const repartidos = goals.goalProgress(day)
  const viajeP = repartidos.find((item) => item.id === viaje.id)!
  const pcP = repartidos.find((item) => item.id === pc.id)!
  equal('lo reservado es lo que tiene', viajeP.saved, 30000)
  equal('y el otro sigue a cero', pcP.saved, 0)
  equal('lo repartido nunca pasa del saldo', viajeP.saved + pcP.saved, 30000)
  equal('calcula lo que falta', viajeP.missing, 20000)
  check('el porcentaje va sobre su objetivo', Math.round(viajeP.percent) === 60)
  check('dice cuánto apartar al mes', viajeP.perMonth != null && viajeP.perMonth > 0)

  // Al darlo por cumplido cuenta por su meta entera y suelta la hucha.
  goals.setGoalAchieved(viaje.id, true, day)
  goals.setGoalReserves([{ id: pc.id, amount: 30000 }])
  const trasCumplir = goals.goalProgress(day)
  equal('un plan cumplido conserva su objetivo', trasCumplir.find((i) => i.id === viaje.id)!.saved, 50000)
  equal('y libera el saldo para el siguiente', trasCumplir.find((i) => i.id === pc.id)!.saved, 30000)
  equal('los cumplidos se van al final', trasCumplir[trasCumplir.length - 1].id, viaje.id)
  goals.setGoalReserves([{ id: pc.id, amount: 0 }])

  goals.setGoalAchieved(viaje.id, false, day)
  let goalRejected = false
  try {
    goals.saveGoal({ name: 'Sin cantidad', accountId: bote.id, targetAmount: 0 })
  } catch {
    goalRejected = true
  }
  check('rechaza un plan sin cantidad', goalRejected)

  goals.deleteGoal(pc.id)
  goals.deleteGoal(viaje.id)
  equal('borrar un plan no deja rastro', goals.listGoals().length, 0)

  /*
   * Archivar un plan cumplido es comprarse lo que se estaba ahorrando: el dinero
   * vuelve de la hucha a la cuenta desde la que se paga, y desde ahí se gasta.
   * Dos apuntes, los dos por la meta del plan, y la hucha baja de verdad.
   */
  const saldoDe = (id: number): number =>
    accounts.listAccountsWithBalance().find((item) => item.id === id)!.balance
  const teclado = goals.saveGoal({ name: 'Teclado', accountId: bote.id, targetAmount: 8000 })
  goals.setGoalReserves([{ id: teclado.id, amount: 8000 }])
  const boteAntes = saldoDe(bote.id)
  const bancoAntes = saldoDe(bank.id)
  const compra = transactions.comprarPlan({
    goalId: teclado.id, accountId: bank.id, categoryId: food.id, date: day
  })
  equal('la hucha baja por la meta del plan', saldoDe(bote.id), boteAntes - 8000)
  equal('y la cuenta donde se paga se queda como estaba', saldoDe(bank.id), bancoAntes)
  equal('la compra sale de esa cuenta', compra.accountId, bank.id)
  equal('por el importe del plan', compra.amount, 8000)
  equal('y se llama como el plan', compra.note, 'Teclado')
  check('archivarlo lo da por cumplido', goals.getGoal(teclado.id)!.achievedAt != null)
  equal('y el plan ya no retiene nada', goals.getGoal(teclado.id)!.reserved, 0)
  check(
    'el traspaso queda apuntado entre las dos cuentas',
    transactions
      .listTransactions({ types: ['transfer'], accountIds: [bote.id] })
      .some((item) => item.toAccountId === bank.id && item.amount === 8000)
  )

  // Reabrirlo no deshace nada: la misma compra puede quererse dos veces en la
  // vida, y la de la primera vez ya se hizo.
  goals.setGoalAchieved(teclado.id, false, day)
  check('reabrir el plan no borra su compra', transactions.getTransaction(compra.id) != null)
  equal('y vuelve a empezar de cero', goals.goalProgress(day).find((i) => i.id === teclado.id)!.saved, 0)

  let mismaCuenta = false
  try {
    transactions.comprarPlan({ goalId: teclado.id, accountId: bote.id, categoryId: null, date: day })
  } catch {
    mismaCuenta = true
  }
  check('no se paga desde la propia hucha del plan', mismaCuenta)

  goals.deleteGoal(teclado.id)

  section('Reembolsos')
  // El caso real: pagas una suscripción de 11,99 € y otras tres personas te
  // devuelven 3 € cada una. Tu gasto de verdad son 2,99 €.
  const subs = categories.listCategories().find((category) => category.name === 'Suscripciones')!
  const bankBeforeSubs = accounts.listAccountsWithBalance().find((a) => a.id === bank.id)!.balance
  const expenseBeforeSubs = reports.totalFor('expense', monthStart, day)
  const incomeBeforeSubs = reports.totalFor('income', monthStart, day)

  const premium = transactions.saveTransaction({
    type: 'expense', date: day, accountId: bank.id, categoryId: subs.id,
    amount: 1199, payee: 'YouTube Premium'
  })
  for (const friend of ['Ana', 'Bruno', 'Carla']) {
    transactions.saveTransaction({
      type: 'refund', date: day, accountId: bank.id, categoryId: subs.id,
      amount: 300, payee: friend, refundForId: premium.id
    })
  }

  const bankAfterSubs = accounts.listAccountsWithBalance().find((a) => a.id === bank.id)!.balance
  equal('el reembolso entra en la cuenta como el ingreso', bankAfterSubs, bankBeforeSubs - 1199 + 900)

  const subsTotal = reports
    .categoryTotals(monthStart, day, 'expense')
    .find((row) => row.categoryId === subs.id)!
  equal('la categoría solo carga el gasto neto', subsTotal.total, 299)
  equal('los reembolsos no inflan el número de movimientos', subsTotal.count, 1)

  equal('el gasto total sube solo lo que cuesta de verdad', reports.totalFor('expense', monthStart, day), expenseBeforeSubs + 299)
  equal('el reembolso no cuenta como ingreso', reports.totalFor('income', monthStart, day), incomeBeforeSubs)

  const monthly = reports.monthlySeries(1)[0]
  check('la serie mensual también va neta', monthly.expense === reports.totalFor('expense', startOfMonth(day), endOfMonth(day)))

  const parent = transactions.getTransaction(premium.id)!
  equal('el gasto sabe cuánto le han devuelto', parent.refundedTotal, 900)
  equal('lista sus tres reembolsos', transactions.listRefundsFor(premium.id).length, 3)

  // Candidatos a los que enganchar un reembolso suelto: los gastos de ese mismo
  // día, sean de la categoría que sean, mientras quede algo por devolver.
  const candidates = transactions.refundCandidates(day)
  check('ofrece los gastos del día', candidates.some((item) => item.id === premium.id))
  check('y solo los de ese día', candidates.every((item) => item.date === day))
  const otroDia = transactions.refundCandidates(addDays(day, -3))
  check('otro día no ofrece el gasto de hoy', otroDia.every((item) => item.id !== premium.id))
  check(
    'salvo el que ya está enlazado, que no puede desaparecer del desplegable',
    transactions.refundCandidates(addDays(day, -3), undefined, premium.id).some((item) => item.id === premium.id)
  )
  // La categoría del reembolso la manda el gasto, no lo que llegue del formulario.
  const heredado = transactions.saveTransaction({
    type: 'refund', date: day, accountId: bank.id, categoryId: food.id,
    amount: 100, refundForId: premium.id
  })
  equal('el reembolso hereda la categoría del gasto', heredado.categoryId, subs.id)
  transactions.deleteTransaction(heredado.id)
  // Una devolución más lo deja saldado: 3 × 3 € + 2,99 € = 11,99 €.
  transactions.saveTransaction({
    type: 'refund', date: day, accountId: bank.id, categoryId: subs.id,
    amount: 299, refundForId: premium.id
  })
  check(
    'un gasto ya devuelto del todo deja de ofrecerse',
    transactions.refundCandidates(day).every((item) => item.id !== premium.id)
  )
  transactions.deleteTransactions(
    transactions.listRefundsFor(premium.id).filter((item) => item.amount === 299).map((item) => item.id)
  )

  let refundRejected = false
  try {
    transactions.saveTransaction({ type: 'refund', date: day, accountId: bank.id, amount: 500 })
  } catch {
    refundRejected = true
  }
  check('un reembolso sin gasto ni categoría se rechaza', refundRejected)

  /*
   * Borrar el gasto se lleva sus devoluciones por delante.
   *
   * Antes sobrevivían: la clave ajena las dejaba vivas con el enlace a nulo, y
   * quedaba un dinero sin origen —sumando en la cuenta y restando gasto en la
   * categoría del gasto que ya no estaba, que acababa en negativo—. Es el mismo
   * trato que recibe el ahorro automático al borrar su ingreso.
   */
  transactions.deleteTransaction(premium.id)
  equal(
    'borrar el gasto se lleva sus devoluciones',
    transactions
      .listTransactions({ types: ['refund'], from: day, to: day })
      .filter((row) => row.categoryId === subs.id).length,
    0
  )
  equal(
    'la cuenta vuelve a como estaba antes del gasto',
    accounts.listAccountsWithBalance().find((a) => a.id === bank.id)!.balance,
    bankBeforeSubs
  )
  equal(
    'y la categoría no se queda en negativo',
    reports.categoryTotals(monthStart, day, 'expense').find((row) => row.categoryId === subs.id)?.total ?? 0,
    0
  )
  equal('el gasto del mes vuelve a su sitio', reports.totalFor('expense', monthStart, day), expenseBeforeSubs)

  section('La cuota sabe que es una cuota')
  /*
   * El movimiento tiene que llevar la marca de deuda de su programada.
   *
   * La lista la usa para no ofrecer «Registrar reembolso» en una cuota: devolver
   * un gasto es que alguien te reponga ese dinero, y una cuota es dinero que sale
   * y no vuelve. Sin la marca no hay forma de distinguirla de un gasto suelto.
   */
  // El nombre de una deuda vive en la nota, no en el nombre: así están las de
  // verdad —«PC», «Kindle», «4Geeks»— y es por la nota por donde debtSummary
  // reconoce sus cuotas.
  const cuotaDeuda = scheduled.saveScheduled({
    type: 'expense',
    note: 'Cuota del portátil',
    accountId: bank.id,
    categoryId: food.id,
    amount: 5000,
    freq: 'monthly',
    interval: 1,
    nextDate: addMonths(day, -1),
    autoPost: true,
    isDebt: true
  })
  scheduled.postDue(day)
  const cuotas = transactions
    .listTransactions({ limit: 500 })
    .filter((row) => row.scheduledId === cuotaDeuda.id)
  check('la cuota generada se marca como deuda', cuotas.length > 0 && cuotas.every((row) => row.isDebt), `${cuotas.length} cuotas`)
  const sueltos = transactions
    .listTransactions({ limit: 500 })
    .filter((row) => row.scheduledId == null)
  check('y un movimiento suelto no', sueltos.length > 0 && sueltos.every((row) => !row.isDebt))

  /*
   * El primer pago, el que se apunta a mano.
   *
   * Es el caso de verdad: compras el portátil, apuntas el gasto y de paso dejas
   * montada la repetición. Ese movimiento no lleva `scheduled_id` —la
   * programada nace después—, y sin embargo Deudas ya lo cuenta como la primera
   * cuota. Si la lista no lo trata igual, ofrece reembolsar una cuota.
   */
  const pagoAMano = transactions.saveTransaction({
    type: 'expense',
    date: day,
    accountId: bank.id,
    categoryId: food.id,
    amount: 5000,
    note: 'Cuota del portátil'
  })
  const aparteEnLaLista = transactions.listTransactions({ limit: 500 }).find((row) => row.id === pagoAMano.id)!
  equal('el primer pago no lleva programada', aparteEnLaLista.scheduledId, null)
  check('y aun así cuenta como cuota', aparteEnLaLista.isDebt)
  check(
    'Deudas y la lista dicen lo mismo',
    scheduled.debtSummary(cuotaDeuda.id).count ===
      transactions.listTransactions({ limit: 500 }).filter((row) => row.isDebt).length
  )
  // La misma nota en otra categoría no es esa deuda.
  const otraCategoria = transactions.saveTransaction({
    type: 'expense',
    date: day,
    accountId: bank.id,
    categoryId: debt.id,
    amount: 5000,
    note: 'Cuota del portátil'
  })
  check(
    'la misma nota en otra categoría no cuela',
    !transactions.listTransactions({ limit: 500 }).find((row) => row.id === otraCategoria.id)!.isDebt
  )
  // Y un gasto sin nota tampoco, que sin nota no hay con qué distinguir deudas.
  const sinNota = transactions.saveTransaction({
    type: 'expense',
    date: day,
    accountId: bank.id,
    categoryId: food.id,
    amount: 5000
  })
  check(
    'un gasto sin nota no se da por cuota',
    !transactions.listTransactions({ limit: 500 }).find((row) => row.id === sinNota.id)!.isDebt
  )

  transactions.deleteTransactions([pagoAMano.id, otraCategoria.id, sinNota.id])
  transactions.deleteTransactions(cuotas.map((row) => row.id))
  scheduled.deleteScheduled(cuotaDeuda.id)

  section('Retocar una programada sin abrir su ficha')
  /*
   * Los cuadros rápidos del clic derecho mandan la programada entera con un solo
   * campo cambiado. Es cómodo y es donde puede colarse un fallo: si al guardar se
   * perdiera algo por el camino —la cuenta, el ritmo, si estaba en pausa—, se
   * perdería en silencio y solo se notaría un mes después.
   */
  const planStreaming = scheduled.saveScheduled({
    type: 'expense',
    note: 'Streaming',
    accountId: bank.id,
    categoryId: food.id,
    amount: 999,
    freq: 'monthly',
    interval: 1,
    nextDate: addMonths(day, 1),
    endDate: addMonths(day, 10),
    autoPost: false,
    remind: true
  })
  scheduled.setScheduledActive(planStreaming.id, false)
  const comoEstaba = scheduled.getScheduled(planStreaming.id)!

  // — Solo el importe —
  scheduled.saveScheduled({ ...comoEstaba, amount: 1299 })
  const traImporte = scheduled.getScheduled(planStreaming.id)!
  equal('el importe cambia', traImporte.amount, 1299)
  equal('la cuenta se queda', traImporte.accountId, comoEstaba.accountId)
  equal('la categoría también', traImporte.categoryId, comoEstaba.categoryId)
  equal('el ritmo no se toca', traImporte.freq, comoEstaba.freq)
  equal('ni la próxima fecha', traImporte.nextDate, comoEstaba.nextDate)
  equal('ni la de fin', traImporte.endDate, comoEstaba.endDate)
  equal('ni el registro automático', traImporte.autoPost, comoEstaba.autoPost)
  equal('ni el aviso', traImporte.remind, comoEstaba.remind)
  check('y la pausa sigue puesta', !traImporte.active)

  // — Solo las fechas —
  const nuevaProxima = addMonths(day, 2)
  scheduled.saveScheduled({ ...traImporte, nextDate: nuevaProxima, endDate: null })
  const traFechas = scheduled.getScheduled(planStreaming.id)!
  equal('la próxima fecha cambia', traFechas.nextDate, nuevaProxima)
  equal('y el fin se puede quitar', traFechas.endDate, null)
  equal('el importe de antes sigue', traFechas.amount, 1299)
  equal('y el título también', traFechas.note, 'Streaming')

  // — La devolución programada cuelga de su gasto —
  const laDevolucion = scheduled.saveScheduled({
    type: 'refund',
    note: 'La mitad',
    accountId: bank.id,
    categoryId: food.id,
    amount: 650,
    freq: traFechas.freq,
    interval: traFechas.interval,
    nextDate: traFechas.nextDate,
    refundForScheduledId: planStreaming.id,
    autoPost: true
  })
  equal('la devolución queda enlazada a su gasto', laDevolucion.refundForScheduledId, planStreaming.id)
  equal('y hereda el ritmo del gasto', laDevolucion.freq, traFechas.freq)
  equal('y su misma próxima fecha', laDevolucion.nextDate, traFechas.nextDate)
  // Una devolución no puede colgar de sí misma: la capa de datos lo corta.
  const suya = scheduled.saveScheduled({ ...laDevolucion, refundForScheduledId: laDevolucion.id })
  equal('y no puede colgar de sí misma', suya.refundForScheduledId, null)

  scheduled.deleteScheduled(laDevolucion.id)
  scheduled.deleteScheduled(planStreaming.id)

  section('Pagar una deuda desde su pantalla')
  /*
   * Las dos operaciones del clic derecho en Deudas.
   *
   * Cada una tiene que dejar las tres pantallas de acuerdo: el movimiento en la
   * lista, la programada avanzada o sellada, y la deuda recontada. Se comprueban
   * las tres cosas, que es donde estaría el fallo si lo hubiera.
   */
  const plan = scheduled.saveScheduled({
    type: 'expense',
    note: 'Portátil',
    accountId: bank.id,
    categoryId: debt.id,
    amount: 10000,
    freq: 'monthly',
    interval: 1,
    nextDate: addMonths(day, 1),
    endDate: addMonths(day, 4),
    autoPost: true,
    isDebt: true
  })
  const antesDeNada = scheduled.debtProgress(day).find((row) => row.scheduledId === plan.id)!
  equal('la deuda arranca sin nada pagado', antesDeNada.paidCount, 0)
  equal('y con cuatro cuotas por delante', antesDeNada.leftCount, 4)
  equal('que suman lo que falta', antesDeNada.left, 40000)

  // — Pagar la cuota actual —
  const saldoAntes = accounts.listAccountsWithBalance().find((a) => a.id === bank.id)!.balance
  scheduled.postNow(plan.id)
  const trasCuota = scheduled.debtProgress(day).find((row) => row.scheduledId === plan.id)!
  equal('pagar la cuota apunta una cuota', trasCuota.paidCount, 1)
  equal('y deja tres por delante', trasCuota.leftCount, 3)
  /*
   * Una vuelta más allá de la que tenía, y no «dos meses desde el día en que se
   * creó»: desde un 31, sumar un mes dos veces no cae donde cae sumar dos meses
   * de una vez, y escrito así la prueba fallaba los días 31.
   */
  const siguienteDelPlan = nextOccurrence(
    plan.nextDate,
    'monthly',
    1,
    anclaDeCadencia(plan.nextDate, null)
  )
  equal('la programada avanza al mes siguiente', scheduled.getScheduled(plan.id)!.nextDate, siguienteDelPlan)
  check('la programada sigue viva', scheduled.getScheduled(plan.id)!.settledAt == null)
  const cuotaEnLista = transactions
    .listTransactions({ limit: 500 })
    .filter((row) => row.scheduledId === plan.id)
  equal('el movimiento sale en la lista', cuotaEnLista.length, 1)
  equal('con la fecha de hoy', cuotaEnLista[0].date, day)
  equal('por el importe de la cuota', cuotaEnLista[0].amount, 10000)
  check('y marcado como cuota de deuda', cuotaEnLista[0].isDebt)
  equal(
    'el saldo baja lo que vale una cuota',
    accounts.listAccountsWithBalance().find((a) => a.id === bank.id)!.balance,
    saldoAntes - 10000
  )

  // — Pagar todo ahora —
  const queFalta = trasCuota.left!
  equal('quedan tres cuotas por pagar', queFalta, 30000)
  const saldado = scheduled.settleDebtNow(plan.id, day)
  equal('salda por lo que faltaba', saldado.amount, queFalta)
  const trasSaldar = scheduled.debtProgress(day).find((row) => row.scheduledId === plan.id)!
  check('la deuda queda pagada', trasSaldar.settled)
  equal('sin nada pendiente', trasSaldar.left, 0)
  equal('y sin cuotas por delante', trasSaldar.leftCount, 0)
  equal('la programada se sella con la fecha del pago', scheduled.getScheduled(plan.id)!.settledAt, day)
  check('y se apaga', !scheduled.getScheduled(plan.id)!.active)
  equal(
    'ya no proyecta nada',
    scheduled.projectUpcoming(day, addMonths(day, 12)).filter((p) => p.scheduledId === plan.id).length,
    0
  )
  const todosLosPagos = transactions
    .listTransactions({ limit: 500 })
    .filter((row) => row.scheduledId === plan.id)
  equal('son dos movimientos: la cuota y el resto', todosLosPagos.length, 2)
  equal(
    'y entre los dos suman la deuda entera',
    todosLosPagos.reduce((suma, row) => suma + row.amount, 0),
    40000
  )
  equal(
    'el saldo baja el total de la deuda',
    accounts.listAccountsWithBalance().find((a) => a.id === bank.id)!.balance,
    saldoAntes - 40000
  )

  // Y no se puede pagar dos veces.
  let repetido = ''
  try {
    scheduled.settleDebtNow(plan.id, day)
  } catch (error) {
    repetido = (error as Error).message
  }
  check('saldar una ya saldada no cuela', /saldada/i.test(repetido), repetido)

  // Sin fecha de fin no hay cifra que cobrar, y se dice en vez de inventarla.
  const sinFin = scheduled.saveScheduled({
    type: 'expense',
    note: 'Sin final',
    accountId: bank.id,
    categoryId: debt.id,
    amount: 5000,
    freq: 'monthly',
    interval: 1,
    nextDate: addMonths(day, 1),
    autoPost: true,
    isDebt: true
  })
  let sinSaber = ''
  try {
    scheduled.settleDebtNow(sinFin.id, day)
  } catch (error) {
    sinSaber = (error as Error).message
  }
  check('sin saber cuánto queda, no se salda', /cuánto queda/i.test(sinSaber), sinSaber)

  transactions.deleteTransactions(todosLosPagos.map((row) => row.id))
  scheduled.deleteScheduled(plan.id)
  scheduled.deleteScheduled(sinFin.id)

  section('Gastos con la nota de una deuda que no son cuotas suyas')
  /*
   * Compartir nota y categoría no basta: también tiene que coincidir el importe.
   *
   * Una deuda recién creada con la nota de unos regalos que ya estaban apuntados
   * salía con siete cuotas pagadas de diez, cuando llevaba una de cuatro.
   */
  const apuntaRegalo = (amount: number, dias: number): number =>
    transactions.saveTransaction({
      type: 'expense', date: addDays(day, dias), accountId: bank.id,
      categoryId: food.id, amount, note: 'Regalos de Ana'
    }).id
  const regalosSueltos = [apuntaRegalo(7000, -9), apuntaRegalo(4000, -5)]
  const primeraDeAna = apuntaRegalo(2500, 0)
  const deudaDeAna = scheduled.saveScheduled({
    type: 'expense', note: 'Regalos de Ana', accountId: bank.id, categoryId: food.id,
    amount: 2500, freq: 'monthly', interval: 1,
    nextDate: addMonths(day, 1), endDate: addMonths(day, 3), autoPost: true, isDebt: true,
    desdeMovimiento: primeraDeAna
  })
  const verAna = (): DebtProgress =>
    scheduled.debtProgress(day).find((row) => row.scheduledId === deudaDeAna.id)!
  const enLaLista = (id: number): boolean =>
    transactions.listTransactions({ limit: 500 }).find((row) => row.id === id)!.isDebt
  equal('los regalos de otro importe no son cuotas', verAna().paidCount, 1)
  equal('ni suman a lo pagado', verAna().paid, 2500)
  equal('ni al total de la deuda', verAna().total, 10000)
  check('y la lista tampoco los trata como cuotas', regalosSueltos.every((id) => !enLaLista(id)))

  // Una cuota de antes, apuntada a mano por el mismo importe, sí es suya.
  const cuotaDeAntes = apuntaRegalo(2500, -30)
  equal('la cuota suelta del mismo importe sí cuenta', verAna().paidCount, 2)
  check('también en la lista', enLaLista(cuotaDeAntes))

  // Y lo sigue siendo aunque la cuota cambie de importe después.
  scheduled.changeInstallments(deudaDeAna.id, {
    count: 3, amount: 3000, nextDate: addMonths(day, 1), freq: 'monthly'
  })
  equal('al cambiar las cuotas, las pagadas siguen pagadas', verAna().paidCount, 2)
  equal('por lo que costaron', verAna().paid, 5000)
  const otraDeAntes = apuntaRegalo(3000, -60)
  equal('y la suelta del importe nuevo cuenta', verAna().paidCount, 3)
  scheduled.saveScheduled({ ...scheduled.getScheduled(deudaDeAna.id)!, amount: 3500 })
  equal('igual al cambiar el importe desde su ficha', verAna().paidCount, 3)

  /*
   * Las deudas de antes de esta regla: la entrada del PC, de otro importe, ya
   * estaba contada y revisada a mano. Se engancha una sola vez, y solo en las
   * deudas con las cuentas ajustadas: en las demás puede ser cualquier cosa.
   */
  equal('sin ajustar, los regalos no se enganchan', scheduled.engancharCuotasDeAntes(), 0)
  equal('y sigue llevando tres', verAna().paidCount, 3)
  settings.setSetting('cuotasDeAntesEnganchadas', '')
  const entrada = transactions.saveTransaction({
    type: 'expense', date: addDays(day, -40), accountId: bank.id,
    categoryId: food.id, amount: 27000, note: 'PC a plazos'
  }).id
  const deudaDelPc = scheduled.saveScheduled({
    type: 'expense', note: 'PC a plazos', accountId: bank.id, categoryId: food.id,
    amount: 12000, freq: 'monthly', interval: 1,
    nextDate: addMonths(day, 1), endDate: addMonths(day, 3), autoPost: true, isDebt: true
  })
  scheduled.adjustDebt(deudaDelPc.id, { total: 63000 })
  equal('la entrada de una deuda ajustada se engancha', scheduled.engancharCuotasDeAntes(), 1)
  const delPc = scheduled.debtProgress(day).find((row) => row.scheduledId === deudaDelPc.id)!
  equal('y cuenta como pagada', delPc.paid, 27000)
  const otraDelPc = transactions.saveTransaction({
    type: 'expense', date: day, accountId: bank.id, categoryId: food.id, amount: 1000, note: 'PC a plazos'
  }).id
  equal('la segunda vez ya no engancha nada', scheduled.engancharCuotasDeAntes(), 0)

  transactions.deleteTransactions([
    ...regalosSueltos, primeraDeAna, cuotaDeAntes, otraDeAntes, entrada, otraDelPc
  ])
  scheduled.deleteScheduled(deudaDeAna.id)
  scheduled.deleteScheduled(deudaDelPc.id)

  section('Cambiarle la categoría a una deuda')
  /*
   * Cambiar de categoría no cambia cuántas cuotas llevas pagadas.
   *
   * Una deuda no guarda ese número: cuenta los gastos con su misma nota y su
   * misma categoría, y les suma las que se le hayan dicho a mano. Mudarla de
   * categoría cambiaba, por tanto, lo que encontraba —una deuda real pasó de
   * 3/4 a 2/3 sin que nadie hubiera pagado nada—, así que ahora se rehace el
   * ajuste manual para que la suma no se mueva.
   *
   * El montaje reproduce el caso de verdad: dos cuotas apuntadas en la
   * categoría de la deuda, una tercera traspapelada en otra, y el ajuste a mano
   * puesto a 3 para compensar la que no se veía.
   */
  const kindle = scheduled.saveScheduled({
    type: 'expense',
    note: 'Kindle Scribe',
    accountId: bank.id,
    categoryId: debt.id,
    amount: 2975,
    freq: 'monthly',
    interval: 1,
    nextDate: addMonths(day, 1),
    endDate: addMonths(day, 1),
    autoPost: true,
    isDebt: true
  })
  const cuotaSuelta = (mes: number, categoryId: number): number =>
    transactions.saveTransaction({
      type: 'expense',
      date: addMonths(day, mes),
      accountId: bank.id,
      categoryId,
      amount: 2975,
      note: 'Kindle Scribe'
    }).id
  const kindleVistas = [cuotaSuelta(-2, debt.id), cuotaSuelta(-1, debt.id)]
  const kindleTraspapelada = cuotaSuelta(-3, food.id)
  scheduled.adjustDebt(kindle.id, { paidCount: 3, lastAmount: 0, total: 0 })

  const kindleDe = (): DebtProgress =>
    scheduled.debtProgress(day).find((row) => row.scheduledId === kindle.id)!
  equal('arranca con tres cuotas pagadas', kindleDe().paidCount, 3)
  equal('y una por delante', kindleDe().leftCount, 1)

  scheduled.setScheduledCategory(kindle.id, food.id)
  equal('mudada de categoría, sigue llevando tres', kindleDe().paidCount, 3)
  equal('y sigue quedando una', kindleDe().leftCount, 1)
  equal('la programada sí se ha mudado', scheduled.getScheduled(kindle.id)!.categoryId, food.id)
  check(
    'y ningún movimiento se ha tocado',
    transactions
      .listTransactions({ limit: 500 })
      .filter((row) => [...kindleVistas, kindleTraspapelada].includes(row.id))
      .every((row) => row.categoryId === (row.id === kindleTraspapelada ? food.id : debt.id))
  )

  scheduled.setScheduledCategory(kindle.id, debt.id)
  equal('y de vuelta, tres otra vez', kindleDe().paidCount, 3)
  equal('con el ajuste a mano donde estaba', scheduled.getScheduled(kindle.id)!.debtExtraCount, 1)

  // Lo que no es una deuda no lleva cuenta de cuotas: se muda y ya.
  const gimnasio = scheduled.saveScheduled({
    type: 'expense',
    note: 'Gimnasio',
    accountId: bank.id,
    categoryId: debt.id,
    amount: 3000,
    freq: 'monthly',
    interval: 1,
    nextDate: addMonths(day, 1),
    autoPost: true
  })
  scheduled.setScheduledCategory(gimnasio.id, food.id)
  equal('una programada normal se muda igual', scheduled.getScheduled(gimnasio.id)!.categoryId, food.id)
  check('y sin inventarle un ajuste de cuotas', scheduled.getScheduled(gimnasio.id)!.debtExtraCount == null)

  transactions.deleteTransactions([...kindleVistas, kindleTraspapelada])
  scheduled.deleteScheduled(kindle.id)
  scheduled.deleteScheduled(gimnasio.id)

  section('Recolocar movimientos dentro de su día')
  /*
   * El orden de una jornada lo decide quien la mira.
   *
   * La lista ordena por fecha, hora e id, y dentro de un mismo día eso deja el
   * orden en manos de cuándo se apuntó cada cosa: apuntas la cena y luego te
   * acuerdas del taxi de antes, y el taxi queda encima.
   */
  const diaSuelto = addDays(day, -3)
  const unoDelDia = (nota: string, importe: number): number =>
    transactions.saveTransaction({
      type: 'expense',
      date: diaSuelto,
      accountId: bank.id,
      categoryId: food.id,
      amount: importe,
      note: nota
    }).id
  const elprimero = unoDelDia('Primero', 100)
  const elsegundo = unoDelDia('Segundo', 200)
  const eltercero = unoDelDia('Tercero', 300)

  const delDia = (): string[] =>
    transactions
      .listTransactions({ from: diaSuelto, to: diaSuelto, limit: 50 })
      .map((row) => row.note ?? '')

  equal('sin tocar nada, manda el orden de apuntado', delDia().join(','), 'Tercero,Segundo,Primero')

  transactions.reorderTransactions([elprimero, eltercero, elsegundo])
  equal('recolocarlos los deja en ese orden', delDia().join(','), 'Primero,Tercero,Segundo')

  // El orden aguanta a que se toque un movimiento.
  transactions.saveTransaction({
    id: eltercero,
    type: 'expense',
    date: diaSuelto,
    accountId: bank.id,
    categoryId: food.id,
    amount: 350,
    note: 'Tercero'
  })
  equal('y aguanta a que se edite uno', delDia().join(','), 'Primero,Tercero,Segundo')

  transactions.reorderTransactions([elsegundo, elprimero, eltercero])
  equal('se puede volver a cambiar', delDia().join(','), 'Segundo,Primero,Tercero')

  /*
   * Uno nuevo entra arriba del todo, con el día recolocado a mano o sin él: nace
   * con un número de orden por encima del mayor de su jornada. Es lo que se acaba
   * de apuntar y es donde se le busca al volver de guardarlo.
   */
  const recienLlegado = unoDelDia('Nuevo', 400)
  equal('uno nuevo encabeza su día aunque estuviera recolocado', delDia()[0], 'Nuevo')
  transactions.reorderTransactions([elsegundo, recienLlegado, elprimero, eltercero])
  equal('y se le puede bajar', delDia()[1], 'Nuevo')
  transactions.reorderTransactions([recienLlegado, elsegundo, elprimero, eltercero])
  equal('y volver a subir', delDia()[0], 'Nuevo')

  // Y cambiarle la fecha en la ficha es llegar a otro día: también arriba.
  const viajero = transactions.saveTransaction({
    type: 'expense',
    date: addDays(diaSuelto, -8),
    accountId: bank.id,
    categoryId: food.id,
    amount: 600,
    note: 'Viajero'
  })
  transactions.saveTransaction({
    id: viajero.id,
    type: 'expense',
    date: diaSuelto,
    accountId: bank.id,
    categoryId: food.id,
    amount: 600,
    note: 'Viajero'
  })
  equal('cambiarle la fecha lo pone arriba del día al que llega', delDia()[0], 'Viajero')
  transactions.deleteTransactions([viajero.id])

  // Mezclar días no vale: el orden es de la jornada.
  const deOtroDia = transactions.saveTransaction({
    type: 'expense',
    date: addDays(diaSuelto, -1),
    accountId: bank.id,
    categoryId: food.id,
    amount: 500,
    note: 'De otro día'
  })
  let mezclaDias = ''
  try {
    transactions.reorderTransactions([elprimero, deOtroDia.id])
  } catch (error) {
    mezclaDias = (error as Error).message
  }
  check('no se recolocan movimientos de días distintos', /su día/i.test(mezclaDias), mezclaDias)
  equal('y el día no se queda a medias', delDia().join(','), 'Nuevo,Segundo,Primero,Tercero')

  /*
   * Mudarse de día es lo otro que se puede hacer arrastrando: la fila cambia de
   * fecha y cae en el sitio donde se ha soltado.
   */
  const vispera = addDays(diaSuelto, -1)
  const deLaVispera = (): string[] =>
    transactions
      .listTransactions({ from: vispera, to: vispera, limit: 50 })
      .map((row) => row.note ?? '')

  transactions.moveTransactionToDay(elprimero, vispera, [elprimero, deOtroDia.id])
  equal('el que se muda deja su día', delDia().join(','), 'Nuevo,Segundo,Tercero')
  equal('y aparece en el de destino donde se soltó', deLaVispera().join(','), 'Primero,De otro día')
  equal(
    'con la fecha cambiada de verdad',
    transactions.getTransaction(elprimero)?.date ?? '',
    vispera
  )

  transactions.moveTransactionToDay(elprimero, diaSuelto, [recienLlegado, elprimero, elsegundo, eltercero])
  equal('y puede volver, también a media lista', delDia().join(','), 'Nuevo,Primero,Segundo,Tercero')
  equal('dejando el día del que sale como estaba', deLaVispera().join(','), 'De otro día')

  // Mudarlo a donde ya está es reordenar y nada más.
  transactions.moveTransactionToDay(elprimero, diaSuelto, [elprimero, recienLlegado, elsegundo, eltercero])
  equal('mudarlo a su propio día solo lo recoloca', delDia().join(','), 'Primero,Nuevo,Segundo,Tercero')

  let mudanzaFantasma = ''
  try {
    transactions.moveTransactionToDay(999_999, diaSuelto, [])
  } catch (error) {
    mudanzaFantasma = (error as Error).message
  }
  check('no se muda lo que no existe', /ya no existe/i.test(mudanzaFantasma), mudanzaFantasma)

  /*
   * Un gasto con su devolución del mismo día se muda entero: en la lista son una
   * sola fila con su hija colgando. La devolución de otro día se queda en su
   * fecha, que es la del día en que volvió el dinero.
   */
  const conHija = transactions.saveTransaction({
    type: 'expense',
    date: diaSuelto,
    accountId: bank.id,
    categoryId: food.id,
    amount: 900,
    note: 'Con hija'
  })
  const hijaDelDia = transactions.saveTransaction({
    type: 'refund',
    date: diaSuelto,
    accountId: bank.id,
    categoryId: food.id,
    amount: 300,
    note: 'Hija del día',
    refundForId: conHija.id
  })
  const hijaDeOtroDia = transactions.saveTransaction({
    type: 'refund',
    date: addDays(diaSuelto, 3),
    accountId: bank.id,
    categoryId: food.id,
    amount: 200,
    note: 'Hija de otro día',
    refundForId: conHija.id
  })
  transactions.moveTransactionToDay(conHija.id, vispera, [
    conHija.id,
    hijaDelDia.id,
    deOtroDia.id
  ])
  equal(
    'la devolución del mismo día se muda con su gasto',
    deLaVispera().join(','),
    'Con hija,Hija del día,De otro día'
  )
  equal(
    'y la de otro día se queda en su fecha',
    transactions.getTransaction(hijaDeOtroDia.id)?.date ?? '',
    addDays(diaSuelto, 3)
  )
  equal('sin dejar nada colgando en el día del que sale', delDia().join(','), 'Primero,Nuevo,Segundo,Tercero')

  transactions.deleteTransactions([hijaDelDia.id, hijaDeOtroDia.id, conHija.id])
  transactions.deleteTransactions([elprimero, elsegundo, eltercero, recienLlegado, deOtroDia.id])

  section('El informe en PDF')
  const paraInforme = transactions.listTransactions({ limit: 40 })
  const sumasInforme = transactions.totalsForFilter({})
  const informe = construirInformeHtml(paraInforme, {
    from: startOfMonth(day),
    to: endOfMonth(day),
    currency: 'EUR',
    ingresos: sumasInforme.income,
    gastos: sumasInforme.expense,
    balance: sumasInforme.net,
    generado: day
  })
  check('sale una página entera', informe.startsWith('<!doctype html>') && informe.trimEnd().endsWith('</html>'))
  check('con una fila por movimiento', (informe.match(/<td class="tipo">/g) ?? []).length === paraInforme.length, `${paraInforme.length} movimientos`)
  check('los totales van en la cabecera', informe.includes('Ingresos') && informe.includes('Gastos') && informe.includes('Balance'))
  check('y la cabecera de la tabla se repite en cada hoja', informe.includes('display: table-header-group'))

  /*
   * El PDF de una hucha cuenta sus traspasos en la cabecera, igual que la
   * pantalla de Informes.
   *
   * `totalsForFilter` es el de Movimientos y los deja fuera a propósito,
   * porque un traspaso no mueve el patrimonio; pero en una hucha es lo que se
   * mira, y es `reports.totalFor` —la misma cuenta que hace la pantalla—
   * quien tiene que decirlo. La cartera, hecha hucha para la prueba, recibió
   * 5.000 del banco este mes: sin este cálculo el papel diría que no entró
   * nada. Como cartera, en cambio, el papel y Movimientos coinciden.
   */
  const filasCartera = transactions.listTransactions({
    accountIds: [cash.id], from: monthStart, to: day, limit: 1000
  })
  const sumasCartera = transactions.totalsForFilter({ accountIds: [cash.id], from: monthStart, to: day })
  check(
    'como cartera, el informe no cuenta el traspaso, igual que Movimientos',
    reports.totalFor('income', monthStart, day, cash.id) === sumasCartera.income
  )
  accounts.saveAccount({ ...cash, type: 'savings' })
  const ingresosCartera = reports.totalFor('income', monthStart, day, cash.id)
  const gastosCartera = reports.totalFor('expense', monthStart, day, cash.id)
  accounts.saveAccount(cash)
  check(
    'Movimientos deja fuera el traspaso que recibió la cartera',
    sumasCartera.income === 0,
    `Movimientos dice ${sumasCartera.income}`
  )
  check(
    'pero el informe de una hucha lo cuenta, como Informes',
    ingresosCartera === 5000,
    `el informe dice ${ingresosCartera}`
  )
  const informeDeCartera = construirInformeHtml(filasCartera, {
    from: monthStart,
    to: day,
    currency: 'EUR',
    cuenta: cash.name,
    ingresos: ingresosCartera,
    gastos: gastosCartera,
    balance: ingresosCartera - gastosCartera,
    generado: day
  })
  check(
    'y el PDF de la cartera enseña ese traspaso en la cabecera, no un cero',
    informeDeCartera.includes(`<b>${escaparHtml(formatMoney(ingresosCartera, 'EUR'))}</b>`)
  )
  // Las notas las escribe quien sea: un menor que en una nota no puede abrir una
  // etiqueta dentro del documento.
  const conVeneno = transactions.saveTransaction({
    type: 'expense',
    date: day,
    accountId: bank.id,
    categoryId: food.id,
    amount: 100,
    note: '<script>alert(1)</script> & "comillas"'
  })
  const conNota = construirInformeHtml(
    transactions.listTransactions({ limit: 500 }).filter((row) => row.id === conVeneno.id),
    { from: day, to: day, currency: 'EUR', ingresos: 0, gastos: 100, balance: -100, generado: day }
  )
  check('una nota con etiquetas no se cuela en el documento', !conNota.includes('<script>alert'))
  check('pero su texto sí sale', conNota.includes('&lt;script&gt;alert(1)&lt;/script&gt;'))
  equal('y las comillas y el ampersand van escapados', escaparHtml('a & "b" <c>'), 'a &amp; &quot;b&quot; &lt;c&gt;')
  transactions.deleteTransactions([conVeneno.id])
  // Un periodo sin nada no saca una tabla vacía y muda.
  const sinNada = construirInformeHtml([], {
    from: day, to: day, currency: 'EUR', ingresos: 0, gastos: 0, balance: 0, generado: day
  })
  check('un periodo vacío lo dice', sinNada.includes('No hay ningún movimiento en este periodo'))
  // De qué cuenta es el documento, que es lo que distingue dos informes del
  // mismo mes. Y el nombre pasa por el escapador como cualquier otro texto.
  const deUnaCuenta = construirInformeHtml([], {
    from: day, to: day, currency: 'EUR', ingresos: 0, gastos: 0, balance: 0, generado: day,
    cuenta: 'Cuenta & <b>'
  })
  const rotuloDe = (html: string): string => html.split('<p class="periodo">')[1].split('</p>')[0]
  check('el informe de una cuenta la nombra', rotuloDe(deUnaCuenta).includes('<b>Cuenta &amp; &lt;b&gt;</b>'))
  check('y el de todas no nombra ninguna', !rotuloDe(sinNada).includes('<b>'))

  // La columna de cuenta repite lo mismo en cada fila si el informe va de una
  // sola cuenta: el nombre ya está en la cabecera, así que es ruido visual. Pero
  // sin ella, un traspaso que entra pierde el origen: hay que invertir la flecha
  // en el detalle.
  section('Columna de cuenta en el informe')
  const movs = transactions.listTransactions({ limit: 5 })
  const sumasMov = transactions.totalsForFilter({})
  // Informe de todas las cuentas: debe mostrar la columna.
  const todoCuentas = construirInformeHtml(movs, {
    from: day, to: day, currency: 'EUR', ingresos: sumasMov.income, gastos: sumasMov.expense,
    balance: sumasMov.net, generado: day, cuenta: null
  })
  check('en movimientos de todas las cuentas sale el encabezado Cuenta', todoCuentas.includes('<th>Cuenta</th>'))
  check('y cada fila tiene la columna de cuenta', (todoCuentas.match(/<td class="cuenta">/g) ?? []).length === movs.length)
  // Informe de una sola cuenta: debe ocultar la columna.
  const unaCuenta = construirInformeHtml(movs, {
    from: day, to: day, currency: 'EUR', ingresos: sumasMov.income, gastos: sumasMov.expense,
    balance: sumasMov.net, generado: day, cuenta: 'Banco', cuentaId: bank.id
  })
  check('en un informe de una cuenta no sale el encabezado Cuenta', !unaCuenta.includes('<th>Cuenta</th>'))
  check('y ninguna fila tiene la columna de cuenta', (unaCuenta.match(/<td class="cuenta">/g) ?? []).length === 0)
  check('los colspan se ajustan de 5 a 4 cuando se oculta', unaCuenta.includes('colspan="4"'))

  // Traspasos: uno saliente y uno entrante en la cuenta mirada.
  const traspasoSale = transactions.saveTransaction({
    type: 'transfer', date: day, accountId: bank.id, toAccountId: cash.id, amount: 3000
  })
  const traspasoEntra = transactions.saveTransaction({
    type: 'transfer', date: day, accountId: cash.id, toAccountId: bank.id, amount: 2000
  })
  const conTraspasos = transactions.listTransactions({ types: ['transfer'], from: day, to: day, limit: 10 })

  // En un informe de todas las cuentas, los traspasos tienen columna y detalle de siempre.
  const traspasosTodo = construirInformeHtml(conTraspasos, {
    from: day, to: day, currency: 'EUR', ingresos: 0, gastos: 0, balance: 0, generado: day, cuenta: null
  })
  check('en movimientos, un traspaso saliente dice → destino', traspasosTodo.includes('→ Cartera'))
  check('cada traspaso tiene columna de cuenta con su origen', (traspasosTodo.match(/<td class="cuenta">/g) ?? []).length === conTraspasos.length)

  // En un informe de una sola cuenta (el banco).
  const traspasosBanco = construirInformeHtml(conTraspasos.filter((t) => t.accountId === bank.id || t.toAccountId === bank.id), {
    from: day, to: day, currency: 'EUR', ingresos: 0, gastos: 0, balance: 0, generado: day, cuenta: 'Banco', cuentaId: bank.id
  })
  check('un traspaso que sale del banco dice → destino', traspasosBanco.includes('→ Cartera'))
  check('un traspaso que entra en el banco dice ← origen', traspasosBanco.includes('← Cartera'))
  check('sin columna visible, los traspasos no tienen <td class="cuenta">', (traspasosBanco.match(/<td class="cuenta">/g) ?? []).length === 0)

  transactions.deleteTransactions([traspasoSale.id, traspasoEntra.id])

  section('Programadas')
  const recurring = scheduled.saveScheduled({
    type: 'expense',
    name: 'Alquiler',
    accountId: bank.id,
    categoryId: food.id,
    amount: 70000,
    freq: 'monthly',
    interval: 1,
    nextDate: addMonths(day, -2),
    autoPost: true
  })
  const created = scheduled.postDue(day).created
  check('genera las repeticiones vencidas', created >= 2, `generó ${created}`)
  const refreshed = scheduled.getScheduled(recurring.id)!
  check('deja la próxima fecha en el futuro', refreshed.nextDate > day, refreshed.nextDate)
  // El repaso se repite cada media hora mientras la aplicación esté viva, así
  // que no puede duplicar nada al volver a pasar el mismo día.
  equal('repetir el repaso el mismo día no genera nada', scheduled.postDue(day).created, 0)

  // «Registrar ahora» adelanta el pago, no adelanta el calendario: el dinero
  // sale hoy, pero la cuota que se da por cumplida es la del día que tocaba y la
  // siguiente sigue cayendo donde siempre. Fechándolo en su día, el movimiento
  // se quedaba en el futuro de la lista con el saldo ya descontado.
  const adelantada = scheduled.saveScheduled({
    type: 'expense',
    accountId: bank.id,
    categoryId: food.id,
    amount: 3399,
    freq: 'monthly',
    interval: 1,
    nextDate: addMonths(day, 1),
    autoPost: true
  })
  scheduled.postNow(adelantada.id)
  const adelantado = transactions
    .listTransactions({ limit: 200 })
    .find((row) => row.scheduledId === adelantada.id)!
  equal('registrar ahora fecha el movimiento hoy', adelantado.date, day)
  equal(
    'y consume la repetición que tocaba, sin mover el día del mes',
    scheduled.getScheduled(adelantada.id)!.nextDate,
    nextOccurrence(
      adelantada.nextDate,
      'monthly',
      1,
      anclaDeCadencia(adelantada.nextDate, null)
    )
  )
  // Y el día que tocaba deja de estar pendiente: ni en el calendario ni en
  // Google, que si no avisaba de un cargo que ya había salido.
  const vueltasAdelantada = scheduled
    .occurrencesInRange(day, addMonths(day, 3))
    .filter((row) => row.scheduledId === adelantada.id)
  check(
    'la vuelta adelantada no sigue pendiente en su día',
    !vueltasAdelantada.some((row) => row.date === adelantada.nextDate),
    vueltasAdelantada.map((row) => `${row.date}:${row.status}`).join(' ')
  )
  equal(
    'sale hecha en el día en que se registró',
    vueltasAdelantada.find((row) => row.date === day)?.status,
    'done'
  )
  check(
    'y la siguiente sigue pendiente',
    vueltasAdelantada.some(
      (row) =>
        row.date === scheduled.getScheduled(adelantada.id)!.nextDate && row.status === 'pending'
    )
  )
  check(
    'a Google no sube el día que tocaba',
    !eventosDeseados(vueltasAdelantada, day, 'Europe/Madrid').some(
      (e) => e.id === idDeEvento(adelantada.id, adelantada.nextDate)
    )
  )
  transactions.deleteTransactions([adelantado.id])
  scheduled.deleteScheduled(adelantada.id)

  // La última cuota de una deuda se registra por lo que vale la última, no por
  // la cuota de siempre: el Mando Xbox, 59,99 € en cuotas de 15, se cobró 15 €
  // en la última, donde tocaban 14,99.
  const cuotasDe = (id: number): number[] =>
    transactions
      .listTransactions({ limit: 500 })
      .filter((row) => row.scheduledId === id)
      .map((row) => row.amount)
      .sort((a, b) => b - a)
  const vueltasDe = (id: number) =>
    scheduled.occurrencesInRange(day, addMonths(day, 4)).filter((row) => row.scheduledId === id)

  const deudaConTotal = scheduled.saveScheduled({
    type: 'expense',
    accountId: bank.id,
    categoryId: food.id,
    amount: 1500,
    note: 'Deuda con total fijo',
    freq: 'monthly',
    interval: 1,
    nextDate: addMonths(day, 1),
    endDate: addMonths(day, 2),
    autoPost: true,
    isDebt: true
  })
  scheduled.adjustDebt(deudaConTotal.id, { total: 2999 })
  equal(
    'el calendario enseña la última cuota por lo que falta para el total',
    vueltasDe(deudaConTotal.id).map((row) => row.amount).join(' '),
    '1500 1499'
  )
  check(
    'y Google la avisa con esa cifra',
    eventosDeseados(vueltasDe(deudaConTotal.id), day, 'Europe/Madrid')
      .find((e) => e.id === idDeEvento(deudaConTotal.id, addMonths(day, 2)))
      ?.summary.includes('14,99') === true
  )
  equal(
    'la previsión de Movimientos también',
    scheduled
      .projectUpcoming(day, addMonths(day, 4))
      .filter((row) => row.scheduledId === deudaConTotal.id)
      .map((row) => `${row.amount}/${row.amountInBase}`)
      .sort()
      .join(' '),
    '1499/-1499 1500/-1500'
  )
  scheduled.postNow(deudaConTotal.id)
  equal('la penúltima se registra con la cuota de siempre', cuotasDe(deudaConTotal.id).join(' '), '1500')
  const laUltimaMañana = scheduled.getScheduled(deudaConTotal.id)!
  equal(
    'y el aviso de la víspera de la última dice lo que vale la última',
    scheduled.importeDeLaVuelta(laUltimaMañana, laUltimaMañana.nextDate),
    1499
  )
  scheduled.postNow(deudaConTotal.id)
  equal('y la última, con lo que faltaba', cuotasDe(deudaConTotal.id).join(' '), '1500 1499')

  const deudaConUltima = scheduled.saveScheduled({
    type: 'expense',
    accountId: bank.id,
    categoryId: food.id,
    amount: 22837,
    note: 'Deuda con la última apuntada',
    freq: 'monthly',
    interval: 1,
    nextDate: addMonths(day, 1),
    // Con el fin a unos días de la última: la última sigue siendo la de la cadencia.
    endDate: addDays(addMonths(day, 2), 5),
    autoPost: true,
    isDebt: true
  })
  scheduled.adjustDebt(deudaConUltima.id, { lastAmount: 17649 })
  equal(
    'con la última apuntada, el calendario la enseña con esa',
    vueltasDe(deudaConUltima.id).map((row) => row.amount).join(' '),
    '22837 17649'
  )
  scheduled.postNow(deudaConUltima.id)
  scheduled.postNow(deudaConUltima.id)
  equal('y se registra con esa', cuotasDe(deudaConUltima.id).join(' '), '22837 17649')

  // Un total con entrada o intereses pagados por fuera no infla la última.
  const deudaConEntrada = scheduled.saveScheduled({
    type: 'expense',
    accountId: bank.id,
    categoryId: food.id,
    amount: 1500,
    note: 'Deuda con entrada',
    freq: 'monthly',
    interval: 1,
    nextDate: addMonths(day, 1),
    endDate: addMonths(day, 1),
    autoPost: true,
    isDebt: true
  })
  scheduled.adjustDebt(deudaConEntrada.id, { total: 9000 })
  scheduled.postNow(deudaConEntrada.id)
  equal('un total que no cuadra deja la cuota de siempre', cuotasDe(deudaConEntrada.id).join(' '), '1500')

  for (const plazo of [deudaConTotal, deudaConUltima, deudaConEntrada]) {
    transactions.deleteTransactions(
      transactions
        .listTransactions({ limit: 500 })
        .filter((row) => row.scheduledId === plazo.id)
        .map((row) => row.id)
    )
    scheduled.deleteScheduled(plazo.id)
  }

  // Finalizar no es pausar: la cuota se cierra con fecha y no vuelve sola.
  scheduled.finishScheduled(recurring.id, day)
  const finalizada = scheduled.getScheduled(recurring.id)!
  check('finalizar apaga la programación', finalizada.active === false)
  equal('y le pone fecha de fin', finalizada.endDate, day)
  equal(
    'una finalizada ya no se proyecta',
    scheduled.projectUpcoming(day, addMonths(day, 6)).filter((p) => p.scheduledId === recurring.id).length,
    0
  )
  equal('ni genera movimientos nuevos', scheduled.postDue(addMonths(day, 3)).created, 0)
  check('registra la última ejecución', refreshed.lastPosted != null)

  /*
   * Revivir una finalizada, que es lo que promete su lista.
   *
   * Aquí había dos fallos encadenados: guardar sin fecha de fin no le quitaba el
   * sello —se quedaba en Finalizadas sin generar nada, justo lo contrario de lo
   * que decía el aviso— y la lista enseñaba esa fecha que ya no estaba, con lo
   * que la pantalla entera se caía.
   */
  const base = {
    id: recurring.id,
    type: finalizada.type,
    name: finalizada.name,
    accountId: finalizada.accountId,
    categoryId: finalizada.categoryId,
    amount: finalizada.amount,
    freq: finalizada.freq,
    interval: finalizada.interval,
    nextDate: addMonths(day, 1),
    autoPost: true,
    active: false
  }
  // Editarla sin tocarle el fin la deja como estaba: el plan sigue agotado.
  scheduled.saveScheduled({ ...base, nextDate: addMonths(day, 1), endDate: day })
  equal('editar una terminada sin tocar el fin la deja terminada', scheduled.getScheduled(recurring.id)!.settledAt, day)

  const revivida = scheduled.saveScheduled({ ...base, endDate: null })
  equal('quitarle la fecha de fin le quita el sello', revivida.settledAt, null)
  check('y la vuelve a encender', revivida.active === true)
  equal('sin fecha de fin que enseñar', revivida.endDate, null)
  check(
    'y vuelve a la lista de vigentes',
    scheduled.listScheduled().filter((row) => row.id === recurring.id && row.settledAt == null).length === 1
  )
  check(
    'una vigente sí se proyecta otra vez',
    scheduled.projectUpcoming(day, addMonths(day, 6)).filter((p) => p.scheduledId === recurring.id).length > 0
  )
  scheduled.finishScheduled(recurring.id, day)

  /*
   * Y el botón de Reanudar, que es el mismo camino sin pasar por la ficha.
   *
   * La comprobación que importa es la última: una finalizada tiene la fecha de
   * fin en el pasado, así que encenderla sin quitársela la dejaba viva hasta el
   * primer repaso, que volvía a sellarla por agotada. Un botón que se deshace
   * solo a los cinco minutos no es un botón.
   */
  /*
   * Reanudar con fecha nueva.
   *
   * Sin ella, una deuda se queda sin plan que medir: pasa de «3 de 4 cuotas» a
   * «3 pagadas, sin total conocido». Se puede seguir dejando vacía —una
   * suscripción no tiene final—, pero ahora se pregunta.
   */
  const conFinal = addMonths(day, 6)
  scheduled.resumeScheduled(recurring.id, conFinal)
  equal('reanudar acepta una fecha de fin nueva', scheduled.getScheduled(recurring.id)!.endDate, conFinal)
  equal('y le quita el sello igual', scheduled.getScheduled(recurring.id)!.settledAt, null)
  check(
    'con final, vuelve a proyectarse hasta ahí',
    scheduled.projectUpcoming(day, addMonths(day, 12)).filter((p) => p.scheduledId === recurring.id).length > 0
  )

  // Una fecha anterior a la próxima cuota dejaría el plan agotado al nacer: el
  // primer repaso lo volvería a sellar y el botón parecería no hacer nada.
  scheduled.finishScheduled(recurring.id, day)
  let rechazo = ''
  try {
    scheduled.resumeScheduled(recurring.id, addMonths(day, -6))
  } catch (error) {
    rechazo = (error as Error).message
  }
  check('rechaza una fecha anterior a la próxima cuota', rechazo.includes('anterior a la próxima cuota'), rechazo)
  check('y no la reanuda a medias', scheduled.getScheduled(recurring.id)!.settledAt === day)

  scheduled.resumeScheduled(recurring.id)
  const reanudada = scheduled.getScheduled(recurring.id)!
  check('reanudar la enciende', reanudada.active === true)
  equal('le quita el sello', reanudada.settledAt, null)
  equal('y la fecha de fin, que la tenía pasada', reanudada.endDate, null)
  scheduled.postDue(addMonths(day, 1))
  equal(
    'sigue viva tras el repaso, sin volver a sellarse sola',
    scheduled.getScheduled(recurring.id)!.settledAt,
    null
  )
  scheduled.finishScheduled(recurring.id, day)

  /*
   * Corregir la categoría de un recibo la corrige en su programación.
   *
   * Duraba hasta el mes siguiente: el recibo volvía a entrar con la equivocada
   * porque la que manda es la de la ficha de Programados, y eso no lo dice
   * ninguna pantalla.
   */
  section('La categoría corregida viaja a la programación')
  const otra = categories.saveCategory({
    name: 'Categoría corregida', kind: 'expense', icon: 'tag', color: '#FF9F0A'
  })
  const conRecibo = scheduled.saveScheduled({
    type: 'expense', accountId: bank.id, categoryId: food.id, note: 'Recibo mal clasificado',
    amount: 1900, freq: 'monthly', interval: 1, nextDate: day, autoPost: true
  })
  scheduled.postDue(day)
  const recibo = transactions
    .listTransactions({ search: 'Recibo mal clasificado', limit: 5 })
    .find((row) => row.scheduledId === conRecibo.id)!
  equal('el recibo nace con la categoría de su programación', recibo.categoryId, food.id)

  transactions.saveTransaction({
    id: recibo.id,
    type: recibo.type,
    date: recibo.date,
    accountId: recibo.accountId,
    categoryId: otra.id,
    amount: recibo.amount,
    note: recibo.note
  })
  equal('corregirla en el movimiento la corrige', transactions.getTransaction(recibo.id)!.categoryId, otra.id)
  equal(
    'y también en la programación, para el mes que viene',
    scheduled.getScheduled(conRecibo.id)!.categoryId,
    otra.id
  )

  // Cambiar cualquier otra cosa no toca la programación: el importe de un mes
  // concreto es suyo y no dice nada de los que vienen.
  transactions.saveTransaction({
    id: recibo.id,
    type: recibo.type,
    date: recibo.date,
    accountId: recibo.accountId,
    categoryId: otra.id,
    amount: 2500,
    note: 'Recibo mal clasificado'
  })
  equal('cambiar el importe no toca la cuota de la programación', scheduled.getScheduled(conRecibo.id)!.amount, 1900)

  // Y un movimiento sinPrograma no tiene programación que corregir.
  const sinPrograma = transactions.saveTransaction({
    type: 'expense', date: day, accountId: bank.id, categoryId: food.id, amount: 300, note: 'Suelto'
  })
  transactions.saveTransaction({ ...sinPrograma, categoryId: otra.id })
  equal('un movimiento sin programación no arrastra nada', transactions.getTransaction(sinPrograma.id)!.categoryId, otra.id)

  transactions.deleteTransaction(recibo.id)
  transactions.deleteTransaction(sinPrograma.id)
  scheduled.deleteScheduled(conRecibo.id)
  categories.deleteCategory(otra.id)

  section('Una deuda desde su primer gasto')
  // Lo que hace el formulario de un movimiento cuando se marca «se repite»:
  // guarda el gasto y monta la programación con los mismos datos, con la
  // próxima una vuelta más allá. Sin esa programación, la deuda no existe para
  // la pestaña de Deudas por mucho que el gasto esté apuntado.
  const categoriaDeuda = categories.listCategories().find((item) => item.name === 'Deuda')!
  const primerPago = transactions.saveTransaction({
    type: 'expense',
    date: day,
    accountId: bank.id,
    categoryId: categoriaDeuda.id,
    amount: 5000,
    note: 'Sofá cama'
  })
  equal('el primer pago se apunta', transactions.getTransaction(primerPago.id)!.amount, 5000)
  check(
    'pero por sí solo no es una deuda',
    !scheduled.debtProgress(day).some((row) => row.title === 'Sofá cama')
  )

  const suRepeticion = scheduled.saveScheduled({
    type: 'expense',
    accountId: bank.id,
    categoryId: categoriaDeuda.id,
    amount: 5000,
    note: 'Sofá cama',
    freq: 'monthly',
    interval: 1,
    nextDate: nextOccurrence(day, 'monthly', 1),
    endDate: addMonths(day, 5),
    autoPost: true,
    isDebt: true
  })
  const laDeuda = scheduled.debtProgress(day).find((row) => row.title === 'Sofá cama')!
  check('con su repetición, ya sale en Deudas', laDeuda != null)
  equal('y cuenta el pago de hoy', laDeuda.paidCount, 1)
  equal('con las cinco que quedan', laDeuda.leftCount, 5)
  equal(
    'la próxima no es hoy, que hoy ya se ha pagado',
    scheduled.getScheduled(suRepeticion.id)!.nextDate,
    nextOccurrence(day, 'monthly', 1)
  )
  scheduled.deleteScheduled(suRepeticion.id)
  transactions.deleteTransactions([primerPago.id])

  section('Planes que se agotan')
  // Un pago anterior a la programación, por lo mismo que la cuota.
  transactions.saveTransaction({
    type: 'expense', date: day, accountId: bank.id,
    categoryId: categories.listCategories().find((category) => category.name === 'Deuda')?.id ?? food.id,
    amount: 1999, note: 'Kindle'
  })
  // Dos cuotas y se acabó: la fecha de fin cae justo en la segunda.
  const deuda = categories.listCategories().find((category) => category.name === 'Deuda')
  const plazos = scheduled.saveScheduled({
    type: 'expense', name: null, note: 'Kindle', accountId: bank.id,
    categoryId: deuda ? deuda.id : food.id,
    amount: 1999, freq: 'monthly', interval: 1,
    nextDate: addMonths(day, -1), endDate: day, autoPost: true, isDebt: true
  })
  // Es del plan y no de su categoría: así el portátil puede ir en Tecnología.
  check('la deuda sale por su propia marca, no por la categoría', plazos.isDebt)
  check(
    'y su categoría no sabe nada de deudas',
    scheduled.debtProgress(day).some((row) => row.scheduledId === plazos.id)
  )
  scheduled.postDue(day)
  const saldada = scheduled.getScheduled(plazos.id)!
  check('registra las cuotas del plan', saldada.lastPosted != null)
  check('al agotarse el plan se apaga sola', saldada.active === false)
  check('y queda sellada como terminada', saldada.settledAt != null, String(saldada.settledAt))

  const resumen = scheduled.debtSummary(plazos.id)
  // Tres y no dos: además de las dos cuotas que ha generado el plan, cuenta el
  // pago de 19,99 anterior a la programación —no el de 30,00, que no es una
  // cuota—. Es lo que se
  // busca: una deuda casi siempre viene de antes de apuntarla aquí, y esos pagos
  // son tan suyos como los que genera la aplicación.
  equal('el resumen cuenta también lo pagado antes de programarla', resumen.count, 3)
  equal('y suma lo que ha costado', resumen.total, 5997)
  // La devolución de «Kindle» no cuenta: devolver no es pagar.
  check(
    'una devolución de la misma nota no cuenta como pago',
    resumen.total === 5997,
    `sumó ${resumen.total}`
  )
  equal('sabe desde cuándo se pagaba', resumen.firstDate, addMonths(day, -1))

  // La pantalla de Deudas: lo que se ve de una deuda a plazos.
  const verDeuda = (): DebtProgress =>
    scheduled.debtProgress(day).find((row) => row.scheduledId === plazos.id)!
  const cerrada = verDeuda()
  equal('la deuda saldada no espera más cuotas', cerrada.leftCount, 0)
  equal('y su coste mensual pasa a cero', cerrada.monthlyCost, 0)

  // Lo que la aplicación no vio: cuotas pagadas antes del primer apunte, que se
  // dicen contándolas, no en euros.
  scheduled.adjustDebt(plazos.id, { paidCount: cerrada.paidCount + 2 })
  const conHistoria = verDeuda()
  equal('las cuotas de antes cuentan como pagadas', conHistoria.paidCount, cerrada.paidCount + 2)
  equal(
    'y suman su dinero, a cuota entera',
    conHistoria.paid,
    cerrada.paid + 2 * conHistoria.installment
  )
  scheduled.adjustDebt(plazos.id, { paidCount: 0 })
  equal('a cero, vuelven a contarse las que se ven', verDeuda().paidCount, cerrada.paidCount)

  // El total lo manda quien lo sabe: hay deudas con intereses o con entrada.
  scheduled.adjustDebt(plazos.id, { paidCount: 5, total: 30000 })
  const conTotal = verDeuda()
  equal('el total puesto a mano manda', conTotal.total, 30000)
  equal('y lo que falta sale de él', conTotal.left, 30000 - conTotal.paid)
  check(
    'el porcentaje va sobre ese total',
    Math.round(conTotal.percent!) === Math.round((conTotal.paid / 30000) * 100)
  )

  // Pagar de más no deja un pendiente negativo.
  scheduled.adjustDebt(plazos.id, { paidCount: 40, total: 30000 })
  equal('pagar de más no deja pendiente negativo', verDeuda().left, 0)
  scheduled.adjustDebt(plazos.id, {})

  // La última cuota, que casi nunca es entera: es lo que hace cuadrar el total
  // sin tener que escribirlo.
  const corta = scheduled.saveScheduled({
    type: 'expense',
    name: null,
    note: 'Sofá',
    accountId: bank.id,
    categoryId: deuda ? deuda.id : food.id,
    amount: 10000,
    freq: 'monthly',
    interval: 1,
    isDebt: true,
    nextDate: day,
    endDate: addMonths(day, 2),
    autoPost: false
  })
  const verCorta = (): DebtProgress =>
    scheduled.debtProgress(day).find((row) => row.scheduledId === corta.id)!
  equal('quedan las tres cuotas', verCorta().leftCount, 3)
  equal('y suman tres enteras', verCorta().left, 30000)
  scheduled.adjustDebt(corta.id, { lastAmount: 5000 })
  equal('con la última corta, lo que falta es menos', verCorta().left, 25000)
  equal('y el total cuadra sin escribirlo', verCorta().total, 25000)
  equal('la última cuota se recuerda', verCorta().lastInstallment, 5000)
  scheduled.adjustDebt(corta.id, { lastAmount: 0 })
  equal('a cero, vuelve a ser una cuota como las demás', verCorta().left, 30000)
  check('y deja de haber última corta', verCorta().lastInstallment === null)
  // Desde cuándo se paga: lo que se deduce es la fecha del apunte más antiguo, y
  // eso no llega a las cuotas que nadie apuntó.
  equal('sin decir nada, la fecha sale de los movimientos', verCorta().firstDate, null)
  scheduled.adjustDebt(corta.id, { startDate: '2024-03-15' })
  equal('la fecha puesta a mano manda', verCorta().firstDate, '2024-03-15')
  equal('y se recuerda como puesta a mano', verCorta().fixedStart, '2024-03-15')
  scheduled.adjustDebt(corta.id, { startDate: '' })
  check('vacía, vuelve a deducirse', verCorta().fixedStart === null)

  // De una vez: lo que se le devuelve a su hermano con la paga. No se repite,
  // así que ni tiene «cada cuánto» ni cuesta nada «al mes»; salía a «/año».
  const deHermano = scheduled.saveScheduled({
    type: 'expense', name: null, note: 'Switch', accountId: bank.id,
    categoryId: deuda ? deuda.id : food.id,
    amount: 20000, freq: 'once', interval: 1, isDebt: true,
    nextDate: addMonths(day, 1), endDate: null, autoPost: false
  })
  const verUnaVez = (): DebtProgress =>
    scheduled.debtProgress(day).find((row) => row.scheduledId === deHermano.id)!
  check('la de una vez se sabe de una vez', verUnaVez().once)
  equal('sin «cada cuánto»', verUnaVez().cadence, '')
  equal('no cuesta nada al mes', verUnaVez().monthlyCost, 0)
  equal('y queda una sola cuota', verUnaVez().leftCount, 1)
  equal('por todo su importe', verUnaVez().left, 20000)
  check('una mensual no es de una vez', !verCorta().once)
  equal('y sigue diciendo «mes»', verCorta().cadence, 'mes')

  // Cambiar cuotas: lo que queda dicho con números, y el fin lo pone la cuenta.
  // Es el caso de su hermano: los 200 € de una vez pasan a dos plazos de 100.
  const primerPlazo = addMonths(day, 1)
  scheduled.changeInstallments(deHermano.id, {
    count: 2, amount: 10000, nextDate: primerPlazo, freq: 'monthly'
  })
  equal('dos plazos son dos cuotas pendientes', verUnaVez().leftCount, 2)
  equal('que suman lo mismo', verUnaVez().left, 20000)
  check('y ya no es de una vez', !verUnaVez().once)
  equal('se repite al mes', verUnaVez().freq, 'monthly')
  equal('y acaba en la segunda, no un día después', verUnaVez().endDate, addMonths(primerPlazo, 1))
  scheduled.changeInstallments(deHermano.id, {
    count: 1, amount: 20000, nextDate: primerPlazo, freq: 'monthly'
  })
  check('con una sola vuelve a ser de una vez', verUnaVez().once)
  equal('y acaba el mismo día', verUnaVez().endDate, primerPlazo)

  // Lo de «Ajustar» que hablaba del plan de antes deja de contar.
  scheduled.adjustDebt(deHermano.id, { lastAmount: 5000, total: 99900 })
  scheduled.changeInstallments(deHermano.id, {
    count: 3, amount: 5000, nextDate: primerPlazo, freq: 'weekly'
  })
  check('la última corta se olvida', verUnaVez().lastInstallment === null)
  check('y el total puesto a mano también', verUnaVez().fixedTotal === null)
  equal('lo que falta sale de las cuotas nuevas', verUnaVez().left, 15000)
  equal('semanales, tres semanas', verUnaVez().endDate, addDays(primerPlazo, 14))

  // Una serie del 31 que pasa por febrero: la última tiene que ser la tercera.
  equal('el fin respeta el 31', ultimaCuota('2027-01-31', 'monthly', 3), '2027-03-31')

  // La previsión de Deudas: adelantar hasta una cuota, sin guardar nada.
  const deudaPrevista = { paidCount: 2, paid: 60, left: 115.5, leftCount: 4, installment: 30, lastInstallment: 25.5 }
  equal('prever dos cuotas', JSON.stringify(preverCuotas(deudaPrevista, 2)), JSON.stringify({ paidCount: 4, paid: 120, left: 55.5 }))
  equal('prever hasta la última descuenta la corta', JSON.stringify(preverCuotas(deudaPrevista, 4)), JSON.stringify({ paidCount: 6, paid: 175.5, left: 0 }))
  equal('no se prevén más de las que quedan', JSON.stringify(preverCuotas(deudaPrevista, 9)), JSON.stringify({ paidCount: 6, paid: 175.5, left: 0 }))
  equal('sin cuotas contadas no hay previsión', preverCuotas({ ...deudaPrevista, leftCount: null, left: null }, 1), null)
  equal('con total a mano, lo que queda no baja de cero', JSON.stringify(preverCuotas({ ...deudaPrevista, left: 40, lastInstallment: null }, 2)), JSON.stringify({ paidCount: 4, paid: 100, left: 0 }))
  // El caso del PC: total a mano de 3225,33, 787,27 pagados y 21 cuotas de 128,32 por delante.
  equal('lo pagado no pasa del total', JSON.stringify(preverCuotas({ paidCount: 5, paid: 787.27, left: 2438.06, leftCount: 21, installment: 128.32, lastInstallment: null }, 19)), JSON.stringify({ paidCount: 24, paid: 3225.33, left: 0 }))
  const fechasQuedan = ['2026-12-01', '2027-01-01', '2027-02-01', '2027-03-01']
  equal('en la primera, falta desde ella hasta la última', esperaPrevista(fechasQuedan, 1), 'faltan 3 meses')
  equal('en la penúltima, falta un mes aunque febrero tenga 28 días', esperaPrevista(fechasQuedan, 3), 'falta 1 mes')
  equal('en la última, no queda espera', esperaPrevista(fechasQuedan, 4), null)
  // El caso de 4Geeks: la penúltima el 05/02/2027 y la última el 05/03/2027.
  equal('del 5 de febrero al 5 de marzo, un mes', textoEspera('2027-02-05', '2027-03-05'), 'falta 1 mes')
  equal('del 31 de enero al 28 de febrero, un mes', textoEspera('2027-01-31', '2027-02-28'), 'falta 1 mes')
  equal('con menos de un mes, en días', textoEspera('2026-11-30', '2026-12-01'), 'falta 1 día')
  equal('veinte días son días', textoEspera('2027-02-05', '2027-02-25'), 'faltan 20 días')
  equal('un mes y medio redondea a dos', textoEspera('2026-12-01', '2027-01-17'), 'faltan 2 meses')
  equal('un mes y poco se queda en uno', textoEspera('2026-12-01', '2027-01-10'), 'falta 1 mes')
  equal('el PC hoy, 18 meses', textoEspera('2026-11-30', '2028-06-01'), 'faltan 18 meses')
  equal('lo pasado ya ha vencido', textoEspera('2026-12-02', '2026-12-01'), 'ya vencida')
  equal('y el mismo día también', textoEspera('2026-12-01', '2026-12-01'), 'ya vencida')
  equal('cruzar el cambio de hora no descuadra los días', textoEspera('2027-03-20', '2027-04-10'), 'faltan 21 días')
  equal('sin previsión, no hay espera prevista', esperaPrevista(fechasQuedan, 0), null)
  equal('sin fechas, tampoco', esperaPrevista(null, 1), null)
  equal('los céntimos no se descuadran', JSON.stringify(preverCuotas({ paidCount: 0, paid: 0, left: 0.3, leftCount: 3, installment: 0.1, lastInstallment: null }, 2)), JSON.stringify({ paidCount: 2, paid: 0.2, left: 0.1 }))
  scheduled.changeInstallments(deHermano.id, {
    count: 3, amount: 5000, nextDate: '2027-01-31', freq: 'monthly'
  })
  equal('y salen las tres', verUnaVez().leftCount, 3)

  const rechaza = (plan: Parameters<typeof scheduled.changeInstallments>[1]): boolean => {
    try {
      scheduled.changeInstallments(deHermano.id, plan)
      return false
    } catch {
      return true
    }
  }
  check('sin cuotas no vale', rechaza({ count: 0, amount: 5000, nextDate: primerPlazo, freq: 'monthly' }))
  check('ni con importe cero', rechaza({ count: 2, amount: 0, nextDate: primerPlazo, freq: 'monthly' }))
  check('ni sin fecha', rechaza({ count: 2, amount: 5000, nextDate: '', freq: 'monthly' }))
  check(
    'a una programada que no es deuda no se le cambian cuotas',
    (() => {
      try {
        scheduled.changeInstallments(corta.id + 100000, {
          count: 2, amount: 5000, nextDate: primerPlazo, freq: 'monthly'
        })
        return false
      } catch {
        return true
      }
    })()
  )
  scheduled.deleteScheduled(deHermano.id)

  // Quién cobra: viaja con la programación y se ve en la deuda.
  scheduled.saveScheduled({
    id: corta.id,
    type: 'expense',
    accountId: bank.id,
    categoryId: deuda ? deuda.id : food.id,
    amount: 10000,
    freq: 'monthly',
    interval: 1,
    isDebt: true,
    nextDate: day,
    endDate: addMonths(day, 2),
    autoPost: false,
    lender: 'sequra'
  })
  equal('quién cobra la deuda se guarda', verCorta().lender, 'sequra')
  equal('y se sabe de quién se habla', findLender(verCorta().lender)!.name, 'SeQura')
  check(
    'los logotipos van dentro del programa, sin pedir nada a Internet',
    LENDERS.every((item) => item.logo.startsWith('data:'))
  )

  // Las cuotas puestas a mano se suman a las que se ven, no las tapan: dicho
  // «llevo dos», la que entra hoy tiene que hacer tres. Guardando el total en vez
  // de la resta, la deuda se quedaba clavada donde la dejaste.
  scheduled.adjustDebt(corta.id, { paidCount: 2 })
  equal('las cuotas de antes se cuentan', verCorta().paidCount, 2)
  scheduled.postNow(corta.id)
  equal('y la cuota que entra hoy suma una más', verCorta().paidCount, 3)
  equal('con su dinero detrás', verCorta().paid, 30000)
  const generada = transactions.listTransactions({ limit: 500 }).filter((t) => t.scheduledId === corta.id)
  transactions.deleteTransactions(generada.map((t) => t.id))
  scheduled.adjustDebt(corta.id, {})

  scheduled.deleteScheduled(corta.id)

  // Pausar no es terminar: apaga, pero no sella.
  const pausable = scheduled.saveScheduled({
    type: 'expense', name: null, note: 'Gimnasio', accountId: bank.id, categoryId: food.id,
    amount: 3000, freq: 'monthly', interval: 1, nextDate: addMonths(day, 1), autoPost: true
  })
  scheduled.setScheduledActive(pausable.id, false)
  const pausada = scheduled.getScheduled(pausable.id)!
  check('pausar apaga la programación', pausada.active === false)
  equal('pero no la da por terminada', pausada.settledAt, null)

  // Reanudar una cerrada le quita el sello: vuelve a estar viva.
  scheduled.setScheduledActive(plazos.id, true)
  equal('reanudar borra el sello', scheduled.getScheduled(plazos.id)!.settledAt, null)
  scheduled.setScheduledActive(plazos.id, false)
  scheduled.finishScheduled(plazos.id, day)
  check('finalizar a mano sí sella', scheduled.getScheduled(plazos.id)!.settledAt === day)

  for (const id of [plazos.id, pausable.id]) scheduled.deleteScheduled(id)

  section('Devoluciones programadas')
  // El alquiler entero se cobra cada mes y la parte del otro entra detrás:
  // dos programadas distintas que tienen que acabar enlazadas solas.
  const alquiler = scheduled.saveScheduled({
    type: 'expense', name: 'Alquiler entero', accountId: bank.id, categoryId: subs.id,
    amount: 75300, freq: 'monthly', interval: 1, nextDate: addDays(day, -1), autoPost: true
  })
  const suParte = scheduled.saveScheduled({
    type: 'refund', name: 'Su parte', accountId: bank.id, categoryId: subs.id,
    amount: 37700, freq: 'monthly', interval: 1, nextDate: addDays(day, -1), autoPost: true,
    refundForScheduledId: alquiler.id
  })
  equal('la devolución recuerda de qué programada cuelga', scheduled.getScheduled(suParte.id)!.refundForScheduledId, alquiler.id)

  scheduled.postDue(day)
  const registrados = transactions.listTransactions({ from: addDays(day, -1), to: addDays(day, -1) })
  const gastoPuesto = registrados.find((item) => item.scheduledId === alquiler.id)!
  const devolucionPuesta = registrados.find((item) => item.scheduledId === suParte.id)!
  check('el movimiento sabe qué programada lo creó', gastoPuesto != null && devolucionPuesta != null)
  equal('la devolución se engancha sola al gasto de ese mes', devolucionPuesta.refundForId, gastoPuesto.id)
  equal(
    'y el gasto ya sabe lo que le han devuelto',
    transactions.getTransaction(gastoPuesto.id)!.refundedTotal,
    37700
  )

  // Sin enlace, la devolución programada sigue entrando suelta.
  const suelta = scheduled.saveScheduled({
    type: 'refund', name: 'Devolución suelta', accountId: bank.id, categoryId: subs.id,
    amount: 500, freq: 'monthly', interval: 1, nextDate: addDays(day, -1), autoPost: true
  })
  scheduled.postDue(day)
  const sueltaPuesta = transactions
    .listTransactions({ from: addDays(day, -1), to: addDays(day, -1) })
    .find((item) => item.scheduledId === suelta.id)!
  equal('una devolución programada sin enlazar entra suelta', sueltaPuesta.refundForId, null)

  for (const id of [alquiler.id, suParte.id, suelta.id]) scheduled.deleteScheduled(id)
  transactions.deleteTransactions(
    transactions
      .listTransactions({ from: addDays(day, -1), to: addDays(day, -1) })
      .filter((item) => item.categoryId === subs.id)
      .map((item) => item.id)
  )

  section('Avisos del día antes')
  const manana = addDays(day, 1)
  const luz = scheduled.saveScheduled({
    type: 'expense', name: 'Luz', accountId: bank.id, categoryId: food.id,
    amount: 6500, freq: 'monthly', interval: 1, nextDate: manana, autoPost: true
  })
  const callada = scheduled.saveScheduled({
    type: 'expense', name: 'Gimnasio callado', accountId: bank.id, categoryId: food.id,
    amount: 3000, freq: 'monthly', interval: 1, nextDate: manana, autoPost: true, remind: false
  })
  const pasado = scheduled.saveScheduled({
    type: 'expense', name: 'Seguro', accountId: bank.id, categoryId: food.id,
    amount: 12000, freq: 'monthly', interval: 1, nextDate: addDays(day, 2), autoPost: true
  })
  const avisables = scheduled.pendingReminders(manana)
  check('avisa de lo que vence mañana', avisables.some((row) => row.id === luz.id))
  check('no avisa de la que está callada', !avisables.some((row) => row.id === callada.id))
  check('ni de la que vence pasado mañana', !avisables.some((row) => row.id === pasado.id))
  check('las programaciones avisan salvo que se diga lo contrario', scheduled.getScheduled(luz.id)!.remind === true)
  check('y la callada lo recuerda', scheduled.getScheduled(callada.id)!.remind === false)

  scheduled.markReminded(luz.id, manana)
  check(
    'una vez avisada no vuelve a salir',
    !scheduled.pendingReminders(manana).some((row) => row.id === luz.id)
  )
  equal('la fecha avisada queda apuntada', scheduled.getScheduled(luz.id)!.remindedFor, manana)

  // Al mes siguiente vuelve a tocar: la marca es de una ocurrencia, no de la
  // programación entera.
  scheduled.saveScheduled({ ...luz, nextDate: addMonths(manana, 1) })
  check(
    'el mes siguiente vuelve a avisar',
    scheduled.pendingReminders(addMonths(manana, 1)).some((row) => row.id === luz.id)
  )

  scheduled.setScheduledActive(luz.id, false)
  check(
    'una pausada no avisa',
    !scheduled.pendingReminders(addMonths(manana, 1)).some((row) => row.id === luz.id)
  )
  for (const id of [luz.id, callada.id, pasado.id]) scheduled.deleteScheduled(id)

  /*
   * El sello de la enhorabuena.
   *
   * Una deuda saldada se celebra una sola vez: el repaso pasa cada media hora y
   * sin marca daría la enhorabuena en cada vuelta, para siempre.
   */
  section('La enhorabuena, una sola vez')
  const deudaSaldada = scheduled.saveScheduled({
    type: 'expense', accountId: bank.id, categoryId: food.id, note: 'Saldada',
    amount: 4000, freq: 'monthly', interval: 1, nextDate: day, endDate: day,
    autoPost: true, isDebt: true, lender: 'amazon'
  })
  scheduled.finishScheduled(deudaSaldada.id, day)
  check(
    'una deuda recién deudaSaldada espera su enhorabuena',
    scheduled.pendingSettlements().some((row) => row.id === deudaSaldada.id)
  )
  scheduled.markSettlementNotified(deudaSaldada.id)
  check(
    'y contada una vez, no vuelve a la cola',
    !scheduled.pendingSettlements().some((row) => row.id === deudaSaldada.id)
  )
  // Lo que se acaba sin ser deuda no se celebra: que termine una suscripción no
  // es una buena noticia, es que toca renovarla.
  const suscripcion = scheduled.saveScheduled({
    type: 'expense', accountId: bank.id, categoryId: food.id, note: 'Suscripción que acaba',
    amount: 999, freq: 'monthly', interval: 1, nextDate: day, endDate: day, autoPost: true
  })
  scheduled.finishScheduled(suscripcion.id, day)
  check(
    'lo que no es deuda no da enhorabuena',
    !scheduled.pendingSettlements().some((row) => row.id === suscripcion.id)
  )
  scheduled.deleteScheduled(deudaSaldada.id)
  scheduled.deleteScheduled(suscripcion.id)

  /*
   * El aviso de saldo bajo, con su pestillo.
   *
   * Sin pestillo, una cuenta por debajo del suelo avisaría cada media hora
   * hasta que la recargaras. Se arma al avisar y se desarma solo cuando el
   * saldo remonta, que es lo que permite que el siguiente bajón vuelva a avisar.
   */
  section('Saldo bajo')
  const vigilada = accounts.saveAccount({
    name: 'Vigilada', type: 'bank', currency: 'EUR', initialBalance: 10000,
    icon: 'bank', color: '#0A84FF', excludeFromTotal: false, lowBalanceThreshold: 5000
  })
  equal('el suelo se guarda', accounts.getAccount(vigilada.id)!.lowBalanceThreshold, 5000)
  check('y nace sin el aviso puesto', accounts.isLowBalanceWarned(vigilada.id) === false)

  const bajon = transactions.saveTransaction({
    type: 'expense', date: day, accountId: vigilada.id, categoryId: food.id, amount: 7000
  })
  const conPocoSaldo = accounts.listAccountsWithBalance().find((a) => a.id === vigilada.id)!
  check('el saldo cae por debajo del suelo', conPocoSaldo.balance < 5000, `${conPocoSaldo.balance}`)

  accounts.setLowBalanceWarned(vigilada.id, true)
  check('avisado una vez, queda armado', accounts.isLowBalanceWarned(vigilada.id))
  accounts.setLowBalanceWarned(vigilada.id, false)
  check('y se puede desarmar al remontar', accounts.isLowBalanceWarned(vigilada.id) === false)

  // Suelo en cero es no vigilar: sin esto, toda cuenta a cero avisaría siempre.
  const libre = accounts.saveAccount({
    name: 'Sin vigilar', type: 'cash', currency: 'EUR', initialBalance: 0,
    icon: 'wallet', color: '#8E8E93', excludeFromTotal: false
  })
  equal('sin suelo puesto, no se vigila', accounts.getAccount(libre.id)!.lowBalanceThreshold, 0)
  transactions.deleteTransaction(bajon.id)
  accounts.deleteAccount(vigilada.id)
  accounts.deleteAccount(libre.id)

  /* Lo que viene, para el resumen: por fecha y sin las pausadas. */
  section('Los próximos vencimientos')
  const vencePronto = scheduled.saveScheduled({
    type: 'expense', accountId: bank.id, categoryId: food.id, note: 'Pronto',
    amount: 1000, freq: 'monthly', interval: 1, nextDate: addDays(day, 1), autoPost: true
  })
  const venceTarde = scheduled.saveScheduled({
    type: 'expense', accountId: bank.id, categoryId: food.id, note: 'Tarde',
    amount: 1000, freq: 'monthly', interval: 1, nextDate: addDays(day, 20), autoPost: true
  })
  const dormida = scheduled.saveScheduled({
    type: 'expense', accountId: bank.id, categoryId: food.id, note: 'Dormida',
    amount: 1000, freq: 'monthly', interval: 1, nextDate: addDays(day, 2), autoPost: true, active: false
  })
  const proximos = scheduled.upcoming(10)
  const posPronto = proximos.findIndex((row) => row.id === vencePronto.id)
  const posTarde = proximos.findIndex((row) => row.id === venceTarde.id)
  check('los ordena por fecha', posPronto >= 0 && posTarde >= 0 && posPronto < posTarde, `${posPronto} vs ${posTarde}`)
  check('y deja fuera las pausadas', !proximos.some((row) => row.id === dormida.id))
  equal('respeta el tope que se le pida', scheduled.upcoming(1).length, 1)
  for (const id of [vencePronto.id, venceTarde.id, dormida.id]) scheduled.deleteScheduled(id)

  /*
   * Una programada que no puede entrar no puede llevarse por delante a las demás.
   *
   * El repaso metía todas dentro de una sola transacción, así que la primera que
   * reventaba deshacía también las que ya habían entrado bien. Un traspaso que
   * dejaría la hucha en números rojos —y la hucha no los admite— bastaba para
   * que ese día no se registrara nada: ni el alquiler, ni la nómina, ni las
   * cuotas. Y sin más rastro que un aviso.
   *
   * Cada una va ahora en la suya: la que falla se queda sin entrar y se cuenta
   * aparte, y las demás siguen su camino.
   */
  section('Una programada rota no arrastra a las otras')
  const huchaCerrada = accounts.saveAccount({
    name: 'Hucha cerrada', type: 'savings', currency: 'EUR', initialBalance: 1000,
    icon: 'piggy', color: '#AF52DE', excludeFromTotal: false
  })
  check('la hucha no admite números rojos', huchaCerrada.allowNegative === false)

  const imposible = scheduled.saveScheduled({
    type: 'expense', accountId: huchaCerrada.id, categoryId: food.id, note: 'No cabe',
    amount: 999999, freq: 'monthly', interval: 1, nextDate: day, autoPost: true
  })
  const buena = scheduled.saveScheduled({
    type: 'expense', accountId: bank.id, categoryId: food.id, note: 'Sí cabe',
    amount: 1500, freq: 'monthly', interval: 1, nextDate: day, autoPost: true
  })

  const resultado = scheduled.postDue(day)
  const entradas = transactions.listTransactions({ search: 'Sí cabe', limit: 10 })
  check('la buena entra igualmente', entradas.length === 1, `${entradas.length} movimientos`)
  equal('y se cuenta como registrada', resultado.created, 1)
  equal('la que no cabe se cuenta aparte', resultado.failed.length, 1)
  check(
    'diciendo cuál y por qué',
    resultado.failed[0]?.id === imposible.id && /números rojos/.test(resultado.failed[0]?.reason ?? ''),
    JSON.stringify(resultado.failed[0])
  )
  equal(
    'la rota no deja movimiento',
    transactions.listTransactions({ search: 'No cabe', limit: 10 }).length,
    0
  )
  equal(
    'ni mueve su próxima fecha',
    scheduled.getScheduled(imposible.id)!.nextDate,
    day
  )
  check(
    'y la buena sí avanza la suya',
    scheduled.getScheduled(buena.id)!.nextDate > day,
    scheduled.getScheduled(buena.id)!.nextDate
  )
  // Repetir el repaso no duplica la que ya entró ni deja de intentar la rota.
  const segundoRepaso = scheduled.postDue(day)
  equal('al repetir, la buena ya no vuelve a entrar', segundoRepaso.created, 0)
  equal('y la rota se sigue contando', segundoRepaso.failed.length, 1)
  equal(
    'sin duplicar la que entró',
    transactions.listTransactions({ search: 'Sí cabe', limit: 10 }).length,
    1
  )

  for (const fila of transactions.listTransactions({ search: 'Sí cabe', limit: 10 })) {
    transactions.deleteTransaction(fila.id)
  }
  scheduled.deleteScheduled(imposible.id)
  scheduled.deleteScheduled(buena.id)
  accounts.deleteAccount(huchaCerrada.id)

  section('Programadas proyectadas en la lista')
  const mensual = scheduled.saveScheduled({
    type: 'expense', name: 'Gimnasio', accountId: bank.id, categoryId: food.id,
    amount: 3990, freq: 'monthly', interval: 1, nextDate: addDays(day, 5), autoPost: false
  })
  const seisMeses = scheduled.projectUpcoming(day, addMonths(day, 6)).filter((p) => p.scheduledId === mensual.id)
  equal('proyecta una repetición por mes', seisMeses.length, 6)
  equal('la primera cae en su próxima fecha', seisMeses[seisMeses.length - 1].date, addDays(day, 5))
  check('solo la primera se puede registrar de un clic', seisMeses.filter((p) => p.isNext).length === 1)
  check('no escribe nada en la base', transactions.listTransactions({ from: addDays(day, 5), to: addDays(day, 5) }).length === 0)

  scheduled.saveScheduled({
    id: mensual.id, type: 'expense', name: 'Gimnasio', accountId: bank.id, categoryId: food.id,
    amount: 3990, freq: 'monthly', interval: 1, nextDate: addDays(day, 5),
    endDate: addMonths(day, 2), autoPost: false
  })
  equal(
    'respeta la fecha de fin',
    scheduled.projectUpcoming(day, addMonths(day, 6)).filter((p) => p.scheduledId === mensual.id).length,
    2
  )

  scheduled.setScheduledActive(mensual.id, false)
  equal(
    'una programada en pausa no se proyecta',
    scheduled.projectUpcoming(day, addMonths(day, 6)).filter((p) => p.scheduledId === mensual.id).length,
    0
  )
  scheduled.deleteScheduled(mensual.id)

  // Solo de entrada: lo que sale de BONK sale en PDF, y de eso se encarga el
  // informe de más abajo. Exportar a CSV se retiró con la 2.12.0.
  section('Importación de CSV')
  const importPath = join(dir, 'import.csv')
  writeFileSync(
    importPath,
    ['Fecha;Tipo;Cuenta;Categoría;Importe;Beneficiario;Etiquetas',
     '18/08/2026;Gasto;Cartera;Alimentación;-12,30;Panadería;pan',
     '2026-08-17;Ingreso;Banco;Nómina;1500,00;Empresa;',
     'fecha-mala;Gasto;Cartera;Alimentación;10,00;;'].join('\r\n'),
    'utf8'
  )
  const result = csv.importCsv(importPath)
  equal('importa las filas válidas', result.imported, 2)
  equal('descarta las filas ilegibles', result.skipped, 1)
  check('explica por qué descarta', result.errors[0].includes('fecha'), result.errors[0])
  // La importación ya no rellena beneficiario ni etiquetas: la aplicación solo
  // maneja notas, y guardar campos que nadie enseña sería guardar datos ciegos.
  // La fila del archivo traía «Empresa» como beneficiario y «pan» como etiqueta.
  const importedRow = transactions.listTransactions({ minAmount: 150000, maxAmount: 150000 })[0]
  check(
    'no rellena campos que la aplicación ya no enseña',
    importedRow != null && !importedRow.payee && importedRow.tags.length === 0
  )
  check('reutiliza las cuentas existentes por nombre', result.createdAccounts.length === 0)

  /*
   * El tramo de importe de Movimientos, con un solo extremo puesto: «más de
   * 70 €» sin saber cuánto exactamente. Los extremos entran, y se compara el
   * importe sin signo, que es como se guarda.
   */
  const desde70 = transactions.listTransactions({ minAmount: 7000 })
  check(
    'con solo el mínimo, trae lo de ese importe o más',
    desde70.length > 0 && desde70.every((row) => row.amount >= 7000),
    desde70.map((row) => row.amount).join(', ')
  )
  check(
    'el mínimo entra en el tramo',
    transactions.listTransactions({ minAmount: 150000 }).some((row) => row.id === importedRow?.id)
  )
  const hasta1230 = transactions.listTransactions({ maxAmount: 1230 })
  check(
    'con solo el máximo, trae lo de ese importe o menos, y el máximo entra',
    hasta1230.every((row) => row.amount <= 1230) && hasta1230.some((row) => row.amount === 1230),
    hasta1230.map((row) => row.amount).join(', ')
  )
  equal(
    'los totales cuentan el mismo tramo que la lista',
    transactions.totalsForFilter({ minAmount: 7000 }).count,
    transactions.countTransactions({ minAmount: 7000 })
  )

  /*
   * «Concepto» es como llaman a esta columna los extractos de los bancos de
   * aquí, y no estaba en la lista: la cabecera entraba sin reconocer y los
   * movimientos se importaban con el título en blanco, sin decir nada. Un
   * extracto del banco perdía justo lo único que explica cada apunte.
   */
  const conceptoPath = join(dir, 'concepto.csv')
  writeFileSync(
    conceptoPath,
    ['Fecha;Tipo;Cuenta;Categoría;Importe;Concepto',
     '2026-08-16;Gasto;Cartera;Alimentación;-8,40;Compra del súper'].join('\r\n'),
    'utf8'
  )
  equal('importa la fila con «Concepto»', csv.importCsv(conceptoPath).imported, 1)
  const porConcepto = transactions.listTransactions({ search: 'Compra del súper' })
  equal('y el concepto llega al título', porConcepto.length, 1)
  equal('con su texto entero', porConcepto[0]?.note, 'Compra del súper')

  /*
   * Reimportar el mismo archivo no duplica nada.
   *
   * Bajar el extracto del mes y volver a pasarlo dejaba el mes entero por
   * duplicado, sin decir una palabra. Ahora se comparan huellas —día, cuenta,
   * tipo, importe y título— contra lo que ya hay.
   *
   * Y se cuentan, no se marcan: dos cafés iguales el mismo día son dos cafés.
   * Ese es el caso que separa una detección útil de una que borra datos buenos.
   */
  section('Importar dos veces no duplica')
  const dosVecesPath = join(dir, 'dos-veces.csv')
  writeFileSync(
    dosVecesPath,
    ['Fecha;Tipo;Cuenta;Categoría;Importe;Concepto',
     '2026-08-10;Gasto;Cartera;Alimentación;-5,00;Extracto uno',
     '2026-08-10;Gasto;Cartera;Alimentación;-7,00;Extracto dos'].join('\r\n'),
    'utf8'
  )
  const primera = csv.importCsv(dosVecesPath)
  equal('la primera vez entran las dos', primera.imported, 2)
  equal('y ninguna es duplicada', primera.duplicates, 0)

  const segunda = csv.importCsv(dosVecesPath)
  equal('la segunda no entra ninguna', segunda.imported, 0)
  equal('y las dos se marcan como ya apuntadas', segunda.duplicates, 2)
  equal(
    'en la base sigue habiendo una de cada',
    transactions.listTransactions({ search: 'Extracto uno' }).length,
    1
  )

  // Repetidos de verdad: dos cafés iguales el mismo día son dos cafés.
  const cafesPath = join(dir, 'cafes.csv')
  writeFileSync(
    cafesPath,
    ['Fecha;Tipo;Cuenta;Categoría;Importe;Concepto',
     '2026-08-11;Gasto;Cartera;Alimentación;-1,50;Café',
     '2026-08-11;Gasto;Cartera;Alimentación;-1,50;Café'].join('\r\n'),
    'utf8'
  )
  equal('dos filas idénticas nuevas entran las dos', csv.importCsv(cafesPath).imported, 2)
  equal(
    'y quedan las dos apuntadas',
    transactions.listTransactions({ search: 'Café' }).filter((t) => t.date === '2026-08-11').length,
    2
  )
  const otroCafe = csv.importCsv(cafesPath)
  equal('reimportarlas no añade ninguna', otroCafe.imported, 0)
  equal('y las cuenta como las dos que ya estaban', otroCafe.duplicates, 2)

  // Un archivo con tres contra dos ya apuntadas mete solo la que falta.
  const tresCafesPath = join(dir, 'tres-cafes.csv')
  writeFileSync(
    tresCafesPath,
    ['Fecha;Tipo;Cuenta;Categoría;Importe;Concepto',
     '2026-08-11;Gasto;Cartera;Alimentación;-1,50;Café',
     '2026-08-11;Gasto;Cartera;Alimentación;-1,50;Café',
     '2026-08-11;Gasto;Cartera;Alimentación;-1,50;Café'].join('\r\n'),
    'utf8'
  )
  const tercero = csv.importCsv(tresCafesPath)
  equal('de tres iguales con dos ya apuntadas, entra una', tercero.imported, 1)
  equal('y las otras dos se saltan', tercero.duplicates, 2)

  // Y si de verdad lo quieres repetido, se puede pedir.
  const forzado = csv.importCsv(dosVecesPath, { allowDuplicates: true })
  equal('pidiéndolo, entra igualmente', forzado.imported, 2)
  equal('y entonces no cuenta duplicados', forzado.duplicates, 0)

  // Cambiar el importe lo convierte en otro movimiento, no en un duplicado.
  const distintoPath = join(dir, 'distinto.csv')
  writeFileSync(
    distintoPath,
    ['Fecha;Tipo;Cuenta;Categoría;Importe;Concepto',
     '2026-08-10;Gasto;Cartera;Alimentación;-5,01;Extracto uno'].join('\r\n'),
    'utf8'
  )
  const distinto = csv.importCsv(distintoPath)
  equal('un céntimo de diferencia ya no es el mismo apunte', distinto.imported, 1)
  equal('y no se marca como duplicado', distinto.duplicates, 0)

  /*
   * La vista previa: lo que se enseña antes de importar nada.
   *
   * Detrás de un diálogo de Windows en la aplicación, así que aquí es donde se
   * puede comprobar. Adivina el separador porque cada banco usa el suyo.
   */
  const previa = csv.previewCsv(conceptoPath)
  equal('adivina el punto y coma', previa.delimiter, ';')
  equal('lee las cabeceras', previa.headers.length, 6)
  equal('y cuenta las filas sin la cabecera', previa.total, 1)
  const comaPath = join(dir, 'comas.csv')
  writeFileSync(comaPath, ['fecha,tipo,cuenta,importe', '2026-08-14,Gasto,Cartera,-1,00'].join('\r\n'), 'utf8')
  equal('y adivina la coma cuando toca', csv.previewCsv(comaPath).delimiter, ',')
  let vacioAviso = ''
  try {
    const vacioPath = join(dir, 'vacio.csv')
    writeFileSync(vacioPath, '', 'utf8')
    csv.previewCsv(vacioPath)
  } catch (error) {
    vacioAviso = (error as Error).message
  }
  check('y avisa si el archivo está vacío', vacioAviso.includes('vacío'), vacioAviso)

  // Lo mismo con «Título», que es como lo llama esta aplicación.
  const tituloPath = join(dir, 'titulo.csv')
  writeFileSync(
    tituloPath,
    ['Fecha;Tipo;Cuenta;Categoría;Importe;Título',
     '2026-08-15;Gasto;Cartera;Alimentación;-3,20;Café de la mañana'].join('\r\n'),
    'utf8'
  )
  csv.importCsv(tituloPath)
  equal(
    'y «Título» también',
    transactions.listTransactions({ search: 'Café de la mañana' })[0]?.note,
    'Café de la mañana'
  )

  section('Cuentas que no admiten números rojos')
  const hucha = accounts.saveAccount({
    name: 'Hucha', type: 'savings', currency: 'EUR', initialBalance: 10000,
    icon: 'piggy', color: '#AF52DE', excludeFromTotal: false
  })
  check('el ahorro nace con el candado puesto', hucha.allowNegative === false)
  check(
    'la tarjeta nace sin candado',
    accounts.saveAccount({
      name: 'Tarjeta', type: 'card', currency: 'EUR', initialBalance: 0,
      icon: 'card', color: '#FF9500', excludeFromTotal: false
    }).allowNegative === true
  )

  transactions.saveTransaction({ type: 'expense', date: day, accountId: hucha.id, amount: 4000 })
  equal('deja gastar lo que hay', accounts.listAccountsWithBalance().find((a) => a.id === hucha.id)!.balance, 6000)

  let overdraft = false
  try {
    transactions.saveTransaction({ type: 'expense', date: day, accountId: hucha.id, amount: 9000 })
  } catch (error) {
    overdraft = String((error as Error).message).includes('números rojos')
  }
  check('rechaza sacar más de lo que hay', overdraft)
  equal('y no deja rastro del intento', accounts.listAccountsWithBalance().find((a) => a.id === hucha.id)!.balance, 6000)

  // Un gasto con fecha antigua puede hundir el saldo a mitad del recorrido
  // aunque el saldo de hoy siga siendo positivo: por eso se mira el mínimo.
  let backdated = false
  try {
    transactions.saveTransaction({ type: 'income', date: day, accountId: hucha.id, amount: 50000 })
    transactions.saveTransaction({ type: 'expense', date: addMonths(day, -1), accountId: hucha.id, amount: 20000 })
  } catch {
    backdated = true
  }
  check('rechaza el gasto retroactivo que la hundiría en su día', backdated)

  let transferOut = false
  try {
    transactions.saveTransaction({
      type: 'transfer', date: day, accountId: hucha.id, toAccountId: bank.id, amount: 999999
    })
  } catch {
    transferOut = true
  }
  check('también vigila los traspasos que salen', transferOut)

  let lowering = false
  try {
    accounts.saveAccount({
      id: hucha.id, name: 'Hucha', type: 'savings', currency: 'EUR', initialBalance: 0,
      icon: 'piggy', color: '#AF52DE', excludeFromTotal: false
    })
  } catch {
    lowering = true
  }
  check('impide bajar el saldo de partida por debajo de lo posible', lowering)

  const permissive = accounts.saveAccount({
    id: hucha.id, name: 'Hucha', type: 'savings', currency: 'EUR', initialBalance: 10000,
    icon: 'piggy', color: '#AF52DE', excludeFromTotal: false, allowNegative: true
  })
  check('se puede levantar el candado a mano', permissive.allowNegative === true)
  transactions.saveTransaction({ type: 'expense', date: day, accountId: hucha.id, amount: 900000 })
  check(
    'y entonces sí admite el descubierto',
    accounts.listAccountsWithBalance().find((a) => a.id === hucha.id)!.balance < 0
  )

  accounts.deleteAccount(hucha.id)

  const span = reports.transactionsSpan()!
  check('el histórico sabe cuándo empieza y cuándo acaba', span != null)
  check(
    'y va de la primera fecha a la última',
    span.from <= span.to &&
      transactions.listTransactions({ limit: 500 }).every((row) => row.date >= span.from && row.date <= span.to)
  )

  section('Dinero apartado para un hito')
  // El reparto automático sirve mientras no tengas criterio propio. En cuanto lo
  // tienes, manda lo que hayas apartado: la prueba de fuego es que el hito de
  // fecha más cercana —el que cobra primero— no pueda llevarse lo del otro.
  const alcancia2 = accounts.saveAccount({
    name: 'Alcancía doble',
    type: 'savings',
    currency: 'EUR',
    initialBalance: 0,
    icon: 'piggy',
    color: '#34C759',
    excludeFromTotal: false
  })
  const pronto = goals.saveGoal({
    name: 'Lo de pronto',
    accountId: alcancia2.id,
    targetAmount: 1000,
    targetDate: addDays(day, 30),
    icon: 'piggy',
    color: '#34C759'
  })
  const tarde = goals.saveGoal({
    name: 'Lo de más tarde',
    accountId: alcancia2.id,
    targetAmount: 1000,
    targetDate: addDays(day, 300),
    icon: 'piggy',
    color: '#34C759'
  })

  // Mil euros que entran en la hucha sin repartir: no son de ningún plan.
  const suelto = transactions.saveTransaction({
    type: 'transfer',
    date: day,
    accountId: bank.id,
    toAccountId: alcancia2.id,
    amount: 1000
  })
  const reparto = (id: number): number => goals.goalProgress().find((g) => g.id === id)!.saved
  equal('el dinero suelto no se lo lleva nadie', reparto(pronto.id), 0)
  equal('ni siquiera el de fecha más cercana', reparto(tarde.id), 0)

  // Los mismos mil, repartidos a mano para el lejano.
  goals.setGoalReserves([{ id: tarde.id, amount: 1000 }])
  equal('lo reservado es suyo', reparto(tarde.id), 1000)
  equal('aunque el otro venza antes', reparto(pronto.id), 0)

  // Lo que entra después sigue sin dueño hasta que se reparta.
  const extra = transactions.saveTransaction({
    type: 'transfer',
    date: day,
    accountId: bank.id,
    toAccountId: alcancia2.id,
    amount: 500
  })
  equal('lo nuevo no se reparte solo', reparto(pronto.id), 0)
  equal('sin tocar lo ya reservado', reparto(tarde.id), 1000)

  // Reservar más de lo que el plan necesita no le da de más: se queda en su meta
  // y el resto sigue siendo ahorro libre.
  goals.setGoalReserves([{ id: tarde.id, amount: 1500 }])
  equal('un plan no recibe más de su meta', reparto(tarde.id), 1000)
  equal('y el sobrante no se le cuela a otro', reparto(pronto.id), 0)

  // Un gasto normal no lleva hito por mucho que se lo pidan.
  const gastoConHito = transactions.saveTransaction({
    type: 'expense',
    date: day,
    accountId: bank.id,
    amount: 100,
    goalId: tarde.id
  })
  equal('un gasto no puede apartarse para un hito', transactions.getTransaction(gastoConHito.id)!.goalId, null)

  // Un ingreso que cae derecho en la hucha sí: es la paga extra que entra sin
  // pasar por el banco, y hasta ahora había que apuntarla y repartirla aparte.
  const ingresoConHito = transactions.saveTransaction({
    type: 'income',
    date: day,
    accountId: alcancia2.id,
    amount: 400,
    goalId: tarde.id
  })
  equal('un ingreso a la hucha sí se aparta', transactions.getTransaction(ingresoConHito.id)!.goalId, tarde.id)
  equal('y sube la reserva del plan', goals.getGoal(tarde.id)!.reserved, 1400)
  transactions.deleteTransactions([ingresoConHito.id])
  equal('borrarlo la deja como estaba', goals.getGoal(tarde.id)!.reserved, 1000)
  // Y lo mismo, pero repartiendo a mano desde Ahorro: la reserva vive en el hito,
  // así que se puede recolocar sin tocar ningún movimiento.
  goals.setGoalReserves([
    { id: pronto.id, amount: 500 },
    { id: tarde.id, amount: 1000 }
  ])
  equal('repartir a mano manda sobre la fecha', reparto(tarde.id), 1000)

  // Reservar no crea dinero ni infla el plan: por encima de la meta se recorta al
  // guardar, no solo al enseñarlo.
  goals.setGoalReserves([{ id: tarde.id, amount: tarde.targetAmount + 50000 }])
  equal(
    'la reserva no pasa de la meta',
    goals.listGoals().find((item) => item.id === tarde.id)!.reserved,
    tarde.targetAmount
  )
  goals.setGoalReserves([{ id: tarde.id, amount: 1000 }])
  equal('y al cercano le queda lo suyo', reparto(pronto.id), 500)

  // Borrar el traspaso que sostenía una reserva se la lleva con él.
  const conDueno = transactions.saveTransaction({
    type: 'transfer',
    date: day,
    accountId: bank.id,
    toAccountId: alcancia2.id,
    amount: 300,
    goalId: tarde.id
  })
  equal('apartar al traspasar suma a la reserva', goals.getGoal(tarde.id)!.reserved, 1300)
  transactions.deleteTransactions([conDueno.id])
  equal('y borrarlo la deshace', goals.getGoal(tarde.id)!.reserved, 1000)

  // Cambiar el hito de un traspaso mueve la reserva entera, no la duplica.
  const cambiante = transactions.saveTransaction({
    type: 'transfer',
    date: day,
    accountId: bank.id,
    toAccountId: alcancia2.id,
    amount: 300,
    goalId: tarde.id
  })
  transactions.saveTransaction({
    id: cambiante.id,
    type: 'transfer',
    date: day,
    accountId: bank.id,
    toAccountId: alcancia2.id,
    amount: 300,
    goalId: pronto.id
  })
  equal('cambiar de hito se lleva la reserva', goals.getGoal(tarde.id)!.reserved, 1000)
  equal('y la deja en el nuevo', goals.getGoal(pronto.id)!.reserved, 800)
  transactions.deleteTransactions([cambiante.id])

  transactions.deleteTransactions([gastoConHito.id, extra.id, suelto.id])
  goals.deleteGoal(pronto.id)
  goals.deleteGoal(tarde.id)
  accounts.deleteAccount(alcancia2.id)

  section('Hitos alcanzados')
  // Llegar a la meta se celebra una sola vez. El repaso de fondo pasa cada media
  // hora, así que sin marca la enhorabuena se repetiría mientras el dinero
  // siguiera en la hucha, que es justo lo que se quiere que pase.
  // En una cuenta propia y vacía: el saldo de una hucha se reparte entre los
  // hitos que apuntan a ella, y aquí interesa medir uno solo.
  const alcancia = accounts.saveAccount({
    name: 'Alcancía',
    type: 'savings',
    currency: 'EUR',
    initialBalance: 0,
    icon: 'piggy',
    color: '#34C759',
    excludeFromTotal: false
  })
  const meta = goals.saveGoal({
    name: 'Un teclado',
    accountId: alcancia.id,
    targetAmount: 1000,
    icon: 'piggy',
    color: '#34C759'
  })
  const alcanzado = (): boolean => goals.pendingGoals().some((row) => row.id === meta.id)
  check('un plan sin saldo todavía no se celebra', !alcanzado())

  transactions.saveTransaction({
    type: 'income',
    date: day,
    accountId: alcancia.id,
    amount: 1000
  })
  // El dinero dentro de la hucha no basta: hasta que no se le reparte, no es suyo.
  check('el dinero suelto no dispara nada', !alcanzado())
  goals.setGoalReserves([{ id: meta.id, amount: 1000 }])
  check('el plan alcanzado se celebra', alcanzado())
  const celebrado = goals.pendingGoals().find((row) => row.id === meta.id)!
  equal('con su título', celebrado.title, 'Un teclado')
  equal('y lo juntado es la meta', celebrado.total, 1000)
  goals.markGoalReached(meta.id)
  check('y no se repite mientras el dinero siga ahí', !alcanzado())

  // Sacar el dinero deshace el hito, y volver a juntarlo vuelve a costar lo
  // mismo: la marca dice «ya celebrado mientras siga ahí», no «para siempre».
  const fuga = transactions.saveTransaction({
    type: 'expense',
    date: day,
    accountId: alcancia.id,
    amount: 400
  })
  check('sacar el dinero desarma la enhorabuena', !alcanzado())
  equal(
    'y la marca queda quitada de verdad',
    (getDb().prepare('SELECT reached_notified AS n FROM goals WHERE id = ?').get(meta.id) as { n: number }).n,
    0
  )
  transactions.saveTransaction({
    type: 'income',
    date: day,
    accountId: alcancia.id,
    amount: 400
  })
  // El dinero vuelve, pero la reserva no resucita sola: al sacarlo se recortó, y
  // repartirlo otra vez es una decisión que toma quien lo reparte.
  check('reponer el dinero no lo devuelve al plan', !alcanzado())
  goals.setGoalReserves([{ id: meta.id, amount: 1000 }])
  check('volver a repartirlo vuelve a celebrarse', alcanzado())
  goals.markGoalReached(meta.id)
  transactions.deleteTransactions([fuga.id])

  // Y borrar los movimientos que lo sostenían hace lo mismo que sacar el dinero:
  // deja de estar ahí, se mire por donde se mire.
  transactions.deleteTransactions(
    transactions.listTransactions({ limit: 500, accountIds: [alcancia.id] }).map((row) => row.id)
  )
  check('borrar los movimientos desarma la enhorabuena', !alcanzado())
  transactions.saveTransaction({
    type: 'income',
    date: day,
    accountId: alcancia.id,
    amount: 1000
  })
  goals.setGoalReserves([{ id: meta.id, amount: 1000 }])
  check('y al reponerlos y repartirlos vuelve a saltar', alcanzado())
  goals.markGoalReached(meta.id)

  // El que se da por conseguido a mano no necesita fuegos artificiales: ya se ha
  // celebrado en ese mismo gesto.
  const aMano = goals.saveGoal({
    name: 'Un ratón',
    accountId: alcancia.id,
    targetAmount: 500,
    icon: 'piggy',
    color: '#34C759'
  })
  goals.setGoalAchieved(aMano.id, true)
  check(
    'sellarlo a mano no dispara la enhorabuena',
    !goals.pendingGoals().some((row) => row.id === aMano.id)
  )
  goals.deleteGoal(aMano.id)
  goals.deleteGoal(meta.id)
  accounts.deleteAccount(alcancia.id)

  section('La cuenta principal, una sola')
  /*
   * La marca vive en la cuenta y dice una cosa: con qué cuenta abre Movimientos.
   * Fue una por tipo, y con dos marcadas quién abría lo decidía el orden de los
   * tipos, que no lo eligió nadie.
   */
  check('al principio ninguna es principal', accounts.listAccounts().every((a) => !a.isPrimary))
  accounts.setPrimaryAccount(bank.id, true)
  equal('la del banco queda marcada', accounts.primaryAccount()!.id, bank.id)

  // Y marcar otra, sea del tipo que sea, le quita la marca a la anterior.
  accounts.setPrimaryAccount(cash.id, true)
  equal('marcar otra de otro tipo pasa la marca', accounts.primaryAccount()!.id, cash.id)
  check('y la anterior deja de serlo', !accounts.getAccount(bank.id)!.isPrimary)
  equal(
    'nunca hay más de una marcada',
    accounts.listAccounts(true).filter((a) => a.isPrimary).length,
    1
  )

  const otroBanco = accounts.saveAccount({
    name: 'Segundo banco', type: 'bank', currency: 'EUR', initialBalance: 0,
    icon: 'bank', color: '#0A84FF', excludeFromTotal: false
  })
  accounts.setPrimaryAccount(otroBanco.id, true)
  equal('poner una quita la que hubiera', accounts.primaryAccount()!.id, otroBanco.id)
  equal(
    'y sigue habiendo una sola',
    accounts.listAccounts(true).filter((a) => a.isPrimary).length,
    1
  )
  accounts.deleteAccount(otroBanco.id)
  accounts.setPrimaryAccount(bank.id, true)

  // Y sale la primera en todas partes: el orden se decide en un solo sitio y lo
  // heredan la pestaña Cuentas, los desplegables y las pastillas de Movimientos,
  // que es de donde sale con qué cuenta abre.
  equal('la principal encabeza la lista', accounts.listAccounts()[0].id, bank.id)
  equal('y es la preferida', accounts.preferredAccount()!.id, bank.id)
  equal('el saldo llega en el mismo orden', accounts.listAccountsWithBalance()[0].id, bank.id)

  accounts.saveAccount({
    id: cash.id, name: cash.name, type: cash.type, currency: cash.currency,
    initialBalance: cash.initialBalance, icon: cash.icon, color: cash.color,
    excludeFromTotal: false, archived: true
  })
  check('archivarla la deja de principal', !accounts.getAccount(cash.id)!.isPrimary)

  // Se desarchiva para no alterar el resto de comprobaciones.
  accounts.saveAccount({
    id: cash.id, name: cash.name, type: cash.type, currency: cash.currency,
    initialBalance: cash.initialBalance, icon: cash.icon, color: cash.color,
    excludeFromTotal: false, archived: false
  })

  section('Borrado en cascada')
  const before = transactions.countTransactions({})
  const bankBefore = accounts.listAccountsWithBalance().find((account) => account.id === bank.id)!.balance
  const doomed = transactions.saveTransaction({ type: 'expense', date: day, accountId: dollars.id, amount: 500 })
  check('el movimiento se guarda', transactions.getTransaction(doomed.id) != null)

  accounts.setPrimaryAccount(dollars.id, true)
  accounts.deleteAccount(dollars.id)
  check('borrarla se lleva su marca', accounts.primaryAccount('bank')?.id !== dollars.id)
  equal('borrar la cuenta se lleva sus propios movimientos', transactions.countTransactions({}), before)
  equal(
    'el saldo de la cuenta superviviente no cambia al borrar la otra',
    accounts.listAccountsWithBalance().find((account) => account.id === bank.id)!.balance,
    bankBefore
  )
  check(
    'el traspaso hacia la cuenta borrada se degrada a gasto',
    transactions.listTransactions({ accountIds: [bank.id] }).some(
      (row) => row.type === 'expense' && row.amount === 10000
    )
  )

  const orphan = categories.listCategories().find((category) => category.name === 'Alimentación')!
  const victim = transactions.listTransactions({ categoryIds: [orphan.id], limit: 1 })[0]
  check('había movimientos en esa categoría', victim != null)
  categories.deleteCategory(orphan.id)
  check(
    'borrar la categoría deja los movimientos sin categoría',
    transactions.getTransaction(victim.id)?.categoryId === null
  )

  // Y desde ahí se pueden encontrar: «Sin categoría» no sale en la lista de
  // categorías porque no es una, así que sin este filtro solo aparecían de uno en
  // uno al pasar la lista entera.
  const huerfanos = transactions.listTransactions({ uncategorized: true })
  check(
    'el filtro «sin categoría» los encuentra',
    huerfanos.length > 0 && huerfanos.every((row) => row.categoryId == null),
    `devolvió ${huerfanos.length}`
  )

  // El buscador también entiende cifras: buscar «9,17» saca lo que costó eso, que
  // muchas veces es lo único que se recuerda de un gasto.
  const conImporte = transactions.saveTransaction({
    type: 'expense',
    date: day,
    accountId: transactions.listTransactions({ limit: 1 })[0].accountId,
    amount: 917,
    note: 'Sin nada que buscar por texto'
  })
  const porImporte = transactions.listTransactions({ search: '9,17' })
  check(
    'busca por el importe escrito con coma',
    porImporte.some((row) => row.id === conImporte.id),
    `devolvió ${porImporte.length}`
  )
  check(
    'y con punto, que es el mismo importe',
    transactions.listTransactions({ search: '9.17' }).some((row) => row.id === conImporte.id)
  )
  check(
    'un importe que no existe no devuelve nada',
    transactions.listTransactions({ search: '9,18' }).every((row) => row.id !== conImporte.id)
  )

  /*
   * Y va estrechando mientras se escribe, igual que con los nombres.
   *
   * Buscaba por igualdad, así que hasta no escribir «9,17» entero no salía nada
   * y el buscador parecía roto a media palabra.
   */
  check(
    'con la primera cifra ya aparece',
    transactions.listTransactions({ search: '9' }).some((row) => row.id === conImporte.id)
  )
  check(
    'y con la coma puesta también',
    transactions.listTransactions({ search: '9,1' }).some((row) => row.id === conImporte.id)
  )
  check(
    'los decimales cuentan como parte del importe',
    transactions.listTransactions({ search: ',17' }).some((row) => row.id === conImporte.id)
  )
  /*
   * La coma no se salta: buscar «91» son noventa y un euros, no los 9,17 €.
   * Sin esto, comparar contra el número guardado en céntimos —917— haría que
   * cualquier trozo de cifra trajera importes que no se le parecen.
   */
  check(
    'la coma separa: «91» no trae los 9,17 €',
    transactions.listTransactions({ search: '91' }).every((row) => row.id !== conImporte.id)
  )
  // Un importe de más de mil se busca sin el punto de los millares, que nadie
  // lo escribe al teclear una cifra de memoria.
  const conMillares = transactions.saveTransaction({
    type: 'expense',
    date: day,
    accountId: transactions.listTransactions({ limit: 1 })[0].accountId,
    amount: 123400,
    note: 'Tampoco hay texto aquí'
  })
  check(
    'un importe con millares se busca sin el punto',
    transactions.listTransactions({ search: '1234' }).some((row) => row.id === conMillares.id)
  )
  transactions.deleteTransactions([conMillares.id])
  // Y sigue buscando texto, que es lo que hacía antes.
  check(
    'el texto sigue encontrándose',
    transactions.listTransactions({ search: 'nada que buscar' }).some((row) => row.id === conImporte.id)
  )
  transactions.deleteTransactions([conImporte.id])
  check(
    'y no cuela los traspasos, que nunca la llevan',
    huerfanos.every((row) => row.type !== 'transfer')
  )
  // Pedir una categoría y además los huérfanos trae las dos cosas, no la
  // intersección, que sería siempre vacía.
  const conCategoria = transactions.listTransactions({ limit: 500 }).find((row) => row.categoryId != null)!
  const mezcla = transactions.listTransactions({
    categoryIds: [conCategoria.categoryId!],
    uncategorized: true
  })
  // — Buscar por el nombre del tipo —
  /*
   * «reembolso» tiene que traer las devoluciones.
   *
   * En la lista, lo que dice que algo es una devolución es una etiqueta que pone
   * «Reembolso», y quien la ve la escribe en el buscador esperando que sirva.
   */
  const devoluciones = transactions.listTransactions({ search: 'reembolso', limit: 500 })
  check('«reembolso» trae devoluciones', devoluciones.length > 0, `${devoluciones.length}`)
  check(
    'y solo lo que de verdad lo es, o lo dice en su texto',
    devoluciones.every(
      (row) =>
        row.type === 'refund' ||
        /reembolso/i.test(`${row.note ?? ''} ${row.payee ?? ''} ${row.categoryName ?? ''} ${row.accountName}`)
    )
  )
  const todasLasDevoluciones = transactions.listTransactions({ types: ['refund'], limit: 500 })
  check(
    'las trae todas',
    todasLasDevoluciones.every((row) => devoluciones.some((item) => item.id === row.id)),
    `${todasLasDevoluciones.length} devoluciones`
  )
  check(
    'y por el principio de la palabra basta',
    transactions.listTransactions({ search: 'reem', limit: 500 }).length >= todasLasDevoluciones.length
  )
  const traspasos = transactions.listTransactions({ types: ['transfer'], limit: 500 })
  check(
    '«traspaso» trae los traspasos',
    traspasos.length === 0 ||
      transactions
        .listTransactions({ search: 'traspaso', limit: 500 })
        .filter((row) => row.type === 'transfer').length === traspasos.length
  )
  /*
   * Con una o dos letras, el tipo no cuenta.
   *
   * «traspaso» lleva una «a» dentro: buscando «a» saldría de golpe todo lo que
   * se ha movido entre cuentas, que no es lo que nadie está buscando al teclear
   * la primera letra de algo.
   */
  const mudo = transactions.saveTransaction({
    type: 'transfer',
    date: day,
    accountId: bank.id,
    toAccountId: cash.id,
    amount: 111,
    note: 'zzz'
  })
  const encuentra = (texto: string): boolean =>
    transactions.listTransactions({ search: texto, limit: 500 }).some((row) => row.id === mudo.id)
  check('con tres letras, «tra» lo encuentra por su tipo', encuentra('tra'))
  check('con dos no, que «tr» todavía no es una palabra', !encuentra('tr'))
  check('y con una menos todavía', !encuentra('t'))
  transactions.deleteTransactions([mudo.id])

  check(
    'junto a una categoría, suma en vez de restar',
    mezcla.length > huerfanos.length &&
      mezcla.some((row) => row.categoryId === conCategoria.categoryId) &&
      mezcla.some((row) => row.categoryId == null)
  )

  section('Lo que todavía no ha pasado se programa')
  // Alimentación se ha ido con el borrado en cascada de aquí arriba.
  const categoriaViva = categories.listCategories().find((row) => row.kind === 'expense')!
  equal('«una vez» no tiene siguiente, así que se va al día de después',
    nextOccurrence(day, 'once', 1), addDays(day, 1))

  const saldoPrevio = accounts.listAccountsWithBalance().find((row) => row.id === bank.id)!.balance
  const dentroDeUnaSemana = addDays(day, 7)

  const seguroCoche = scheduled.scheduleFromTransaction({
    type: 'expense',
    date: dentroDeUnaSemana,
    accountId: bank.id,
    categoryId: categoriaViva.id,
    amount: 4250,
    note: 'Seguro del coche'
  })
  equal('nace de una vez', seguroCoche.freq, 'once')
  equal('el día que se puso es el suyo, no el de la vuelta siguiente', seguroCoche.nextDate, dentroDeUnaSemana)
  equal('y se acota a ese mismo día', seguroCoche.endDate, dentroDeUnaSemana)
  equal(
    'el saldo no se entera hasta que llegue',
    accounts.listAccountsWithBalance().find((row) => row.id === bank.id)!.balance,
    saldoPrevio
  )
  equal(
    'la lista de lo que viene la enseña una sola vez',
    scheduled.projectUpcoming(day, addDays(day, 400)).filter((row) => row.scheduledId === seguroCoche.id)
      .length,
    1
  )

  // El día llega: se registra sola, descuenta y se sella. Nada de repetirse.
  const repaso = scheduled.postDue(dentroDeUnaSemana)
  check('el día que toca, entra', repaso.created >= 1)
  equal(
    'ahora sí baja el saldo',
    accounts.listAccountsWithBalance().find((row) => row.id === bank.id)!.balance,
    saldoPrevio - 4250
  )
  const yaPasado = scheduled.getScheduled(seguroCoche.id)!
  check('y queda apagada', !yaPasado.active)
  check('sellada, que es lo que la manda a Finalizadas', yaPasado.settledAt != null)
  equal(
    'y no vuelve por segunda vez',
    scheduled.postDue(addDays(day, 400)).created,
    0
  )

  // Mover al futuro uno que ya existía: se muda, no se copia.
  const yaApuntado = transactions.saveTransaction({
    type: 'expense',
    date: day,
    accountId: bank.id,
    categoryId: categoriaViva.id,
    amount: 900,
    note: 'Entradas'
  })
  const mudado = scheduled.scheduleFromTransaction({
    id: yaApuntado.id,
    type: 'expense',
    date: dentroDeUnaSemana,
    accountId: bank.id,
    categoryId: categoriaViva.id,
    amount: 900,
    note: 'Entradas'
  })
  check('el movimiento de partida se va con ella', transactions.getTransaction(yaApuntado.id) == null)
  equal('y lo que queda es la programada', mudado.note, 'Entradas')
  scheduled.deleteScheduled(mudado.id)

  // Marcado como cíclico, la cadencia manda y empieza ese mismo día.
  const ciclica = scheduled.scheduleFromTransaction({
    type: 'expense',
    date: dentroDeUnaSemana,
    accountId: bank.id,
    categoryId: categoriaViva.id,
    amount: 1500,
    note: 'Gimnasio',
    cadencia: { freq: 'monthly', interval: 1, endDate: null }
  })
  equal('la cíclica conserva su cadencia', ciclica.freq, 'monthly')
  equal('empieza el día que se puso', ciclica.nextDate, dentroDeUnaSemana)
  equal('y esa no se acota a nada', ciclica.endDate, null)
  scheduled.deleteScheduled(ciclica.id)

  let sePudo = true
  try {
    scheduled.scheduleFromTransaction({
      type: 'expense',
      date: day,
      accountId: bank.id,
      categoryId: categoriaViva.id,
      amount: 100
    })
  } catch {
    sePudo = false
  }
  check('lo de hoy no se programa: hoy ya está pasando', !sePudo)

  /*
   * El mes entero del calendario: lo que cayó y lo que falta.
   *
   * Es la parte que se equivoca en silencio. Una programada creada a mitad de
   * mes no puede inventarse vueltas de antes de existir, y una que ya generó lo
   * suyo tiene que salir hecha y no vencida.
   */
  section('El mes entero de las programadas')

  const mesPasado = addMonths(today(), -1)
  const arranque = startOfMonth(mesPasado)

  // Nace el día 10 del mes pasado y ya ha generado esa vuelta.
  const reciboMensual = scheduled.saveScheduled({
    type: 'expense',
    note: 'Recibo del mes',
    accountId: bank.id,
    categoryId: categoriaViva.id,
    amount: 2500,
    freq: 'monthly',
    interval: 1,
    nextDate: addMonths(addDays(arranque, 9), 1),
    autoPost: false,
    remind: false
  })

  /*
   * Y nació antes de esa vuelta.
   *
   * El suelo del paso atrás es el día en que se creó la programación: antes de
   * existir no generaba nada. Aquí se retrasa a mano porque la de la prueba
   * acaba de nacer, y sin esto su vuelta del mes pasado quedaría —con razón—
   * por debajo del suelo.
   */
  getDb()
    .prepare('UPDATE scheduled SET created_at = ? WHERE id = ?')
    .run(`${addDays(arranque, -5)}T00:00:00.000Z`, reciboMensual.id)

  const delMes = scheduled.occurrencesInRange(arranque, endOfMonth(mesPasado))
  const suyas = delMes.filter((row) => row.scheduledId === reciboMensual.id)
  equal('la vuelta del mes pasado sale aunque su próxima fecha sea de este', suyas.length, 1)
  equal('y cae el día que le tocaba', suyas[0]?.date, addDays(arranque, 9))

  /*
   * Sin registrar y con la fecha pasada, es una vencida: la programada dice que
   * ese dinero se movió y no hay movimiento que lo respalde.
   */
  equal('sin movimiento detrás, sale vencida', suyas[0]?.status, 'missed')

  // Y hacia atrás no se inventa nada: antes de existir no generaba.
  const antesDeNacer = scheduled.occurrencesInRange(
    startOfMonth(addMonths(mesPasado, -6)),
    endOfMonth(addMonths(mesPasado, -6))
  ).filter((row) => row.scheduledId === reciboMensual.id)
  equal('medio año antes no había nada que generar', antesDeNacer.length, 0)

  // Con su movimiento apuntado, la misma vuelta pasa a hecha y se lleva su id.
  const suPago = transactions.saveTransaction({
    type: 'expense',
    date: addDays(arranque, 9),
    accountId: bank.id,
    categoryId: categoriaViva.id,
    amount: 2500,
    scheduledId: reciboMensual.id
  })
  const yaHecha = scheduled
    .occurrencesInRange(arranque, endOfMonth(mesPasado))
    .find((row) => row.scheduledId === reciboMensual.id)
  equal('con su movimiento detrás, sale hecha', yaHecha?.status, 'done')
  equal('y se trae de qué movimiento viene', yaHecha?.transactionId, suPago.id)

  // Lo que aún no ha llegado no es ni hecho ni vencido.
  const proximo = addMonths(today(), 1)
  const porVenir = scheduled
    .occurrencesInRange(startOfMonth(proximo), endOfMonth(proximo))
    .find((row) => row.scheduledId === reciboMensual.id)
  equal('lo del mes que viene está por llegar', porVenir?.status, 'pending')

  check('un rango del revés no devuelve nada', scheduled.occurrencesInRange('2026-09-30', '2026-09-01').length === 0)

  transactions.deleteTransaction(suPago.id)
  scheduled.deleteScheduled(reciboMensual.id)

  /*
   * Un movimiento antiguo que empieza a repetirse.
   *
   * Lo que se toca aquí es delicado: el movimiento ya está apuntado y el saldo
   * ya lo lleva dentro, así que la operación no puede ni duplicarlo ni volver a
   * cobrarlo. Lo único que nace es el plan de lo que viene detrás.
   */
  section('Lo que ya pasó empieza a repetirse')

  const saldoDeLaSerie = accounts.listAccountsWithBalance().find((a) => a.id === bank.id)!.balance
  const viejo = transactions.saveTransaction({
    type: 'expense',
    date: addMonths(today(), -8),
    accountId: bank.id,
    categoryId: categoriaViva.id,
    amount: 1999,
    note: 'Revista'
  })

  const serie = scheduled.repeatTransaction({
    transactionId: viejo.id,
    freq: 'monthly',
    interval: 1
  })

  /*
   * De un recibo de hace ocho meses marcado como mensual, la próxima vuelta es
   * la del mes que viene: no ocho meses atrás, ni el mes siguiente a aquel.
   */
  check('la próxima vuelta cae por delante de hoy', serie.nextDate > today(), serie.nextDate)
  // Con su ancla, igual que la cuenta que echa `repeatTransaction`: de un
  // recibo del 31, las vueltas siguen siendo del 31.
  const anclaVieja = anclaDeCadencia(viejo.date, null)
  let esperada = nextOccurrence(viejo.date, 'monthly', 1, anclaVieja)
  while (esperada <= today()) esperada = nextOccurrence(esperada, 'monthly', 1, anclaVieja)
  equal('y es la que toca por cadencia, contando desde su día', serie.nextDate, esperada)
  equal('se lleva el importe del movimiento', serie.amount, 1999)
  equal('y su concepto', serie.note, 'Revista')
  equal('y su cuenta', serie.accountId, bank.id)

  // El movimiento sigue donde estaba, con su fecha y su importe.
  const sigueAhi = transactions.getTransaction(viejo.id)
  check('el movimiento no se borra: ya había pasado', sigueAhi != null)
  equal('ni le cambia la fecha', sigueAhi?.date, addMonths(today(), -8))
  equal('queda enganchado a la serie', sigueAhi?.scheduledId, serie.id)

  // Y el saldo no se mueve: no se ha apuntado nada nuevo.
  const saldoTrasLaSerie = accounts.listAccountsWithBalance().find((a) => a.id === bank.id)!.balance
  equal('el saldo solo baja por el movimiento, no por programarlo', saldoTrasLaSerie, saldoDeLaSerie - 1999)

  // La serie da por dada aquella vuelta, así que el repaso no la repite.
  equal('la serie anota que aquel día ya lo dio', serie.lastPosted, addMonths(today(), -8))

  // Y en el calendario aquella vuelta sale como hecha, no como vencida.
  const suMes = addMonths(today(), -8)
  const enElCalendario = scheduled
    .occurrencesInRange(startOfMonth(suMes), endOfMonth(suMes))
    .find((row) => row.scheduledId === serie.id)
  equal('y el calendario la enseña hecha', enElCalendario?.status, 'done')
  equal('con su movimiento detrás', enElCalendario?.transactionId, viejo.id)

  // Dos veces no: ya se repite.
  let dosVeces = true
  try {
    scheduled.repeatTransaction({ transactionId: viejo.id, freq: 'monthly', interval: 1 })
  } catch {
    dosVeces = false
  }
  check('lo que ya viene de una programación no se programa otra vez', !dosVeces)

  // Y «una vez» no es una repetición.
  let unaVez = true
  const sueltoDeDosMeses = transactions.saveTransaction({
    type: 'expense',
    date: addMonths(today(), -2),
    accountId: bank.id,
    categoryId: categoriaViva.id,
    amount: 500
  })
  try {
    scheduled.repeatTransaction({ transactionId: sueltoDeDosMeses.id, freq: 'once', interval: 1 })
  } catch {
    unaVez = false
  }
  check('«una vez» no vale para algo que tiene que repetirse', !unaVez)

  // Con un final ya pasado no queda nada que programar.
  let conFinalPasado = true
  try {
    scheduled.repeatTransaction({
      transactionId: sueltoDeDosMeses.id,
      freq: 'monthly',
      interval: 1,
      endDate: addDays(today(), -1)
    })
  } catch {
    conFinalPasado = false
  }
  check('con el final ya pasado no queda ninguna vuelta', !conFinalPasado)

  /*
   * Y la fecha se puede poner a mano.
   *
   * Es lo que pide una paga extra: se cobra en junio y en diciembre, y la
   * cuenta desde el movimiento no acierta con el día. Puesta, manda tal cual
   * sin que nadie la avance.
   */
  const pagaExtra = transactions.saveTransaction({
    type: 'income',
    date: addMonths(today(), -3),
    accountId: bank.id,
    categoryId: null,
    amount: 90000,
    note: 'Paga extra'
  })
  const elegida = addDays(today(), 45)
  const semestral = scheduled.repeatTransaction({
    transactionId: pagaExtra.id,
    freq: 'monthly',
    interval: 6,
    nextDate: elegida
  })
  equal('la fecha puesta a mano se respeta tal cual', semestral.nextDate, elegida)
  equal('y la cadencia semestral se guarda', semestral.interval, 6)
  equal('con su unidad', semestral.freq, 'monthly')

  // Pero no vale una que ya pasó: eso ya está apuntado.
  const otroMas = transactions.saveTransaction({
    type: 'expense',
    date: addMonths(today(), -1),
    accountId: bank.id,
    categoryId: categoriaViva.id,
    amount: 700
  })
  let fechaPasada = true
  try {
    scheduled.repeatTransaction({
      transactionId: otroMas.id,
      freq: 'monthly',
      interval: 1,
      nextDate: addDays(today(), -3)
    })
  } catch {
    fechaPasada = false
  }
  check('una primera vuelta ya pasada no se acepta', !fechaPasada)

  transactions.deleteTransaction(otroMas.id)
  transactions.deleteTransaction(pagaExtra.id)
  scheduled.deleteScheduled(semestral.id)

  section('Ahorro automático por categoría')

  const categoriaIngreso = categories.listCategories().find((row) => row.kind === 'income')!
  const huchaRegla = accounts.saveAccount({
    name: 'Hucha de la regla',
    type: 'savings',
    currency: 'EUR',
    initialBalance: 0,
    icon: 'piggy',
    color: '#34C759',
    excludeFromTotal: false
  })
  const otraHucha = accounts.saveAccount({
    name: 'La otra hucha',
    type: 'savings',
    currency: 'EUR',
    initialBalance: 0,
    icon: 'piggy',
    color: '#34C759',
    excludeFromTotal: false
  })
  const planRegla = goals.saveGoal({
    name: 'Plan de la regla',
    accountId: huchaRegla.id,
    targetAmount: 500000,
    targetDate: null,
    icon: 'piggy',
    color: '#34C759'
  })

  /*
   * La regla vive en la categoría de ingreso: se dice una vez y vale para todo
   * lo que entre por ahí, venga de una programada o escrito a mano.
   */
  const conPorciento = categories.saveCategory({
    name: 'Sueldo al diez',
    kind: 'income',
    icon: 'salary',
    color: '#34C759',
    savePercent: 10,
    saveAccountId: huchaRegla.id,
    saveGoalId: planRegla.id
  })
  equal('la regla se guarda en la categoría', conPorciento.savePercent, 10)
  equal('con su hucha', conPorciento.saveAccountId, huchaRegla.id)
  equal('y su plan', conPorciento.saveGoalId, planRegla.id)
  check('y sin cifra fija, que es la otra forma', conPorciento.saveAmount == null)

  const saldoHucha = (id: number): number =>
    accounts.listAccountsWithBalance().find((a) => a.id === id)!.balance

  // Un ingreso a mano de esa categoría aparta solo, sin marcar nada.
  const nomina = transactions.saveTransaction({
    type: 'income',
    date: today(),
    accountId: bank.id,
    categoryId: conPorciento.id,
    amount: 141122
  })
  // El diez por ciento de 1411,22 son 141,12, al céntimo y sin redondear a euros.
  equal('aparta lo que diga su categoría', saldoHucha(huchaRegla.id), 14112)
  equal('y lo apunta en el plan', goals.getGoal(planRegla.id)!.reserved, 14112)

  // El traspaso cuelga del ingreso: es lo que la lista usa para anidarlo.
  const suTraspaso = transactions
    .listTransactions({ accountIds: [huchaRegla.id] })
    .find((row) => row.type === 'transfer')
  equal('el traspaso sabe de qué ingreso salió', suTraspaso?.savedFromId, nomina.id)

  // Editar el ingreso no vuelve a apartar: se apartó al crearlo.
  transactions.saveTransaction({
    id: nomina.id,
    type: 'income',
    date: today(),
    accountId: bank.id,
    categoryId: conPorciento.id,
    amount: 141122
  })
  equal('editarlo no lo aparta dos veces', saldoHucha(huchaRegla.id), 14112)

  /*
   * Y borrar el ingreso se lleva su ahorro por delante, con la reserva incluida.
   * El traspaso lo borra la base en cascada; la reserva del plan hay que
   * deshacerla a mano, que es una columna y no una fila.
   */
  transactions.deleteTransaction(nomina.id)
  equal('borrar el ingreso se lleva su traspaso', saldoHucha(huchaRegla.id), 0)
  equal('y el plan suelta lo reservado', goals.getGoal(planRegla.id)!.reserved, 0)

  // La otra forma de decirlo: una cifra fija.
  const conCifra = categories.saveCategory({
    name: 'Sueldo a cien',
    kind: 'income',
    icon: 'salary',
    color: '#34C759',
    saveAmount: 10000,
    saveAccountId: huchaRegla.id
  })
  equal('la cifra fija se guarda', conCifra.saveAmount, 10000)
  check('y entonces no hay porcentaje', conCifra.savePercent == null)

  const conCien = transactions.saveTransaction({
    type: 'income',
    date: today(),
    accountId: bank.id,
    categoryId: conCifra.id,
    amount: 20000
  })
  equal('aparta la cifra, no un porcentaje', saldoHucha(huchaRegla.id), 10000)
  transactions.deleteTransaction(conCien.id)

  // Una cifra fija no puede apartar más de lo que ha entrado.
  const ingresoCorto = transactions.saveTransaction({
    type: 'income',
    date: today(),
    accountId: bank.id,
    categoryId: conCifra.id,
    amount: 5000
  })
  equal('de un ingreso corto se aparta lo que hay', saldoHucha(huchaRegla.id), 5000)
  transactions.deleteTransaction(ingresoCorto.id)

  // «Esta vez no»: la regla se queda puesta pero este ingreso no aparta nada.
  const sinApartar = transactions.saveTransaction({
    type: 'income',
    date: today(),
    accountId: bank.id,
    categoryId: conPorciento.id,
    amount: 100000,
    apartarEn: false
  })
  equal('esta vez no aparta nada', saldoHucha(huchaRegla.id), 0)
  check('y la regla sigue puesta', categories.listCategories().find((c) => c.id === conPorciento.id)!.savePercent === 10)
  transactions.deleteTransaction(sinApartar.id)

  // Y se puede mandar a otra hucha solo por esta vez.
  const aLaOtra = transactions.saveTransaction({
    type: 'income',
    date: today(),
    accountId: bank.id,
    categoryId: conPorciento.id,
    amount: 100000,
    apartarEn: otraHucha.id
  })
  equal('va a la hucha elegida', saldoHucha(otraHucha.id), 10000)
  equal('y no a la de la regla', saldoHucha(huchaRegla.id), 0)
  // Sin plan: el de la primera hucha no pinta nada en la segunda.
  equal('sin plan, que era de la otra', goals.getGoal(planRegla.id)!.reserved, 0)
  transactions.deleteTransaction(aLaOtra.id)

  // Un gasto no aparta, por mucho que se pida sobre su categoría.
  const gastoConRegla = categories.saveCategory({
    name: 'Gasto con regla',
    kind: 'expense',
    icon: 'cart',
    color: '#FF3B30',
    savePercent: 10,
    saveAccountId: huchaRegla.id
  })
  check('una categoría de gasto no guarda regla', gastoConRegla.savePercent == null)

  // Sin hucha no hay regla que valga, aunque se mande el porcentaje.
  const sinHucha = categories.saveCategory({
    name: 'Sueldo sin hucha',
    kind: 'income',
    icon: 'salary',
    color: '#34C759',
    savePercent: 25
  })
  check('un porcentaje sin hucha no es una regla', sinHucha.savePercent == null)

  /*
   * Y lo mismo cuando el ingreso entra solo, desde una programada: la regla es
   * de la categoría, así que la programada no tiene que saber nada.
   */
  const nominaProgramada = scheduled.saveScheduled({
    name: 'Nómina de la regla',
    type: 'income',
    accountId: bank.id,
    categoryId: conPorciento.id,
    amount: 141122,
    freq: 'monthly',
    interval: 1,
    nextDate: today(),
    autoPost: true
  })
  const repasoDeLaRegla = scheduled.postDue()
  equal('la programada también aparta', saldoHucha(huchaRegla.id), 14112)
  const avisoDelAhorro = repasoDeLaRegla.apartados.find((row) => row.title === 'Nómina de la regla')
  check('el repaso lo cuenta para poder avisar', avisoDelAhorro != null)
  equal('con lo apartado', avisoDelAhorro?.amount, 14112)
  equal('y la divisa de la cuenta', avisoDelAhorro?.currency, 'EUR')

  /*
   * Y lo que está por venir se enseña acompañado: la nómina del mes que viene
   * trae pegado el ahorro que va a apartar al registrarse. La regla no está en
   * la tabla de programadas —es de la categoría—, así que la previsión se lo
   * saltaba y enseñaba un movimiento donde iba a haber dos.
   */
  const previstas = scheduled.projectUpcoming(today(), addMonths(today(), 2))
  const ahorroDeLaNomina = previstas.find(
    (row) => row.savedFromScheduledId === nominaProgramada.id
  )
  check('la nómina prevista trae su ahorro', ahorroDeLaNomina != null)
  equal('con lo que apartaría la regla', ahorroDeLaNomina?.amount, 14112)
  equal('a la hucha de la regla', ahorroDeLaNomina?.toAccountId, huchaRegla.id)
  equal('y cuelga de su ingreso', ahorroDeLaNomina?.scheduledId, nominaProgramada.id)
  check('no se registra por su cuenta', ahorroDeLaNomina?.isNext === false)
  equal('y no mueve el patrimonio', ahorroDeLaNomina?.amountInBase, 0)

  // La lista de programadas y su calendario no lo enseñan: ahí solo va lo que
  // está en la tabla, y el ahorro es una regla de la categoría.
  const vueltasDeHoy = scheduled.occurrencesInRange(today(), today())
  check(
    'el calendario de programadas no lo enseña',
    !vueltasDeHoy.some((row) => row.savedFromScheduledId != null)
  )

  scheduled.deleteScheduled(nominaProgramada.id)
  accounts.deleteAccount(huchaRegla.id)
  accounts.deleteAccount(otraHucha.id)


  section('Presupuestos de gasto')

  // La cuenta pelada, sin base de datos delante.
  equal('medio presupuesto es el 50 %', porcentajeDePresupuesto(3000, 6000), 50)
  equal('pasarse se dice con más de cien', porcentajeDePresupuesto(9000, 6000), 150)
  equal('sin presupuesto no hay porcentaje', porcentajeDePresupuesto(3000, 0), 0)
  // Devuelto más de lo gastado: el presupuesto está sin tocar, no al -20 %.
  equal('lo devuelto de más no baja de cero', porcentajeDePresupuesto(-1200, 6000), 0)
  // La barra se pinta de rojo en la misma raya en la que salta el aviso: una
  // sola cifra para las dos cosas, para que no puedan discrepar.
  equal('la raya del aviso y la del rojo son la misma', AVISO_CERCA, 80)
  equal('por debajo del 80 % no se avisa', escalonDeAviso(79), null)
  equal('al 80 % se avisa de que queda poco', escalonDeAviso(80), 80)
  equal('y al pasarse, de que te has pasado', escalonDeAviso(140), 100)
  // El repaso: si avisar y qué marca queda. Se avisa al subir de escalón, y la
  // marca sigue al escalón de ahora, que es lo que rearma el aviso al bajar.
  const repasar = (marca: string | null, porcentaje: number): { avisar: number | null; marca: string | null } =>
    repasoDePresupuesto(marca, '2026-09', porcentaje)

  equal('sin marca, cruzar el 80 % avisa', repasar(null, 85).avisar, 80)
  equal('y deja dicho en qué escalón anda', repasar(null, 85).marca, '2026-09:80')
  equal('quedarse en el mismo escalón no repite', repasar('2026-09:80', 92).avisar, null)
  equal('pasar del presupuesto entero sí avisa', repasar('2026-09:80', 105).avisar, 100)
  equal('y pasado, tampoco se repite', repasar('2026-09:100', 140).avisar, null)

  /*
   * Lo que pidió él: pasarse otra vez tiene que volver a avisar.
   *
   * Una devolución —o un movimiento mal apuntado y corregido— puede devolverte
   * por debajo del presupuesto. Entonces la marca baja con el gasto, y el
   * siguiente cruce vuelve a avisar, como el aviso de saldo bajo cuando la
   * cuenta remonta.
   */
  equal('una devolución baja la marca al escalón de ahora', repasar('2026-09:100', 85).marca, '2026-09:80')
  equal('bajar no avisa de nada', repasar('2026-09:100', 85).avisar, null)
  equal('y volver a pasarse avisa otra vez', repasar('2026-09:80', 110).avisar, 100)
  equal('por debajo del 80 % no queda marca', repasar('2026-09:100', 40).marca, null)
  equal('y desde ahí se vuelve a avisar entero', repasar(null, 130).avisar, 100)

  equal('la marca de otro mes no cuenta', repasar('2026-08:100', 90).avisar, 80)

  const tabaco = categories.saveCategory({
    name: 'Tabaco de prueba', kind: 'expense', icon: 'tag', color: '#8E8E93', spendLimit: 6000
  })
  equal('la categoría guarda su presupuesto', tabaco.spendLimit, 6000)

  const sinPresupuesto = categories.presupuestosDelMes(day).find((row) => row.categoryId === tabaco.id)!
  check('un presupuesto recién puesto ya sale', sinPresupuesto != null)
  equal('sin gastos, a cero', sinPresupuesto.spent, 0)

  const cajetilla = transactions.saveTransaction({
    type: 'expense', date: day, accountId: bank.id, categoryId: tabaco.id, amount: 4800
  })
  const alOchenta = categories.presupuestosDelMes(day).find((row) => row.categoryId === tabaco.id)!
  equal('lo gastado del mes sube', alOchenta.spent, 4800)
  equal('y su porcentaje', alOchenta.percent, 80)

  /*
   * Y lo mismo pidiéndolo por el mes a secas, que es como lo pide la ventana.
   *
   * Aquí estaba el fallo de la 2.33.1: un «2026-09» pelado llegaba a
   * `startOfMonth`, que corta por el carácter ocho y pega «01» —«2026-0901»—,
   * así que la consulta no encontraba nada y las barras salían vacías con el
   * mes lleno de gastos. Las pruebas llamaban con la fecha completa y no lo
   * veían.
   */
  const porMesCorto = categories
    .presupuestosDelMes(day.slice(0, 7))
    .find((row) => row.categoryId === tabaco.id)!
  equal('pidiendo solo el mes cuenta lo mismo', porMesCorto.spent, 4800)

  // Lo mismo que en Informes: un reembolso rebaja lo gastado, no figura aparte.
  transactions.saveTransaction({
    type: 'refund', date: day, accountId: bank.id, categoryId: tabaco.id,
    amount: 1800, refundForId: cajetilla.id
  })
  const conDevolucion = categories.presupuestosDelMes(day).find((row) => row.categoryId === tabaco.id)!
  equal('lo devuelto baja del presupuesto', conDevolucion.spent, 3000)
  equal('y con él el porcentaje', conDevolucion.percent, 50)

  // El mes que viene es otra cuenta: el gasto de este no cuenta allí.
  const otroMes = categories.presupuestosDelMes(addMonths(day, 1)).find((row) => row.categoryId === tabaco.id)!
  equal('cada mes empieza de cero', otroMes.spent, 0)

  // La marca del aviso: la pone el repaso, y cambiar el presupuesto la borra.
  categories.marcarPresupuestoAvisado(tabaco.id, marcaDeAviso(day.slice(0, 7), 80))
  equal('queda dicho que ya se avisó', categories.marcasDePresupuesto().get(tabaco.id), `${day.slice(0, 7)}:80`)
  categories.saveCategory({ ...tabaco, spendLimit: 3000 })
  equal('bajar el presupuesto vuelve a armar el aviso', categories.marcasDePresupuesto().get(tabaco.id), null)
  categories.marcarPresupuestoAvisado(tabaco.id, marcaDeAviso(day.slice(0, 7), 80))
  categories.saveCategory({ ...tabaco, spendLimit: 3000, color: '#c0271c' })
  equal('cambiar el color no la borra', categories.marcasDePresupuesto().get(tabaco.id), `${day.slice(0, 7)}:80`)

  // Una categoría archivada conserva su presupuesto pero deja de contar: ni barra ni
  // aviso de algo con lo que ya no cuentas.
  categories.saveCategory({ ...tabaco, spendLimit: 3000, archived: true })
  check(
    'la archivada se cae de la lista',
    !categories.presupuestosDelMes(day).some((row) => row.categoryId === tabaco.id)
  )
  categories.saveCategory({ ...tabaco, spendLimit: 3000, archived: false })

  // Y un ingreso no tiene presupuesto aunque se lo manden: no hay de qué pasarse.
  const paga = categories.saveCategory({
    name: 'Paga de prueba', kind: 'income', icon: 'tag', color: '#8E8E93', spendLimit: 5000
  })
  equal('un ingreso no guarda presupuesto', paga.spendLimit, null)
  categories.deleteCategory(paga.id)

  transactions.deleteTransaction(cajetilla.id)
  categories.deleteCategory(tabaco.id)


  section('La semana de Halloween')

  check('el 25 de octubre ya cuenta', esHalloween('2026-10-25'))
  check('el 31 también, que es el día', esHalloween('2026-10-31'))
  check('y un día de en medio', esHalloween('2026-10-28'))
  check('el 24 todavía no', !esHalloween('2026-10-24'))
  check('el 1 de noviembre ya no', !esHalloween('2026-11-01'))
  // El mismo día de otro mes: es lo que cazaría comparar solo el número del día.
  check('el 28 de septiembre no', !esHalloween('2026-09-28'))
  check('ni el 31 de diciembre', !esHalloween('2026-12-31'))
  check('da igual el año', esHalloween('2031-10-30'))

  // El día del Silent Hill: uno solo, y nunca dentro de la semana de los murciélagos.
  check('el 24 de septiembre es el día de la niebla', esDiaDeNiebla('2026-09-24'))
  check('el 23 no', !esDiaDeNiebla('2026-09-23'))
  check('el 25 tampoco', !esDiaDeNiebla('2026-09-25'))
  check('ni el 24 de octubre', !esDiaDeNiebla('2026-10-24'))
  check('la niebla y los murciélagos nunca coinciden', !(esDiaDeNiebla('2026-09-24') && esHalloween('2026-09-24')))

  transactions.deleteTransaction(sueltoDeDosMeses.id)
  transactions.deleteTransaction(viejo.id)
  scheduled.deleteScheduled(serie.id)


  section('El repaso del 02/10/2026')
  {
    const hoyR = today()
    const cuentaR = (nombre: string, tipo: 'bank' | 'savings', inicial = 0) =>
      accounts.saveAccount({
        name: nombre,
        type: tipo,
        currency: 'EUR',
        initialBalance: inicial,
        icon: 'bank',
        color: '#000000',
        excludeFromTotal: false
      })
    const saldoR = (id: number): number =>
      accounts.listAccountsWithBalance(true).find((cuenta) => cuenta.id === id)!.balance
    const deLaProgramada = (id: number): number =>
      transactions.listTransactions({ limit: 5000 }).filter((t) => t.scheduledId === id).length
    const gastosR = categories.listCategories().filter((c) => c.kind === 'expense')
    const bancoR = cuentaR('Banco del repaso', 'bank', 1_000_000)

    // Una de una vez ya pasada: reanudarla le quitaba el fin y se repetía a diario.
    const unaVez = scheduled.saveScheduled({
      type: 'expense',
      accountId: bancoR.id,
      amount: 1000,
      freq: 'once',
      interval: 1,
      nextDate: addDays(hoyR, -10),
      autoPost: true
    } as never)
    scheduled.postDue()
    let rechazoUnaVez = ''
    try {
      scheduled.resumeScheduled(unaVez.id)
    } catch (error) {
      rechazoUnaVez = (error as Error).message
    }
    check('una de una vez no se reanuda', rechazoUnaVez.includes('no se reanuda'), rechazoUnaVez)
    scheduled.postDue()
    equal('y sigue con su único movimiento', deLaProgramada(unaVez.id), 1)

    // Pausada cinco meses: al encenderla no se cobra de golpe lo de en medio.
    const pausada = scheduled.saveScheduled({
      type: 'expense',
      accountId: bancoR.id,
      categoryId: gastosR[0].id,
      amount: 999,
      freq: 'monthly',
      interval: 1,
      nextDate: addMonths(hoyR, -5),
      autoPost: true
    } as never)
    scheduled.setScheduledActive(pausada.id, false)
    scheduled.setScheduledActive(pausada.id, true)
    check('reanudar salta lo que venció en la pausa', scheduled.getScheduled(pausada.id)!.nextDate >= hoyR)
    scheduled.postDue()
    check('y como mucho registra la de hoy', deLaProgramada(pausada.id) <= 1, String(deLaProgramada(pausada.id)))

    // Finalizada hace meses y reanudada desde Finalizadas: lo mismo.
    scheduled.finishScheduled(pausada.id, addMonths(hoyR, -4))
    getDb().prepare('UPDATE scheduled SET next_date = ? WHERE id = ?').run(addMonths(hoyR, -4), pausada.id)
    const antesR = deLaProgramada(pausada.id)
    scheduled.resumeScheduled(pausada.id)
    scheduled.postDue()
    check('reanudar una finalizada tampoco cobra los meses parados', deLaProgramada(pausada.id) - antesR <= 1)

    // El reembolso sigue a su gasto cuando a este se le cambia la categoría.
    const diaR = addDays(hoyR, -1)
    const compra = transactions.saveTransaction({
      type: 'expense',
      date: diaR,
      accountId: bancoR.id,
      categoryId: gastosR[0].id,
      amount: 5000
    })
    const devuelto = transactions.saveTransaction({
      type: 'refund',
      date: diaR,
      accountId: bancoR.id,
      refundForId: compra.id,
      amount: 2000
    })
    transactions.saveTransaction({ ...compra, categoryId: gastosR[1].id, tagIds: undefined })
    equal('desde la ficha, el reembolso cambia con él', transactions.getTransaction(devuelto.id)!.categoryId, gastosR[1].id)
    transactions.bulkSetCategory([compra.id], gastosR[2].id)
    equal('y en bloque también', transactions.getTransaction(devuelto.id)!.categoryId, gastosR[2].id)
    transactions.bulkSetCategory([devuelto.id], gastosR[0].id)
    equal('el reembolso suelto no se separa de su gasto', transactions.getTransaction(devuelto.id)!.categoryId, gastosR[2].id)
    check(
      'ninguna categoría queda en negativo',
      reports.categoryTotals(diaR, diaR, 'expense').every((fila) => fila.total >= 0)
    )
    transactions.deleteTransaction(compra.id)

    // Borrar una cuenta no se lleva el ahorro que ya llegó a la hucha.
    const huchaR = cuentaR('Hucha del repaso', 'savings')
    const otraR = cuentaR('Cuenta que se borra', 'bank')
    const nominaR = categories.saveCategory({
      name: 'Nómina del repaso',
      kind: 'income',
      icon: 'tag',
      color: '#000000',
      savePercent: 10,
      saveAccountId: huchaR.id
    } as never)
    const diaB = addDays(hoyR, -3)
    transactions.saveTransaction({
      type: 'income',
      date: diaB,
      accountId: otraR.id,
      categoryId: nominaR.id,
      amount: 100_000
    })
    const gastoBorrado = transactions.saveTransaction({
      type: 'expense',
      date: diaB,
      accountId: otraR.id,
      categoryId: gastosR[3].id,
      amount: 3000
    })
    transactions.saveTransaction({
      type: 'refund',
      date: diaB,
      accountId: bancoR.id,
      refundForId: gastoBorrado.id,
      amount: 3000
    })
    const bancoAntes = saldoR(bancoR.id)
    accounts.deleteAccount(otraR.id)
    equal('la hucha conserva lo que se apartó', saldoR(huchaR.id), 10_000)
    equal('el reembolso de otra cuenta se queda en su saldo', saldoR(bancoR.id), bancoAntes)
    check(
      'y no deja su categoría en negativo',
      reports.categoryTotals(diaB, diaB, 'expense').every((fila) => fila.total >= 0)
    )

    // Importar no aparta: lo apartado, si lo hubo, ya viene en el archivo.
    const csvR = join(dir, 'repaso.csv')
    writeFileSync(
      csvR,
      'Fecha;Cuenta;Categoría;Importe;Concepto\n01/01/2026;Banco del repaso;Nómina del repaso;1500,00;Enero\n'
    )
    const huchaAntes = saldoR(huchaR.id)
    const importado = csv.importCsv(csvR, {})
    equal('importa la nómina', importado.imported, 1)
    equal('sin inventarse el traspaso a la hucha', saldoR(huchaR.id), huchaAntes)

    // Marcado como cíclico el día 31: la serie no se queda en el 28.
    const delTreintaYUno = transactions.saveTransaction({
      type: 'expense',
      date: '2026-01-31',
      accountId: bancoR.id,
      amount: 100
    })
    const ciclica = scheduled.saveScheduled({
      type: 'expense',
      accountId: bancoR.id,
      amount: 100,
      freq: 'monthly',
      interval: 1,
      nextDate: nextOccurrence('2026-01-31', 'monthly', 1),
      autoPost: true,
      desdeMovimiento: delTreintaYUno.id
    })
    equal('el movimiento queda como su primera vuelta', transactions.getTransaction(delTreintaYUno.id)!.scheduledId, ciclica.id)
    scheduled.postDue('2026-04-30')
    const diasCiclica = transactions
      .listTransactions({ limit: 5000 })
      .filter((t) => t.scheduledId === ciclica.id)
      .map((t) => t.date)
      .sort()
    equal('y vuelve al 31 cuando el mes lo tiene', diasCiclica.join(' '), '2026-01-31 2026-02-28 2026-03-31 2026-04-30')
    scheduled.deleteScheduled(ciclica.id)

    // Arrastrado a un día futuro: se rechaza, y el movimiento se queda donde estaba.
    let rechazoFuturo = ''
    try {
      transactions.moveTransactionToDay(delTreintaYUno.id, addDays(hoyR, 2), [delTreintaYUno.id])
    } catch (error) {
      rechazoFuturo = (error as Error).message
    }
    check('no se arrastra a un día que no ha llegado', rechazoFuturo.includes('aún no ha llegado'), rechazoFuturo)
    equal('y sigue en su día', transactions.getTransaction(delTreintaYUno.id)!.date, '2026-01-31')
  }

  section('Google Calendar: las programadas como eventos')
  {
    const vuelta = (patch: Partial<ScheduledOccurrence>): ScheduledOccurrence => ({
      scheduledId: 7,
      date: '2026-12-08',
      type: 'expense',
      amount: 2178,
      amountTo: null,
      amountInBase: -2178,
      accountId: 1,
      accountCurrency: 'EUR',
      accountName: 'Principal',
      toAccountId: null,
      toAccountName: null,
      categoryName: 'Suscripciones',
      categoryIcon: null,
      categoryColor: null,
      name: 'Claude',
      payee: null,
      note: null,
      refundForScheduledId: null,
      savedFromScheduledId: null,
      isNext: true,
      status: 'pending',
      transactionId: null,
      ...patch
    })
    const id = idDeEvento(7, '2026-12-08')
    equal('el id sale de la programada y el día', id, 'bonk7d20261208')
    check('y solo lleva lo que Google admite (a-v y cifras)', /^[a-v0-9]{5,1024}$/.test(id), id)

    const ev = eventoDeOcurrencia(vuelta({}), 'Europe/Madrid')
    check('el título lleva nombre e importe con signo', ev.summary.startsWith('Claude · −21,78'), ev.summary)
    equal('el evento es a las ocho del día del cargo', ev.start.dateTime, '2026-12-08T08:00:00')
    equal('con la zona del equipo', ev.start.timeZone, 'Europe/Madrid')
    equal('avisa a las ocho y doce horas antes (20:00 de la víspera)',
      ev.reminders.overrides.map((r) => r.minutes).join(','), '0,720')
    check('no ocupa la agenda', ev.transparency === 'transparent')
    check('un ingreso suma', eventoDeOcurrencia(vuelta({ type: 'income', name: 'Nómina' }), 'Europe/Madrid').summary.includes('+'))
    const traspaso = eventoDeOcurrencia(
      vuelta({ type: 'transfer', name: 'Ahorro', toAccountName: 'Hucha' }), 'Europe/Madrid')
    check('un traspaso no lleva signo', !/[−+]/.test(traspaso.summary), traspaso.summary)
    check('y dice de dónde a dónde', traspaso.description.startsWith('De Principal a Hucha'), traspaso.description)
    equal('la misma vuelta da la misma firma',
      eventoDeOcurrencia(vuelta({}), 'Europe/Madrid').extendedProperties.private.firma, ev.extendedProperties.private.firma)
    check('y otro importe, otra',
      eventoDeOcurrencia(vuelta({ amount: 2400 }), 'Europe/Madrid').extendedProperties.private.firma !==
        ev.extendedProperties.private.firma)

    const hoyC = '2026-12-06'
    const deseados = eventosDeseados(
      [
        vuelta({ date: '2026-12-01', status: 'missed' }),
        vuelta({ date: '2026-12-05', status: 'done' }),
        vuelta({ date: '2026-12-06', status: 'done' }),
        vuelta({ date: '2026-12-08' }),
        vuelta({ date: '2026-12-08' }),
        vuelta({ date: '2027-12-06' }),
        vuelta({ date: '2027-12-07' })
      ],
      hoyC,
      'Europe/Madrid'
    )
    equal('suben de hoy a un año vista, sin lo pasado ni repetidos',
      deseados.map((e) => e.start.dateTime.slice(0, 10)).join(' '), '2026-12-06 2026-12-08 2027-12-06')

    const firma = (fecha: string): string =>
      deseados.find((e) => e.start.dateTime.startsWith(fecha))!.extendedProperties.private.firma
    const cambios = cambiosPendientes(
      deseados,
      [
        { id: idDeEvento(7, '2026-12-06'), firma: firma('2026-12-06'), fecha: '2026-12-06' },
        { id: idDeEvento(7, '2026-12-08'), firma: 'vieja', fecha: '2026-12-08' },
        { id: idDeEvento(7, '2026-12-20'), firma: 'x', fecha: '2026-12-20' },
        { id: idDeEvento(7, '2026-12-02'), firma: 'x', fecha: '2026-12-02' },
        { id: 'apuntadoamano', firma: null, fecha: '2026-12-10' }
      ],
      hoyC
    )
    equal('se crea lo que falta', cambios.crear.map((e) => e.id).join(' '), idDeEvento(7, '2027-12-06'))
    equal('se reescribe lo que cambió', cambios.cambiar.map((e) => e.id).join(' '), idDeEvento(7, '2026-12-08'))
    equal('y se quita lo de BONK que sobra de hoy en adelante, ni lo pasado ni lo ajeno',
      cambios.borrar.join(' '), idDeEvento(7, '2026-12-20'))

    const prueba = eventoDePrueba(new Date('2026-12-06T09:41:27Z'))
    check('el id de la prueba también es de los que admite Google', /^[a-v0-9]{5,1024}$/.test(prueba.id), prueba.id)
    equal('la prueba suena a los tres minutos, en minuto redondo', prueba.start.dateTime, '2026-12-06T09:44:00.000Z')
    equal('con un solo aviso, el del minuto cero', prueba.reminders.overrides.map((r) => r.minutes).join(','), '0')
    check('y tiene la forma de un cargo de verdad', prueba.summary.startsWith('Prueba de BONK · −1,00'), prueba.summary)
  }

  section('Cambios desde fuera (BONK Móvil, 21/12/2026)')
  {
    cambiadaDesdeFuera()
    settings.setSetting('lastBackupAt', '2026-12-21T10:00:00.000Z')
    equal('ni aunque escriba de verdad', cambiadaDesdeFuera(), false)
    const otra = new DatabaseSync(join(dir, 'bonk.db'))
    otra.exec('PRAGMA busy_timeout = 5000')
    otra.exec("UPDATE settings SET value = '\"2026-12-21T12:00:00.000Z\"' WHERE key = 'lastBackupAt'")
    equal('(el otro ha escrito de verdad)', Number((otra.prepare('SELECT changes() AS n').get() as { n: number }).n), 1)
    equal('lo que escribe otro programa, sí', cambiadaDesdeFuera(), true)
    equal('y solo una vez', cambiadaDesdeFuera(), false)
    otra.close()
    // Las transacciones de BONK piden el turno al empezar (BEGIN IMMEDIATE).
    const cuenta = accounts.listAccounts()[0]
    const guardado = transactions.saveTransaction({ type: 'expense', amount: 1, accountId: cuenta.id, date: '2026-12-21', note: 'desde fuera' })
    check('y BONK sigue guardando con su transacción', guardado.id > 0)
    transactions.deleteTransaction(guardado.id)
  }

  section('Color con barras (2.58.0)')
  {
    equal('el amarillo de CaixaBank, a tono, saturación y luz', hexAHsl('#FFCC00').join(','), '48,100,50')
    equal('y de vuelta, el mismo', hslAHex(48, 100, 50), '#FFCC00')
    equal('el negro de Ghost es gris sin tono', hexAHsl('#1C1C1E')[1] < 15, true)
    equal('sin saturación sale gris', hslAHex(210, 0, 50), '#808080')
    equal('en minúsculas también se lee', hexAHsl('#0a84ff').join(','), hexAHsl('#0A84FF').join(','))
    equal('un valor roto no revienta', hexAHsl('nada').join(','), '0,0,50')
    let vuelta = true
    for (const hex of ['#FF3B30', '#34C759', '#0A84FF', '#AF52DE', '#8E8E93', '#FFFFFF', '#000000']) {
      const [h, s2, l] = hexAHsl(hex)
      const otra = hexAHsl(hslAHex(h, s2, l))
      if (Math.abs(otra[0] - h) > 1 || Math.abs(otra[2] - l) > 1) vuelta = false
    }
    check('ida y vuelta sin perder el color', vuelta)
  }

  section('La hucha en el carrusel (2.58.1)')
  {
    const nueva = (name: string, type: 'bank' | 'savings') =>
      accounts.saveAccount({ name, type, currency: 'EUR', initialBalance: 100000, icon: 'piggy', color: '#34C759', excludeFromTotal: false })
    const corriente = nueva('Corriente 2031', 'bank')
    const hucha = nueva('Hucha 2031', 'savings')
    const ids = [
      transactions.saveTransaction({ type: 'transfer', date: '2031-03-02', accountId: corriente.id, toAccountId: hucha.id, amount: 80000 }).id,
      transactions.saveTransaction({ type: 'transfer', date: '2031-03-10', accountId: hucha.id, toAccountId: corriente.id, amount: 35000 }).id
    ]
    const mes = { from: '2031-03-01', to: '2031-03-31' }
    const enHucha = transactions.totalsForFilter({ ...mes, accountIds: [hucha.id] }, { traspasosDeLaCuenta: true })
    equal('lo que entra en la hucha es ingreso', enHucha.income, 80000)
    equal('lo que sale de la hucha es gasto', enHucha.expense, 35000)
    equal('y el balance, la diferencia', enHucha.net, 45000)
    const enCorriente = transactions.totalsForFilter({ ...mes, accountIds: [corriente.id] }, { traspasosDeLaCuenta: true })
    equal('en la cuenta corriente los traspasos no cuentan', enCorriente.income + enCorriente.expense, 0)
    const sinPedir = transactions.totalsForFilter({ ...mes, accountIds: [hucha.id] })
    equal('sin pedirlo (PDF, resumen) la hucha sigue a cero', sinPedir.income + sinPedir.expense, 0)
    const soloGastos = transactions.totalsForFilter({ ...mes, accountIds: [hucha.id], types: ['expense'] }, { traspasosDeLaCuenta: true })
    equal('filtrando por gastos, los traspasos no se cuelan', soloGastos.income + soloGastos.expense, 0)
    for (const id of ids) transactions.deleteTransaction(id)
    accounts.deleteAccount(hucha.id)
    accounts.deleteAccount(corriente.id)
  }
} finally {
  closeDatabase()
  rmSync(dir, { recursive: true, force: true })
}

console.log(`\n${passed} comprobaciones correctas, ${failed} fallos`)
process.exit(failed === 0 ? 0 : 1)
