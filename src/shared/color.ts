/**
 * Pasar un color de hexadecimal a tono, saturación y luz, y de vuelta.
 *
 * Lo usa el selector de color con barras (2.58.0): una barra para el tono y otra
 * para la luz. Lo que se guarda sigue siendo el hexadecimal de siempre, así que
 * las categorías y cuentas que ya tenían color no cambian nada.
 */

/** `#RRGGBB` → [tono 0–359, saturación 0–100, luz 0–100]. */
export function hexAHsl(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', '').slice(0, 6), 16)
  if (Number.isNaN(n)) return [0, 0, 50]
  const r = ((n >> 16) & 255) / 255
  const g = ((n >> 8) & 255) / 255
  const b = (n & 255) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, Math.round(l * 100)]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [Math.round(h * 60) % 360, Math.round(s * 100), Math.round(l * 100)]
}

/** [tono, saturación, luz] → `#RRGGBB` en mayúsculas, como los de la paleta. */
export function hslAHex(h: number, s: number, l: number): string {
  const s1 = s / 100
  const l1 = l / 100
  const k = (n: number): number => (n + h / 30) % 12
  const a = s1 * Math.min(l1, 1 - l1)
  const f = (n: number): number => l1 - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return (
    '#' +
    [f(0), f(8), f(4)]
      .map((x) => Math.round(x * 255).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  )
}

/** La saturación de las barras: la de los colores vivos de la paleta. */
export const SATURACION_BARRA = 78
/** Por debajo de esto un color se toma por gris y la barra arranca en gris. */
export const UMBRAL_GRIS = 15
