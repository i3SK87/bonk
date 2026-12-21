import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  Celebration,
  GoalCelebration,
  MonthlySummary,
  PresupuestoPasadoAviso,
  type LineaSubida,
  type ResumenMes
} from '../components/Celebration'
import { today, startOfMonth, endOfMonth, addMonths } from '@shared/dates'
import type { GoalReached, PresupuestoPasado, Settlement } from '@shared/types'

/*
 * Los avisos de dentro de BONK, en el móvil: el resumen del mes, «Te has pasado
 * en…», la deuda pagada y el plan conseguido. Son las mismas piezas del
 * escritorio (Celebration.tsx), con su texto, sus cifras y sus colores; aquí
 * solo cambia dónde se pintan —dentro del marco del iPhone— y su medida (maqueta.css).
 */

/** El resumen de un mes cerrado, montado igual que en App.tsx del escritorio. */
export async function montarResumen(mes: string): Promise<ResumenMes | null> {
  const fin = endOfMonth(mes)
  const anterior = startOfMonth(addMonths(mes, -1))
  const b = window.bonk
  const [sumas, gastos, gastosAntes, sumasAntes, ahorrado, ahorradoAntes, deudas, presupuestos, ajustes] =
    await Promise.all([
      b.transactions.totals({ from: mes, to: fin }),
      b.reports.categories(mes, fin, 'expense'),
      b.reports.categories(anterior, endOfMonth(anterior), 'expense'),
      b.transactions.totals({ from: anterior, to: endOfMonth(anterior) }),
      b.reports.ahorrado(mes, fin),
      b.reports.ahorrado(anterior, endOfMonth(anterior)),
      b.scheduled.debts(),
      b.categories.presupuestos(mes.slice(0, 7)),
      b.settings.get()
    ])
  if (sumas.count === 0) return null
  const antes = new Map(gastosAntes.map((item) => [item.categoryId, item.total]))
  const subidas: LineaSubida[] = gastos
    .map((item) => ({ name: item.name, icon: item.icon, color: item.color, total: item.total, antes: antes.get(item.categoryId) ?? 0 }))
    .filter((linea) => linea.total > linea.antes)
    .sort((a, b) => b.total - b.antes - (a.total - a.antes))
    .slice(0, 4)
  return {
    mes,
    ingresos: sumas.income,
    gastos: sumas.expense,
    ahorrado,
    balance: sumas.net,
    currency: ajustes.baseCurrency,
    gastosAntes: sumasAntes.expense,
    ingresosAntes: sumasAntes.income,
    ahorradoAntes,
    subidas,
    deudas: deudas.filter((deuda) => (deuda.left ?? 0) > 0),
    presupuestos: [...presupuestos]
      .sort((a, b) => b.percent - a.percent)
      .map((p) => ({ name: p.name, icon: p.icon, color: p.color, spent: p.spent, limit: p.limit }))
  }
}

export type AvisoMovil =
  /** `sellar`: el mes que se da por visto al cerrarlo (el de verdad; el de prueba no sella). */
  | { tipo: 'resumen'; resumen: ResumenMes; sellar?: string }
  | { tipo: 'pasado'; presupuesto: PresupuestoPasado }
  | { tipo: 'deuda'; settlement: Settlement }
  | { tipo: 'plan'; goal: GoalReached }

let empujar: ((a: AvisoMovil) => void) | null = null

/** Pone un aviso a la cola (lo que celebra el escritorio al guardar). */
export function encolar(a: AvisoMovil): void {
  empujar?.(a)
}

/** Pinta el primero de la cola dentro del iPhone; al cerrarlo, sale el siguiente. */
export function ColaDeAvisos({ cola, quitar }: { cola: AvisoMovil[]; quitar: () => void }): ReactNode {
  const aviso = cola[0]
  const destino = document.querySelector('.mq')
  if (!aviso || !destino) return null
  const pieza =
    aviso.tipo === 'resumen' ? (
      <MonthlySummary resumen={aviso.resumen} onClose={quitar} />
    ) : aviso.tipo === 'pasado' ? (
      <PresupuestoPasadoAviso presupuesto={aviso.presupuesto} onClose={quitar} />
    ) : aviso.tipo === 'deuda' ? (
      <Celebration settlement={aviso.settlement} onClose={quitar} />
    ) : (
      <GoalCelebration goal={aviso.goal} onClose={quitar} />
    )
  // La clave cambia con cada aviso: el siguiente entra con su animación, no
  // heredando el estado del anterior.
  return createPortal(<div className="mq-avisos" key={`${aviso.tipo}-${cola.length}`}>{pieza}</div>, destino)
}

