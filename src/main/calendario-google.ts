import { net, powerMonitor, safeStorage, shell } from 'electron'
import { createHash, randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getDataDir } from './db'
import { registrar, registrarFallo } from './registro'
import { occurrencesInRange } from './repos/scheduled'
import { addDays, today } from '@shared/dates'
import {
  DIAS_POR_DELANTE,
  cambiosPendientes,
  eventoDePrueba,
  eventosDeseados,
  type EventoDeCalendario,
  type EventoSubido
} from '@shared/calendarioGoogle'
import type { EstadoCalendario } from '@shared/types'

/**
 * Las programadas, copiadas a un calendario «BONK» de Google Calendar.
 *
 * Es para que el móvil avise de los cargos con el PC apagado: los avisos de
 * Windows solo salen con BONK abierta, y los de Google los dispara Google.
 * BONK sube un año por delante cada vez que puede y Google se encarga del
 * resto.
 *
 * El permiso es el más corto que hay, `calendar.app.created`: deja crear
 * calendarios y tocar los que ha creado esta aplicación, y nada más. Los demás
 * calendarios de la cuenta no los ve.
 *
 * Lo que hace falta para pedirlo —el id y el secreto del cliente de Google
 * Cloud— vive en `google-oauth.json`, en la carpeta de datos y no en el
 * código, porque el repositorio es público. En una aplicación de escritorio ese
 * secreto no protege nada (Google lo da por sabido), pero colgarlo en GitHub sí
 * haría saltar sus avisos. El permiso concedido se guarda cifrado con DPAPI en
 * `google-token.bin`, al lado.
 */

const AMBITO = 'https://www.googleapis.com/auth/calendar.app.created'
const API = 'https://www.googleapis.com/calendar/v3'
const NOMBRE_CALENDARIO = 'BONK'

/** Cuánto se espera tras un cambio: guardar una programada dispara varias llamadas seguidas. */
const ESPERA_TRAS_CAMBIO = 5_000
/** El primero, cuando la ventana ya está en pantalla. */
const PRIMERA = 15_000
const CADA = 30 * 60_000
/** Lo que se espera a que se acepte el permiso en el navegador antes de dejarlo. */
const PLAZO_PERMISO = 5 * 60_000

interface Credenciales {
  client_id: string
  client_secret: string
}

/** Lo que se guarda cifrado. */
interface Guardado {
  refreshToken: string
  calendarId: string | null
}

let estado: EstadoCalendario = {
  fase: 'desconectado',
  eventos: 0,
  sincronizadoEn: null,
  mensaje: null,
  enlace: null
}
let avisar: (nuevo: EstadoCalendario) => void = () => {}

let acceso: { token: string; caduca: number } | null = null
let enMarcha = false
let otraVez = false
let pendiente: NodeJS.Timeout | null = null
let servidor: Server | null = null

export function estadoCalendario(): EstadoCalendario {
  return estado
}

function poner(patch: Partial<EstadoCalendario>): void {
  estado = { ...estado, ...patch }
  avisar(estado)
}

const rutaCredenciales = (): string => join(getDataDir(), 'google-oauth.json')
const rutaToken = (): string => join(getDataDir(), 'google-token.bin')

function credenciales(): Credenciales | null {
  try {
    const leido = JSON.parse(readFileSync(rutaCredenciales(), 'utf8')) as Partial<Credenciales>
    if (leido.client_id && leido.client_secret) {
      return { client_id: leido.client_id, client_secret: leido.client_secret }
    }
  } catch {
    // No está o no se entiende: es lo mismo que no tenerlo.
  }
  return null
}

function leerGuardado(): Guardado | null {
  if (!existsSync(rutaToken())) return null
  try {
    const texto = safeStorage.decryptString(readFileSync(rutaToken()))
    const leido = JSON.parse(texto) as Partial<Guardado>
    return leido.refreshToken
      ? { refreshToken: leido.refreshToken, calendarId: leido.calendarId ?? null }
      : null
  } catch (error) {
    registrarFallo('calendario', error)
    return null
  }
}

function escribirGuardado(guardado: Guardado): void {
  writeFileSync(rutaToken(), safeStorage.encryptString(JSON.stringify(guardado)))
}

