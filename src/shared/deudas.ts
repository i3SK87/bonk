/**
 * La previsión de Deudas: cómo quedaría una deuda si pagaras ya unas cuantas
 * cuotas más.
 *
 * Es lo que se ve al pasar el ratón por una cuota sin pagar de la barra: esa y
 * las de delante, que se pagan en orden, cuentan como pagadas. No se guarda
 * nada; es echar la cuenta antes de decidir si adelantar.
 */
import type { DebtProgress } from './types'
import { addMonths } from './dates'

export interface Prevision {
  paidCount: number
  paid: number
  left: number
}

/**
 * La deuda con `cuantas` cuotas más pagadas, o null si no hay previsión que
 * hacer: sin saber cuántas quedan no se sabe qué se adelanta.
 *
 * Las cuotas son enteras salvo la última, que puede ser más corta: si la
 * previsión llega hasta ella, se descuenta lo que vale de verdad. Y lo que
 * queda no baja de cero, que con un total puesto a mano podría.
 */
export function preverCuotas(
  debt: Pick<DebtProgress, 'paidCount' | 'paid' | 'left' | 'leftCount' | 'installment' | 'lastInstallment'>,
  cuantas: number
): Prevision | null {
  if (debt.leftCount == null || debt.left == null || debt.leftCount === 0) return null
  const n = Math.min(Math.max(0, Math.floor(cuantas)), debt.leftCount)
  const ultima = debt.lastInstallment ?? debt.installment
  const adelanto = n === debt.leftCount ? (n - 1) * debt.installment + ultima : n * debt.installment
  const centimos = (valor: number): number => Math.round(valor * 100) / 100
  // Lo pagado sube lo mismo que baja lo que queda, ni un céntimo más: con un
  // total puesto a mano, las cuotas pueden pasarse de él, y lo pagado acababa
  // por encima del total («3225,35 € de 3225,33 €»).
  const left = centimos(Math.max(0, debt.left - adelanto))
  return {
    paidCount: debt.paidCount + n,
    paid: centimos(debt.paid + (debt.left - left)),
    left
  }
}

/** Días de calendario de una fecha a otra, sin que el cambio de hora los descuadre. */
function diasEntre(desde: string, hasta: string): number {
  const dia = (iso: string): number => {
    const [y, m, d] = iso.split('-').map(Number)
    return Date.UTC(y, m - 1, d)
  }
  return Math.round((dia(hasta) - dia(desde)) / 86400000)
}

/**
 * «faltan 8 meses», «faltan 12 días»: lo que va de `desde` a `hasta`, en la
 * unidad en que se piensa la espera.
 *
 * Dos unidades y no tres. Las esperas largas se contaban en años —«faltan 2
 * años»— y un año es demasiado grueso para lo que se pregunta aquí: entre 18 y
 * 30 meses hay un año entero de diferencia y los dos salían como «2 años». En
 * meses siempre se sabe cuántas cuotas quedan, que es lo que se está mirando.
 * Los días, solo por debajo del mes, donde contar en meses sería redondear el
 * final a cero.
 *
 * Los meses son de calendario, no tandas de 30 días: del 5 de febrero al 5 de
 * marzo hay un mes aunque sean 28 días, y salía «faltan 28 días». Lo que sobra
 * de los meses enteros redondea al mes más cercano, como antes.
 */
export function textoEspera(desde: string, hasta: string): string {
  const dias = diasEntre(desde, hasta)
  if (dias <= 0) return 'ya vencida'
  // Los meses enteros: cuántos se pueden sumar a `desde` sin pasarse de `hasta`.
  // Con `addMonths`, el 31 de enero más un mes es el 28 de febrero: un mes.
  const [ya, ma] = desde.split('-').map(Number)
  const [yb, mb] = hasta.split('-').map(Number)
  let enteros = (yb - ya) * 12 + (mb - ma)
  while (enteros > 0 && addMonths(desde, enteros) > hasta) enteros--
  if (enteros === 0) return `falta${dias === 1 ? '' : 'n'} ${dias} ${dias === 1 ? 'día' : 'días'}`
  const meses = enteros + (diasEntre(addMonths(desde, enteros), hasta) >= 15 ? 1 : 0)
  return `falta${meses === 1 ? '' : 'n'} ${meses} ${meses === 1 ? 'mes' : 'meses'}`
}

/**
 * Lo que faltaría para acabar si hubieras llegado a la cuota número `cuantas`
 * de las que quedan, o null si con ella se acaba la deuda (o no se sabe qué
 * cuotas quedan).
 *
 * A su ritmo, no pagándolas hoy: la cuenta empieza el día de esa cuota y llega
 * hasta el de la última. Con el ratón en la penúltima de una mensual, falta un
 * mes, que es lo que se lee como «cuánto me quedaría desde ahí». Pagándolas
 * hoy, las que quedan caerían en las fechas de las próximas y saldría «falta
 * un día», que es cierto pero no es lo que se pregunta.
 */
export function esperaPrevista(leftDates: string[] | null, cuantas: number): string | null {
  if (!leftDates) return null
  const n = Math.floor(cuantas)
  if (n < 1 || n >= leftDates.length) return null
  return textoEspera(leftDates[n - 1], leftDates[leftDates.length - 1])
}
