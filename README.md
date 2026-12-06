# BONK

Una aplicación de escritorio para llevar las cuentas de casa en Windows: en qué
se va el dinero, qué recibos vienen, cuánto se ha ahorrado.

**Todo se queda en tu ordenador.** No hay cuenta que crear, ni nube, ni registro:
los datos viven en un archivo dentro de tu equipo. Solo sale a internet para
buscar versiones nuevas y, si tú lo conectas, para copiar las programadas a tu
Google Calendar.

---

## Cómo instalarla

1. Entra en la pestaña **[Releases](https://github.com/i3SK87/bonk/releases)** de esta página y descarga
   el archivo que acaba en `Setup.exe` (el de arriba del todo, que es el más
   reciente).
2. Ábrelo cuando termine de bajar.
3. **Windows va a protestar.** Saldrá una pantalla azul que dice *«Windows
   protegió su PC»*. Es lo normal en programas que no han pasado por la firma de
   pago de Microsoft; no significa que haya nada malo. Pulsa **«Más
   información»** y luego **«Ejecutar de todas formas»**.
4. Sigue el instalador. Al acabar tendrás BONK en el escritorio y en el menú
   Inicio.

> Si en vez de esa pantalla azul te sale un aviso del **Control inteligente de
> aplicaciones** que no te deja continuar de ninguna manera, dímelo: en ese caso
> hay que usar la otra vía, que está más abajo.

## Cómo empezar a usarla

Al abrirla por primera vez viene con unas cuentas y unas categorías de ejemplo.
Puedes cambiarlas por las tuyas desde **Cuentas** y **Categorías**: borra las que
no te sirvan, crea las que necesites y ponle a cada cuenta el dinero que tiene
hoy en «saldo inicial».

Lo que hay dentro:

- **Movimientos** — la lista de todo lo que entra y sale. El botón **Nuevo
  movimiento** es el de uso diario. Arriba tienes el patrimonio y el saldo de
  cada cuenta.
- **Cuentas** — el banco, la cartera, la hucha, una tarjeta. Cada una con su
  saldo.
- **Categorías** — en qué se va el dinero: alquiler, comida, ocio… Con su icono
  y su color.
- **Ahorro** — metas con fecha: «1.000 € antes de junio», y ves cómo va.
- **Programados** — lo que se repite: el alquiler, la nómina, las suscripciones.
  Se registran solos el día que toca, sin que tengas que acordarte.
- **Informes** — en qué se ha ido el dinero este mes, por categorías, y la
  evolución mes a mes.
- **Ajustes** — el aspecto (hay cinco combinaciones de color, claras y oscuras),
  los avisos y las copias de seguridad.

Un par de cosas que quizá no se ven a la primera:

- **Los avisos.** En Ajustes puedes pedirle que te avise el día antes de cada
  recibo programado. Para eso conviene marcar también «Arrancar con Windows»:
  se queda como un iconito junto al reloj, sin molestar, y desde ahí la abres.
- **Los reembolsos.** Cuando compartes un gasto y te devuelven una parte, eso no
  es un ingreso: es un gasto que te ha costado menos. Regístralo como
  «Reembolso» y BONK lo descuenta del gasto correspondiente en vez de sumarlo a
  los ingresos.
- **La calculadora**, arriba a la derecha en Movimientos, para repartir un recibo
  entre varios sin salir de la aplicación.

## Tus datos y las copias

Todo se guarda en un único archivo, en `%APPDATA%\BONK`. Al cerrar la aplicación
hace una copia de seguridad al día y guarda las diez últimas.

Desde **Ajustes ▸ Datos** puedes hacer una copia cuando quieras, abrir esa
carpeta y exportarlo todo a CSV para verlo en Excel.

Para llevarte los datos a otro ordenador, copia esa carpeta entera.

**Google Calendar.** Si lo conectas en **Ajustes ▸ General**, BONK copia las
programadas del próximo año —nombre, importe, cuenta y día— a un calendario
«BONK» de tu cuenta de Google, para que el móvil te avise de los cargos aunque el
ordenador esté apagado. Es todo lo que sale: el permiso que pide solo le deja
tocar los calendarios que crea él, no los tuyos. «Desconectar», en el mismo
sitio, retira ese permiso; el calendario se queda en Google hasta que lo borres.

---

## La otra vía de instalación

Si el instalador no pasa el filtro de Windows, se puede usar la aplicación sin
instalarla:

1. En **[Releases](https://github.com/i3SK87/bonk/releases)**, descarga el archivo `.zip` en vez del
   `Setup.exe`.
2. Descomprímelo donde quieras, por ejemplo en `Documentos\BONK`.
3. Dentro hay un `BONK.exe`. Ábrelo y ya está.

Es la misma aplicación; solo que la carpeta te la colocas tú. Para tener acceso
directo, clic derecho en `BONK.exe` ▸ **Enviar a** ▸ **Escritorio**.

---

## Para desarrollar

Electron + React + TypeScript, con `node:sqlite` (el de Node 24, sin módulos
nativos que compilar). Hace falta Node 24 o superior.

```
npm install
npm run dev        # arranca en modo desarrollo
npm test           # las comprobaciones de la capa de datos
npm run typecheck  # TypeScript en modo estricto
```

```
npm run deploy  # compila y pone al día los accesos directos de este equipo
```

Y para generar lo que se publica en Releases:

```
npm run dist    # instalador NSIS y zip portable, en release/
npm run pack    # solo la carpeta sin empaquetar, en release/win-unpacked
```

En el equipo de desarrollo la aplicación se abre arrancando el motor de Electron
sobre la propia carpeta del proyecto, no desde una copia instalada.

### El Control inteligente de aplicaciones lo bloquea

Si la aplicación deja de arrancar sin haber tocado nada, o `npm run dist` falla
con un `spawn UNKNOWN` que va y viene, no es del código: es el **Control
inteligente de aplicaciones** de Windows 11 (*Smart App Control*).

Es una lista blanca por firma y reputación, no un antivirus. El `electron.exe`
que trae npm viene sin firmar, y cada compilación propia es un ejecutable nuevo
con reputación cero, así que los bloquea. Y como consulta a la nube en cada
intento, unas veces deja y otras no: de ahí que la misma orden funcione una vez
y a la siguiente no.

Se comprueba en el registro de sucesos:

```powershell
Get-WinEvent -LogName 'Microsoft-Windows-CodeIntegrity/Operational' -MaxEvents 40 |
  Where-Object Id -in 3077,3033 | Select-Object TimeCreated, Message
```

No admite exclusiones: ni excluir la carpeta, ni «desbloquear» el archivo en sus
propiedades —eso es otra cosa—, ni renombrarlo, ni firmarlo con un certificado
propio. Solo se quita de dos maneras: firmando con un certificado de verdad, o
apagándolo en Seguridad de Windows ▸ Control de aplicaciones y explorador. **Se
apaga una sola vez: para volver a encenderlo hay que reinstalar Windows.**

Con él apagado, lo que sigue cubriendo el equipo es Defender con su protección en
tiempo real y en la nube, SmartScreen, la integridad de memoria, el control de
cuentas y el cortafuegos. Conviene confirmar que SmartScreen quedó activo, porque
mientras el Control inteligente está encendido se queda supeditado a él.

El historial de versiones está en [CHANGELOG.md](CHANGELOG.md).

Inspirado en Money Flow, la aplicación de Hermann Wagenleitner para iOS y Mac,
que no tiene versión para Windows.