/** Lo que se le puede enseñar a alguien que no sabe qué es un ENOTFOUND. */
function legible(error: unknown): string {
  const texto = error instanceof Error ? error.message : String(error)
  if (/ENOTFOUND|ENETUNREACH|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|ECONNRESET|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_NETWORK/.test(texto)) {
    return 'No se pudo conectar con Google. Puede que no haya internet ahora mismo; se reintenta solo.'
  }
  return texto
}

/** Un fallo de Google con su código, para poder distinguir el 404 del 409. */
class ErrorDeGoogle extends Error {
  constructor(
    readonly status: number,
    mensaje: string
  ) {
    super(mensaje)
  }
}

async function pedirToken(campos: Record<string, string>): Promise<{
  access_token: string
  expires_in: number
  refresh_token?: string
  scope?: string
}> {
  const respuesta = await net.fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(campos).toString()
  })
  const cuerpo = (await respuesta.json()) as Record<string, unknown>
  if (!respuesta.ok) {
    throw new ErrorDeGoogle(respuesta.status, String(cuerpo.error ?? respuesta.status))
  }
  return cuerpo as never
}

/**
 * Un token de acceso que valga ahora.
 *
 * Duran una hora y se piden con el permiso guardado. Si Google dice que ese
 * permiso ya no vale —se quitó desde la cuenta de Google, o se cambió la
 * contraseña—, se olvida y se vuelve a «desconectado»: no hay reintento que lo
 * arregle, hace falta que alguien vuelva a pulsar «Conectar».
 */
async function tokenDeAcceso(): Promise<string> {
  if (acceso && acceso.caduca > Date.now() + 60_000) return acceso.token
  const cred = credenciales()
  const guardado = leerGuardado()
  if (!cred || !guardado) throw new Error('BONK no está conectado con Google Calendar.')
  try {
    const t = await pedirToken({
      client_id: cred.client_id,
      client_secret: cred.client_secret,
      refresh_token: guardado.refreshToken,
      grant_type: 'refresh_token'
    })
    acceso = { token: t.access_token, caduca: Date.now() + t.expires_in * 1000 }
    return acceso.token
  } catch (error) {
    if (error instanceof ErrorDeGoogle && error.message === 'invalid_grant') {
      rmSync(rutaToken(), { force: true })
      acceso = null
      throw new Error('Google ya no reconoce el permiso de BONK. Vuelve a conectar.')
    }
    throw error
  }
}

async function google<T>(metodo: string, ruta: string, cuerpo?: unknown): Promise<T> {
  const token = await tokenDeAcceso()
  const respuesta = await net.fetch(`${API}${ruta}`, {
    method: metodo,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(cuerpo ? { 'Content-Type': 'application/json' } : {})
    },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined
  })
  if (respuesta.status === 204) return undefined as T
  const texto = await respuesta.text()
  if (!respuesta.ok) {
    let mensaje = `Google respondió ${respuesta.status}`
    try {
      const leido = JSON.parse(texto) as { error?: { message?: string } }
      if (leido.error?.message) mensaje = `${mensaje}: ${leido.error.message}`
    } catch {
      // Sin cuerpo legible: con el código basta.
    }
    throw new ErrorDeGoogle(respuesta.status, mensaje)
  }
  return (texto ? JSON.parse(texto) : undefined) as T
}

/** La zona del equipo, que es la del móvil de quien lo usa: «Europe/Madrid». */
const zona = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Madrid'

/**
 * El calendario «BONK», y si no está, se hace.
 *
 * Si se borró a mano desde Google, el id guardado da 404 y se crea otro: borrar
 * el calendario es la forma natural de decir «empieza de cero».
 */
async function calendario(guardado: Guardado): Promise<string> {
  if (guardado.calendarId) {
    try {
      await google('GET', `/calendars/${encodeURIComponent(guardado.calendarId)}`)
      return guardado.calendarId
    } catch (error) {
      if (!(error instanceof ErrorDeGoogle) || (error.status !== 404 && error.status !== 410)) throw error
    }
  }
  const creado = await google<{ id: string }>('POST', '/calendars', {
    summary: NOMBRE_CALENDARIO,
    description: 'Los cargos de las programadas de BONK. Lo rehace BONK solo.',
    timeZone: zona()
  })
  escribirGuardado({ ...guardado, calendarId: creado.id })
  registrar('calendario', 'Creado el calendario «BONK» en Google.')
  return creado.id
}

