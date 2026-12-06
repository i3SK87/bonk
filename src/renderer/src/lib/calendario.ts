import { useEffect, useState } from 'react'
import type { EstadoCalendario } from '@shared/types'

const api = window.bonk

const PARADO: EstadoCalendario = {
  fase: 'desconectado',
  eventos: 0,
  sincronizadoEn: null,
  mensaje: null,
  enlace: null
}

/**
 * Lo que el proceso principal sabe de la copia en Google Calendar, aquí.
 *
 * Igual que `useActualizacion`: se pregunta al montar y se escucha después.
 */
export function useCalendario(): EstadoCalendario {
  const [estado, setEstado] = useState<EstadoCalendario>(PARADO)

  useEffect(() => {
    api.calendario.estado().then(setEstado).catch(() => undefined)
    return api.events.on('calendario:changed', (detalle) => setEstado(detalle as EstadoCalendario))
  }, [])

  return estado
}
