/**
 * El polvo de estrellas de la piel BRAIN II.
 *
 * Es el mismo del fondo de la galaxia: motas que parpadean y giran todas
 * juntas, una vuelta cada cinco minutos, sobre un disco algo aplastado. Va
 * detrás de todo (z-index negativo dentro de `.app`) y transparente al ratón,
 * así que nunca estorba; las tarjetas lo tapan y se ve en los huecos, la barra
 * lateral y la cabecera.
 *
 * Quien tenga pedido menos movimiento ve las motas quietas, no un fondo vacío.
 * Se dibuja a unos 30 fotogramas por segundo: esto está en marcha todo el día.
 */
import { useEffect, useRef, type ReactNode } from 'react'

/** Una vuelta entera cada cinco minutos, como la galaxia. */
const SEGUNDOS_POR_VUELTA = 300
/** Cuánto se aplasta el disco en vertical. */
const APLASTADO = 0.72
/** Píxeles de pantalla por mota. */
const AREA_POR_MOTA = 5200
const FPS = 30

interface Mota {
  a: number
  r: number
  t: number
  v: number
  s: number
}

export function Polvo(): ReactNode {
  const lienzo = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const el = lienzo.current
    const cx = el?.getContext('2d')
    if (!el || !cx) return
    const quieto = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let w = 0
    let h = 0
    let motas: Mota[] = []
    const ajusta = (): void => {
      w = el.width = window.innerWidth
      h = el.height = window.innerHeight
      motas = Array.from({ length: Math.round((w * h) / AREA_POR_MOTA) }, () => ({
        a: Math.random() * Math.PI * 2,
        r: Math.random() ** 0.6 * (Math.hypot(w, h) / 2),
        t: Math.random() * Math.PI * 2,
        v: 0.4 + Math.random() * 1.4,
        s: 0.8 + Math.random() * 1.3
      }))
    }
    ajusta()
    window.addEventListener('resize', ajusta)

    let ultimo = 0
    let timer = 0
    const pinta = (ms: number): void => {
      cx.clearRect(0, 0, w, h)
      const giro = quieto ? 0 : (ms / 1000) * ((Math.PI * 2) / SEGUNDOS_POR_VUELTA)
      for (const m of motas) {
        const a = m.a + giro
        const x = w / 2 + Math.cos(a) * m.r
        const y = h / 2 + Math.sin(a) * m.r * APLASTADO
        const brillo = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(m.t + (quieto ? 0 : (ms / 1000) * m.v)))
        cx.fillStyle = `rgba(230,230,240,${(brillo * 0.95).toFixed(3)})`
        cx.fillRect(x, y, m.s, m.s)
      }
    }
    pinta(0)
    if (!quieto) {
      // setTimeout y no requestAnimationFrame: con la ventana oculta o en la
      // bandeja el segundo se para, y el primero no gasta nada de más.
      const bucle = (): void => {
        const ahora = performance.now()
        if (ahora - ultimo >= 1000 / FPS - 2) {
          ultimo = ahora
          pinta(ahora)
        }
        timer = window.setTimeout(bucle, 1000 / FPS)
      }
      bucle()
    }
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('resize', ajusta)
    }
  }, [])

  return <canvas ref={lienzo} className="polvo" aria-hidden="true" />
}

/** El logo de tres puntos de BRAIN II, que gira despacio en lugar del icono. */
export function MarcaBrain(): ReactNode {
  return (
    <svg className="mark marca-brain" viewBox="0 0 26 26" width={26} height={26} aria-hidden="true">
      <circle cx="13" cy="5" r="3" fill="#e6e6ea" />
      <circle cx="5.5" cy="18" r="3" fill="#8a8a93" />
      <circle cx="20.5" cy="18" r="3" fill="#5d5d66" />
    </svg>
  )
}