interface EventoDeGoogle {
  id: string
  start?: { dateTime?: string; date?: string }
  extendedProperties?: { private?: Record<string, string> }
}

async function subidos(calendarId: string, hoy: string): Promise<EventoSubido[]> {
  const salida: EventoSubido[] = []
  let pagina: string | undefined
  // Desde ayer: un evento de hoy a las ocho en otra zona horaria no se escapa.
  const desde = new Date(`${addDays(hoy, -1)}T00:00:00`).toISOString()
  do {
    const query = new URLSearchParams({
      timeMin: desde,
      singleEvents: 'true',
      maxResults: '2500',
      ...(pagina ? { pageToken: pagina } : {})
    })
    const respuesta = await google<{ items?: EventoDeGoogle[]; nextPageToken?: string }>(
      'GET',
      `/calendars/${encodeURIComponent(calendarId)}/events?${query}`
    )
    for (const e of respuesta.items ?? []) {
      const privado = e.extendedProperties?.private
      salida.push({
        id: e.id,
        firma: privado?.bonk ? (privado.firma ?? '') : null,
        fecha: (e.start?.dateTime ?? e.start?.date ?? '').slice(0, 10)
      })
    }
    pagina = respuesta.nextPageToken
  } while (pagina)
  return salida
}

async function subir(calendarId: string, evento: EventoDeCalendario, nuevo: boolean): Promise<void> {
  const base = `/calendars/${encodeURIComponent(calendarId)}/events`
  if (!nuevo) {
    await google('PUT', `${base}/${evento.id}`, evento)
    return
  }
  try {
    await google('POST', base, evento)
  } catch (error) {
    /*
     * Ese id ya existió: se borró en una pasada anterior —la programada se
     * apagó y luego se volvió a encender— y Google lo guarda como cancelado.
     * Insertarlo otra vez da 409; reescribirlo lo devuelve a la vida.
     */
    if (error instanceof ErrorDeGoogle && error.status === 409) {
      await google('PUT', `${base}/${evento.id}`, { ...evento, status: 'confirmed' })
      return
    }
    throw error
  }
}

async function pasada(): Promise<void> {
  const guardado = leerGuardado()
  if (!guardado) {
    poner({ fase: credenciales() ? 'desconectado' : 'sin-credenciales' })
    return
  }
  poner({ fase: 'sincronizando', mensaje: null })
  const calendarId = await calendario(guardado)
  const hoy = today()
  const deseados = eventosDeseados(occurrencesInRange(hoy, addDays(hoy, DIAS_POR_DELANTE)), hoy, zona())
  const { crear, cambiar, borrar } = cambiosPendientes(deseados, await subidos(calendarId, hoy), hoy)

  for (const evento of crear) await subir(calendarId, evento, true)
  for (const evento of cambiar) await subir(calendarId, evento, false)
  for (const id of borrar) {
    try {
      await google('DELETE', `/calendars/${encodeURIComponent(calendarId)}/events/${id}`)
    } catch (error) {
      // Ya no estaba: era lo que se quería.
      if (!(error instanceof ErrorDeGoogle) || (error.status !== 404 && error.status !== 410)) throw error
    }
  }

  if (crear.length + cambiar.length + borrar.length > 0) {
    registrar(
      'calendario',
      `Google Calendar: ${crear.length} nuevos, ${cambiar.length} cambiados, ${borrar.length} quitados.`
    )
  }
  poner({ fase: 'al-dia', eventos: deseados.length, sincronizadoEn: new Date().toISOString(), mensaje: null })
}

/**
 * Pone el calendario al día. Si ya hay una pasada en marcha, se apunta otra
 * para cuando acabe: lo que cambió mientras tanto no puede quedarse fuera.
 */
export async function sincronizarCalendario(): Promise<EstadoCalendario> {
  if (enMarcha) {
    otraVez = true
    return estado
  }
  enMarcha = true
  try {
    do {
      otraVez = false
      await pasada()
    } while (otraVez)
  } catch (error) {
    registrarFallo('calendario', error)
    const conectado = leerGuardado() != null
    poner({ fase: conectado ? 'error' : 'desconectado', mensaje: legible(error) })
  } finally {
    enMarcha = false
  }
  return estado
}

