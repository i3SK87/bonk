/**
 * La previsión de Deudas: cómo quedaría una deuda si pagaras ya unas cuantas
 * cuotas más.
 *
 * Es lo que se ve al pasar el ratón por una cuota sin pagar de la barra: esa y
 * las de delante, que se pagan en orden, cuentan como pagadas. No se guarda
 * nada; es echar la cuenta antes de decidir si adelantar.
 */
import type { DebtProgress } from './types'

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

/**
 * Los días que faltarían para acabar si hubieras llegado a la cuota número
 * `cuantas` de las que quedan, o null si con ella se acaba la deuda (o no se
 * sabe qué cuotas quedan).
 *
 * A su ritmo, no pagándolas hoy: la cuenta empieza el día de esa cuota y llega
 * hasta el de la última. Con el ratón en la penúltima de una mensual, falta un
 * mes, que es lo que se lee como «cuánto me quedaría desde ahí». Pagándolas
 * hoy, las que quedan caerían en las fechas de las próximas y saldría «falta
 * un día», que es cierto pero no es lo que se pregunta.
 */
export function esperaPrevista(leftDates: string[] | null, cuantas: number): number | null {
  if (!leftDates) return null
  const n = Math.floor(cuantas)
  if (n < 1 || n >= leftDates.length) return null
  const dia = (iso: string): number => Date.parse(`${iso}T00:00:00`)
  return Math.round((dia(leftDates[leftDates.length - 1]) - dia(leftDates[n - 1])) / 86400000)
}
