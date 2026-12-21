/**
 * BONK Móvil (21/12/2026): en el iPhone no hay Electron. La página la sirve el PC
 * (Projects/brain-ii-movil) y `window.bonk` se monta aquí con el mismo puente que
 * la aplicación, pero hablando por HTTP. Tiene que cargarse antes que nada.
 */
import { crearApi, type Canal } from '@shared/puente'

const meta = document.querySelector<HTMLMetaElement>('meta[name="bonk-movil"]')

if (!('bonk' in window) && meta) {
  const parametros = new URLSearchParams(location.search)
  const clave = parametros.get('k') ?? localStorage.getItem('bonk-clave') ?? ''
  if (clave) localStorage.setItem('bonk-clave', clave)

  type Oyente = (e: unknown, dato?: unknown) => void
  const oyentes = new Map<string, Set<Oyente>>()
  const avisar = (canal: string, dato?: unknown): void => oyentes.get(canal)?.forEach((fn) => fn(null, dato))

  const canal: Canal = {
    async invoke(nombre, ...args) {
      try {
        const r = await fetch(`/api/invoke?k=${encodeURIComponent(clave)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // Un `undefined` en una lista llegaría como `null`, y no es lo mismo («sin
          // fecha» frente a «la de hoy»): viaja marcado.
          body: JSON.stringify({ canal: nombre, args }, (_k, v: unknown) => (v === undefined ? { __indefinido: 1 } : v))
        })
        if (!r.ok) return { ok: false, error: r.status === 401 ? 'Falta la clave del enlace' : `El PC ha contestado ${r.status}` }
        return (await r.json()) as unknown
      } catch {
        return { ok: false, error: 'No llego al PC: ¿está encendido y con Tailscale?' }
      }
    },
    on(nombre, fn) {
      if (!oyentes.has(nombre)) oyentes.set(nombre, new Set())
      oyentes.get(nombre)!.add(fn)
    },
    removeListener(nombre, fn) {
      oyentes.get(nombre)?.delete(fn)
    }
  }

  // Lo que cambia en el PC llega al momento. Al volver a la página (el iPhone corta
  // la conexión al salir de ella) se recarga todo, por si cambió mientras tanto.
  const eventos = new EventSource(`/api/eventos?k=${encodeURIComponent(clave)}`)
  let cortada = false
  eventos.onmessage = (m) => {
    const { canal: nombre, dato } = JSON.parse(String(m.data)) as { canal: string; dato?: unknown }
    avisar(nombre, dato)
  }
  eventos.onerror = () => {
    cortada = true
  }
  eventos.onopen = () => {
    if (cortada) avisar('data:changed')
    cortada = false
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') avisar('data:changed')
  })

  Object.defineProperty(window, 'bonk', { value: crearApi(canal) })
  document.documentElement.classList.add('movil')
}
