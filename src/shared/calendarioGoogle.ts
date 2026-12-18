import { addDays } from './dates'
import { formatMoney } from './money'
import { tituloProgramada } from './text'
import type { ScheduledOccurrence } from './types'

/**
 * Las programadas, como eventos de Google Calendar.
 *
 * Lo que se busca es que el móvil avise de los cargos aunque el PC esté
 * apagado. Los avisos los dispara Google, así que basta con que los eventos ya
 * estén allí, con sus recordatorios puestos, antes de que el PC se apague: por
 * eso se sube un año por delante y no solo lo de mañana.
 *
 * Aquí está la parte que no habla con nadie: qué se sube, con qué título y qué
 * sobra. La red está en `src/main/calendario-google.ts`.
 */

/**
 * Cuántos días por delante se suben, contando hoy: un año.
 *
 * Empezó en un mes. Se alargó porque ese calendario no tiene otra cosa que los
 * cargos, así que no estorban a nada, y con un año basta abrir BONK una vez al
 * año para que no se quede ningún aviso sin subir.
 */
export const DIAS_POR_DELANTE = 365

/**
 * La hora del evento, que es también la del aviso del mismo día.
 *
 * El evento no es de día entero aunque el cargo no tenga hora: Google solo deja
 * poner recordatorios *antes* del comienzo, y el de un evento de día entero
 * empieza a las doce de la noche, así que el aviso de las ocho de la mañana del
 * mismo día no se podía poner. Con el evento a las ocho, ese aviso es el del
 * minuto cero y el de la víspera, doce horas antes.
 */
export const HORA_DEL_AVISO = '08:00'
const DURACION_MIN = 30

/** Los dos avisos: a las 8:00 del día y a las 20:00 de la víspera. */
export const RECORDATORIOS_MIN = [0, 12 * 60]

/** Marca los eventos como de BONK, para no tocar nunca uno que no sea suyo. */
export const MARCA = 'bonk'

export interface EventoDeCalendario {
  id: string
  summary: string
  description: string
  start: { dateTime: string; timeZone: string }
  end: { dateTime: string; timeZone: string }
  /** No ocupa la agenda: un recibo no te quita la mañana. */
  transparency: 'transparent'
  reminders: { useDefault: false; overrides: Array<{ method: 'popup'; minutes: number }> }
  extendedProperties: { private: { bonk: string; firma: string } }
}

/**
 * El id del evento, que se saca de la programada y del día.
 *
 * Siempre el mismo para la misma vuelta: así volver a subirlo es reemplazarlo,
 * y no hace falta guardar en ningún sitio qué id le dio Google. Google pide
 * minúsculas de la «a» a la «v» y cifras, y en «bonk» y «d» no hay ninguna letra
 * fuera de ese rango.
 */
export function idDeEvento(scheduledId: number, fecha: string): string {
  return `${MARCA}${scheduledId}d${fecha.replace(/-/g, '')}`
}

/** El signo que lleva el importe en el título: lo que sale resta, lo que entra suma. */
function signo(tipo: ScheduledOccurrence['type']): string {
  if (tipo === 'expense') return '−'
  if (tipo === 'income') return '+'
  return ''
}

/** «Claude · −21,78 €», que es lo que se lee en la notificación del móvil. */
export function tituloDeEvento(o: ScheduledOccurrence): string {
  return `${tituloProgramada(o)} · ${signo(o.type)}${formatMoney(o.amount, o.accountCurrency)}`
}

function descripcionDeEvento(o: ScheduledOccurrence): string {
  const cuenta =
    o.type === 'transfer' && o.toAccountName
      ? `De ${o.accountName} a ${o.toAccountName}`
      : `Cuenta: ${o.accountName}`
  return `${cuenta}\n\nLo pone BONK: para cambiarlo, cambia la programada en BONK.`
}