/** Algo ha cambiado: dentro de unos segundos, una pasada. Si no está conectado, nada. */
export function pedirSincronizacion(): void {
  if (!existsSync(rutaToken())) return
  if (pendiente) clearTimeout(pendiente)
  pendiente = setTimeout(() => {
    pendiente = null
    void sincronizarCalendario()
  }, ESPERA_TRAS_CAMBIO)
}

const base64url = (datos: Buffer): string => datos.toString('base64url')

/** La página que ve en el navegador al volver de Google. */
function pagina(titulo: string, texto: string): string {
  return `<!DOCTYPE html><html lang="es"><meta charset="utf-8"><title>BONK</title>
<body style="font-family:system-ui,sans-serif;background:#14161a;color:#e8e8ea;display:grid;place-items:center;height:100vh;margin:0">
<div style="text-align:center;max-width:420px"><h1 style="font-weight:600">${titulo}</h1><p style="opacity:.75">${texto}</p></div></body></html>`
}

/**
 * Pedir permiso: se abre el navegador con la pantalla de Google y se espera la
 * vuelta en un puerto local.
 *
 * Es el flujo que Google manda para las aplicaciones de escritorio: un servidor
 * en 127.0.0.1 que recibe el código, y PKCE para que ese código no le sirva a
 * nadie más que a quien lo pidió. Se abre en el navegador de siempre y no en una
 * ventana de BONK porque Google no deja iniciar sesión dentro de una ventana de
 * Electron.
 */
export async function conectarCalendario(): Promise<EstadoCalendario> {
  const cred = credenciales()
  if (!cred) {
    poner({ fase: 'sin-credenciales' })
    return estado
  }
  servidor?.close()

  const verificador = base64url(randomBytes(32))
  const reto = base64url(createHash('sha256').update(verificador).digest())
  const marca = base64url(randomBytes(16))

  poner({ fase: 'conectando', mensaje: null, enlace: null })

  try {
    const codigo = await new Promise<{ code: string; redirect: string }>((resolver, rechazar) => {
      const srv = createServer((peticion, respuesta) => {
        const url = new URL(peticion.url ?? '/', 'http://127.0.0.1')
        if (url.pathname !== '/') {
          respuesta.writeHead(404).end()
          return
        }
        const error = url.searchParams.get('error')
        const code = url.searchParams.get('code')
        respuesta.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        if (url.searchParams.get('state') !== marca || (!code && !error)) {
          respuesta.end(pagina('Algo no cuadra', 'Esta respuesta no es la que esperaba BONK. Vuelve a intentarlo desde Ajustes.'))
          return
        }
        if (error || !code) {
          respuesta.end(pagina('Sin permiso', 'No se ha conectado nada. Puedes cerrar esta pestaña.'))
          rechazar(new Error('No se dio permiso en Google.'))
          return
        }
        respuesta.end(pagina('BONK ya está conectado', 'Puedes cerrar esta pestaña y volver a BONK.'))
        const { port } = srv.address() as { port: number }
        resolver({ code, redirect: `http://127.0.0.1:${port}` })
      })
      servidor = srv
      const plazo = setTimeout(() => rechazar(new Error('Se acabó el tiempo para dar permiso en Google.')), PLAZO_PERMISO)
      srv.on('close', () => clearTimeout(plazo))
      srv.listen(0, '127.0.0.1', () => {
        const { port } = srv.address() as { port: number }
        const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth')
        auth.search = new URLSearchParams({
          client_id: cred.client_id,
          redirect_uri: `http://127.0.0.1:${port}`,
          response_type: 'code',
          scope: AMBITO,
          code_challenge: reto,
          code_challenge_method: 'S256',
          // Sin estas dos Google no da el permiso que dura: sin él habría que
          // volver a conectar cada hora.
          access_type: 'offline',
          prompt: 'consent',
          state: marca
        }).toString()
        poner({ enlace: auth.toString() })
        void shell.openExternal(auth.toString())
      })
    }).finally(() => {
      servidor?.close()
      servidor = null
      poner({ enlace: null })
    })

    const t = await pedirToken({
      client_id: cred.client_id,
      client_secret: cred.client_secret,
      code: codigo.code,
      code_verifier: verificador,
      redirect_uri: codigo.redirect,
      grant_type: 'authorization_code'
    })
    if (!t.refresh_token) throw new Error('Google no devolvió un permiso duradero. Vuelve a intentarlo.')
    // La pantalla de Google deja desmarcar el permiso con una casilla: sin él no hay nada que hacer.
    if (t.scope && !t.scope.split(' ').includes(AMBITO)) {
      throw new Error('Hace falta marcar el permiso de calendarios en la pantalla de Google.')
    }
    const anterior = leerGuardado()
    escribirGuardado({ refreshToken: t.refresh_token, calendarId: anterior?.calendarId ?? null })
    acceso = { token: t.access_token, caduca: Date.now() + t.expires_in * 1000 }
    registrar('calendario', 'Conectado con Google Calendar.')
  } catch (error) {
    poner({ fase: leerGuardado() ? 'error' : 'desconectado', mensaje: legible(error) })
    return estado
  }
  return sincronizarCalendario()
}

