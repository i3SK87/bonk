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
 * El día de la última cuota que quedaría tras adelantar `cuantas`, o null si
 * con ellas se acaba la deuda (o no se sabe qué cuotas quedan).
 *
 * Al adelantar, las que quedan se cobran en sus fechas de siempre, empezando
 * por la próxima: si quedaban 21 y adelantas 19, las dos que faltan caen donde
 * caían la primera y la segunda.
 */
export function finPrevisto(leftDates: string[] | null, cuantas: number): string | null {
  if (!leftDates) return null
  const quedan = leftDates.length - Math.max(0, Math.floor(cuantas))
  return quedan > 0 ? leftDates[quedan - 1] : null
}