/**
 * Para mirarlos sin esperar a que pasen (lo pidió él, 21/12/2026): con `&ver=resumen`
 * en el enlace sale el resumen del mes pasado; con `&ver=avisos`, uno de cada, con
 * cifras de verdad. Solo enseña: no guarda nada ni marca nada como visto.
 */
export function useAvisos(): [AvisoMovil[], () => void] {
  const [cola, setCola] = useState<AvisoMovil[]>([])
  useEffect(() => {
    empujar = (a) => setCola((c) => [...c, a])
    return () => {
      empujar = null
    }
  }, [])
  useEffect(() => {
    const ver = new URLSearchParams(location.search).get('ver')
    let cancelado = false
    if (!ver) {
      /*
       * El de verdad, como en App.tsx del escritorio: el del mes pasado, si no se
       * ha visto. El sello es el mismo que el del PC (`lastMonthlySummary`): visto
       * en uno, no sale en el otro. Un mes sin movimientos se da por visto.
       */
      void (async () => {
        const mes = startOfMonth(addMonths(today(), -1))
        const ajustes = await window.bonk.settings.get()
        if (ajustes.lastMonthlySummary === mes.slice(0, 7)) return
        const resumen = await montarResumen(mes).catch(() => undefined)
        if (cancelado || resumen === undefined) return
        if (resumen === null) {
          await window.bonk.settings.update({ lastMonthlySummary: mes.slice(0, 7) })
          return
        }
        setCola((c) => [...c, { tipo: 'resumen', resumen, sellar: mes.slice(0, 7) }])
      })()
      return () => {
        cancelado = true
      }
    }
    void (async () => {
      const lista: AvisoMovil[] = []
      if (ver === 'resumen' || ver === 'todo') {
        const resumen = await montarResumen(startOfMonth(addMonths(today(), -1)))
        if (resumen) lista.push({ tipo: 'resumen', resumen })
      }
      if (ver === 'avisos' || ver === 'todo') {
        const b = window.bonk
        const [presupuestos, deudas, planes, ajustes] = await Promise.all([
          b.categories.presupuestos(today().slice(0, 7)),
          b.scheduled.debts(),
          b.goals.progress(),
          b.settings.get()
        ])
        const moneda = ajustes.baseCurrency
        // El presupuesto más gastado de este mes, como si lo acabara de cruzar.
        const p = [...presupuestos].sort((x, y) => y.percent - x.percent)[0]
        if (p) {
          lista.push({
            tipo: 'pasado',
            presupuesto: {
              categoryId: p.categoryId,
              name: p.name,
              icon: p.icon,
              color: p.color,
              spent: Math.max(p.spent, p.limit + 1),
              limit: p.limit,
              currency: moneda
            }
          })
        }
        // Una deuda de verdad, como si se acabara de pagar entera.
        const d = deudas.find((x) => x.settled) ?? deudas[0]
        if (d) {
          lista.push({
            tipo: 'deuda',
            settlement: {
              id: d.scheduledId,
              title: d.title,
              count: Math.max(1, d.paidCount + (d.leftCount ?? 0)),
              total: d.total ?? d.paid,
              currency: moneda,
              firstDate: d.firstDate,
              lastDate: d.settledAt ?? d.lastPosted ?? today()
            }
          })
        }
        // Y un plan, como si acabara de llegar.
        const g = planes.find((x) => !x.achievedAt) ?? planes[0]
        if (g) {
          lista.push({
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
      if (!cancelado) setCola(lista)
    })()
    return () => {
      cancelado = true
    }
  }, [])
  const quitar = (): void => {
    const primero = cola[0]
    // El sello se pone al cerrarlo y no al enseñarlo, como en el escritorio.
    if (primero?.tipo === 'resumen' && primero.sellar) {
      void window.bonk.settings.update({ lastMonthlySummary: primero.sellar })
    }
    setCola((c) => c.slice(1))
  }
  return [cola, quitar]
}