/**
 * «Probar en el móvil»: un cargo de prueba que suena a los pocos minutos.
 *
 * Es el «Probar el aviso» de Windows, para el otro lado: sin esto, saber cómo
 * llega el aviso al móvil era esperar al primer cargo. Se borra solo a los diez
 * minutos; si BONK se cierra antes, se queda en el calendario como un evento ya
 * pasado, que no vuelve a sonar.
 *
 * Devuelve la hora a la que sonará, «10:42».
 */
export async function probarEnElMovil(): Promise<string> {
  const guardado = leerGuardado()
  if (!guardado) throw new Error('BONK no está conectado con Google Calendar.')
  const calendarId = await calendario(guardado)
  const evento = eventoDePrueba(new Date())
  const base = `/calendars/${encodeURIComponent(calendarId)}/events`
  await google('POST', base, evento)
  registrar('calendario', `Aviso de prueba puesto para las ${evento.start.dateTime}.`)
  setTimeout(() => {
    google('DELETE', `${base}/${evento.id}`).catch((error) => registrarFallo('calendario', error))
  }, 10 * 60_000)
  return new Date(evento.start.dateTime).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })
}

/**
 * Quitar el permiso. El calendario «BONK» se queda en Google con lo que tenía:
 * borrarlo es cosa de quien lo mira, desde Google Calendar.
 */
export async function desconectarCalendario(): Promise<EstadoCalendario> {
  const guardado = leerGuardado()
  rmSync(rutaToken(), { force: true })
  acceso = null
  if (guardado) {
    try {
      await net.fetch(
        `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(guardado.refreshToken)}`,
        { method: 'POST' }
      )
    } catch (error) {
      // Sin internet el permiso sigue vivo en Google, pero BONK ya lo ha olvidado:
      // no hay con qué usarlo.
      registrarFallo('calendario', error)
    }
  }
  registrar('calendario', 'Desconectado de Google Calendar.')
  poner({ fase: credenciales() ? 'desconectado' : 'sin-credenciales', eventos: 0, sincronizadoEn: null, mensaje: null })
  return estado
}

/**
 * Arranca la copia: una pasada al poco de abrir, otra cada media hora y otra al
 * volver de suspender.
 *
 * La de cada media hora es la que hace avanzar el año vista: un cargo que entra
 * hoy en los treinta días se sube en la siguiente, sin esperar a que se toque
 * nada.
 */
export function iniciarCalendario(notificar: (estado: EstadoCalendario) => void): void {
  avisar = notificar
  const conectado = leerGuardado() != null
  estado = { ...estado, fase: conectado ? 'al-dia' : credenciales() ? 'desconectado' : 'sin-credenciales' }
  // Los temporizadores se ponen aunque no esté conectado: se puede conectar
  // luego sin reiniciar, y cada uno mira antes si hay permiso.
  if (conectado) setTimeout(() => void sincronizarCalendario(), PRIMERA)
  setInterval(() => {
    if (existsSync(rutaToken())) void sincronizarCalendario()
  }, CADA)
  powerMonitor.on('resume', () => pedirSincronizacion())
}