/** Suma minutos a una hora «08:00» sin pasar por fechas: el evento no cruza la medianoche. */
function masMinutos(hora: string, minutos: number): string {
  const [h, m] = hora.split(':').map(Number)
  const total = h * 60 + m + minutos
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

/**
 * Un resumen de lo que importa del evento.
 *
 * Se guarda dentro del propio evento y es lo que decide si hay que volver a
 * subirlo: comparar campo a campo con lo que devuelve Google falla por tonterías,
 * como que devuelve la hora con la zona escrita de otra manera.
 */
function firmaDe(partes: string[]): string {
  let h = 5381
  const texto = partes.join('\u0001')
  for (let i = 0; i < texto.length; i++) h = ((h * 33) ^ texto.charCodeAt(i)) >>> 0
  return h.toString(36)
}

export function eventoDeOcurrencia(o: ScheduledOccurrence, zona: string): EventoDeCalendario {
  const summary = tituloDeEvento(o)
  const description = descripcionDeEvento(o)
  const inicio = `${o.date}T${HORA_DEL_AVISO}:00`
  const fin = `${o.date}T${masMinutos(HORA_DEL_AVISO, DURACION_MIN)}:00`
  return {
    id: idDeEvento(o.scheduledId, o.date),
    summary,
    description,
    start: { dateTime: inicio, timeZone: zona },
    end: { dateTime: fin, timeZone: zona },
    transparency: 'transparent',
    reminders: {
      useDefault: false,
      overrides: RECORDATORIOS_MIN.map((minutes) => ({ method: 'popup' as const, minutes }))
    },
    extendedProperties: {
      private: {
        bonk: '1',
        firma: firmaDe([summary, description, inicio, fin, zona, RECORDATORIOS_MIN.join(',')])
      }
    }
  }
}

/**
 * Lo que tiene que haber en el calendario: de hoy a un año vista.
 *
 * Lo vencido sin registrar no se sube: ya pasó y no hay de qué avisar. Lo de
 * hoy sí, aunque ya se haya registrado de madrugada: es justo el aviso de las
 * ocho, y quitarlo a las doce y un minuto sería quitarlo antes de que suene.
 */
export function eventosDeseados(
  ocurrencias: ScheduledOccurrence[],
  hoy: string,
  zona: string
): EventoDeCalendario[] {
  const hasta = addDays(hoy, DIAS_POR_DELANTE)
  const vistos = new Set<string>()
  const salida: EventoDeCalendario[] = []
  for (const o of ocurrencias) {
    if (o.date < hoy || o.date > hasta || o.status === 'missed') continue
    // Un reembolso es dinero que vuelve, no un cargo: no hay nada que avisar.
    if (o.type === 'refund') continue
    const evento = eventoDeOcurrencia(o, zona)
    // Dos vueltas de la misma programada el mismo día —una registrada a mano y
    // otra calculada— son un solo cargo, y un id no puede ir dos veces.
    if (vistos.has(evento.id)) continue
    vistos.add(evento.id)
    salida.push(evento)
  }
  return salida
}

/** Lo que hay en Google de lo que se sabe algo: su id, su firma y su día. */
export interface EventoSubido {
  id: string
  firma: string | null
  fecha: string
}

export interface Cambios {
  crear: EventoDeCalendario[]
  cambiar: EventoDeCalendario[]
  borrar: string[]
}

/**
 * Qué hay que tocar para que el calendario diga lo que dice BONK.
 *
 * Solo se borra lo de hoy en adelante: lo pasado se queda, que es historia y
 * además no va a sonar. Y solo lo que lleva la marca de BONK, aunque el
 * calendario sea suyo: si alguien apunta algo a mano ahí, no se le borra.
 */
export function cambiosPendientes(
  deseados: EventoDeCalendario[],
  subidos: EventoSubido[],
  hoy: string
): Cambios {
  const porId = new Map(subidos.map((e) => [e.id, e]))
  const quedan = new Set(deseados.map((e) => e.id))
  const crear: EventoDeCalendario[] = []
  const cambiar: EventoDeCalendario[] = []
  for (const evento of deseados) {
    const subido = porId.get(evento.id)
    if (!subido) crear.push(evento)
    else if (subido.firma !== evento.extendedProperties.private.firma) cambiar.push(evento)
  }
  const borrar = subidos
    .filter((e) => e.firma != null && e.fecha >= hoy && !quedan.has(e.id))
    .map((e) => e.id)
  return { crear, cambiar, borrar }
}

/** Cuánto tarda en sonar el aviso de prueba: lo justo para que llegue al móvil. */
export const MINUTOS_PRUEBA = 3

/**
 * El cargo de prueba de «Probar en el móvil».
 *
 * Tiene la misma forma que uno de verdad —título con importe, la cuenta en la
 * descripción—, para ver cómo llega, pero suena a los pocos minutos con un solo
 * aviso, el del minuto cero. No lleva la marca de BONK: así ninguna pasada lo
 * toma por un cargo que sobra y lo quita antes de que suene. Lo borra quien lo
 * crea, pasado un rato.
 */
export function eventoDePrueba(ahora: Date): {
  id: string
  summary: string
  description: string
  start: { dateTime: string }
  end: { dateTime: string }
  transparency: 'transparent'
  reminders: { useDefault: false; overrides: Array<{ method: 'popup'; minutes: number }> }
} {
  const inicio = new Date(ahora)
  inicio.setSeconds(0, 0)
  inicio.setMinutes(inicio.getMinutes() + MINUTOS_PRUEBA)
  const fin = new Date(inicio.getTime() + DURACION_MIN * 60_000)
  return {
    // Base 32 da cifras y letras de la «a» a la «v», que es justo lo que admite Google.
    id: `${MARCA}prueba${ahora.getTime().toString(32)}`,
    summary: `Prueba de BONK · −${formatMoney(100, 'EUR')}`,
    description: 'Aviso de prueba desde Ajustes de BONK. Se borra solo.',
    start: { dateTime: inicio.toISOString() },
    end: { dateTime: fin.toISOString() },
    transparency: 'transparent',
    reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 0 }] }
  }
}
