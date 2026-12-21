import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type CSSProperties,
  type RefObject
} from 'react'
import { createPortal } from 'react-dom'
import { Icon, ICON_GROUPS, ICON_LABELS, ICON_SEARCH, normalizarBusqueda } from './Icon'
import { formatMoney, parseAmount, currencySymbol, toMajor } from '@shared/money'
import { keepNumericChars } from '@shared/numbers'
import { formatMonth } from '@shared/dates'
import { hexAHsl, hslAHex, SATURACION_BARRA, UMBRAL_GRIS } from '@shared/color'
import { useStore } from '../lib/store'
import { useEntrada } from '../lib/animaciones'

/* ---------- Modal ---------- */

interface ModalProps {
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
  /**
   * Va encima de otro diálogo.
   *
   * Más estrecho y con el velo más suave: lo de debajo tiene que seguir
   * reconociéndose, que es la ficha a la que este cuadro está respondiendo.
   */
  sobre?: boolean
  /** Estrecho: para lo que no llena el ancho normal, como la calculadora. */
  estrecho?: boolean
  /**
   * Flotante: se queda encima sin apagar la aplicación.
   *
   * Sin velo y sin capturar el ratón, así que por detrás se puede seguir
   * pasando la lista o cambiando de pestaña mientras el cuadro sigue puesto.
   * Lo pide la calculadora, que es una herramienta que se usa *mirando* otra
   * cosa: echar la cuenta de un recibo que está tres filas más abajo obligaba a
   * cerrarla, bajar a mirar y volver a abrirla.
   *
   * Un cuadro que pregunta algo no lleva esto: ahí el velo es lo que dice que
   * hay algo que contestar antes de seguir.
   */
  flotante?: boolean
  /**
   * Lo que hace Ctrl+Intro: el botón principal del pie, sin ir a buscarlo.
   *
   * Solo en el cuadro de más arriba, y no con el calendario o un menú delante.
   */
  alConfirmar?: () => void
}

export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
  sobre,
  estrecho,
  flotante,
  alConfirmar
}: ModalProps): ReactNode {
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const origin = useRef({ x: 0, y: 0 })

  const dialog = useRef<HTMLDivElement>(null)

  const enfocables = (): HTMLElement[] => {
    const node = dialog.current
    if (!node) return []
    const selector = 'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])'
    return [...node.querySelectorAll<HTMLElement>(selector)].filter((el) => el.offsetParent !== null)
  }

  // La cabecera no cuenta para el foco de entrada: su primer botón es el de
  // cerrar, y abrir un diálogo con el aspa señalada es abrirlo enseñando la
  // salida. El foco tiene que caer en lo primero que hay que contestar.
  const focusableInside = (): HTMLElement[] => enfocables().filter((el) => !el.closest('.modal-header'))

  /** Si este es el cuadro de más arriba: las teclas son suyas y de nadie más. */
  const esElDeArriba = (): boolean => {
    const velos = document.querySelectorAll('.overlay')
    return velos.length <= 1 || velos[velos.length - 1] === dialog.current?.parentElement
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      /*
       * El tabulador da vueltas dentro del cuadro.
       *
       * Del último campo vuelve al primero, y con Mayús al revés, en vez de
       * irse a la lista de detrás, que el velo tapa y no se puede usar. Aquí
       * sí entra la cabecera: al aspa se llega, aunque no se empiece en ella.
       * El cuadro flotante no encierra nada: la calculadora se usa mirando lo
       * de detrás, y ahí tiene que poder irse el foco.
       */
      if (event.key === 'Tab') {
        if (flotante || !esElDeArriba() || document.querySelector('.calendario-velo, .menu-contextual')) return
        const lista = enfocables()
        if (lista.length === 0) return
        const primero = lista[0]
        const ultimo = lista[lista.length - 1]
        const activo = document.activeElement as HTMLElement | null
        const dentro = activo != null && dialog.current?.contains(activo) && activo !== dialog.current
        if (!dentro) {
          event.preventDefault()
          ;(event.shiftKey ? ultimo : primero).focus()
        } else if (event.shiftKey && activo === primero) {
          event.preventDefault()
          ultimo.focus()
        } else if (!event.shiftKey && activo === ultimo) {
          event.preventDefault()
          primero.focus()
        }
        return
      }
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
        if (!alConfirmar || event.defaultPrevented || !esElDeArriba()) return
        if (document.querySelector('.calendario-velo, .menu-contextual')) return
        // Marcado como hecho: la ficha de debajo también escucha Ctrl+Intro, y
        // confirmar el borrado no puede además guardarla.
        event.preventDefault()
        alConfirmar()
        return
      }
      // Un campo de dentro que ya lo ha usado —el buscador de la categoría, que
      // con Esc solo se cierra él— se lo queda.
      if (event.key !== 'Escape' || event.defaultPrevented) return
      /*
       * Con el calendario delante, Escape es suyo.
       *
       * Se mira si está en pantalla en vez de fiarlo a que uno pare el evento
       * antes que el otro: los dos escuchan en la ventana, y cuál va primero
       * depende de cuál se montó antes, que no es algo sobre lo que apoyarse.
       * Cerrar el calendario no puede llevarse por delante la ficha entera con
       * lo que llevabas escrito.
       */
      if (document.querySelector('.calendario-velo')) return
      /*
       * Con otro diálogo por encima, Escape es del de arriba.
       *
       * Los dos escuchan en la ventana y los dos se enterarían: cerrar el
       * cuadrito de la repetición no puede llevarse por delante la ficha entera
       * con lo que llevabas escrito. Se mira quién es el último velo montado en
       * vez de fiarlo a que uno pare el evento antes que el otro, que depende
       * del orden en que se montaron.
       */
      if (!esElDeArriba()) return
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, flotante, alConfirmar])

  /*
   * Dónde estaba el foco antes de abrir, apuntado en el primer pintado.
   *
   * En el efecto llegaba tarde: un campo con `autoFocus` —el importe de la
   * ficha— ya se había llevado el foco, y al cerrar se devolvía a ese campo, que
   * ya no existe. El foco se perdía y la fila de la que se venía también.
   */
  const [previous] = useState(() => document.activeElement as HTMLElement | null)

  // Al abrir, el foco entra; al cerrar, vuelve a donde estaba.
  useEffect(() => {
    const node = dialog.current
    if (node && !node.contains(document.activeElement)) {
      ;(focusableInside()[0] ?? node).focus()
    }
    return () => previous?.focus?.()
  }, [])

  const moved = offset.x !== 0 || offset.y !== 0

  function startDrag(event: React.PointerEvent<HTMLDivElement>): void {
    // Los botones de la cabecera siguen siendo botones, no asas de arrastre.
    if ((event.target as HTMLElement).closest('button')) return

    setDragging(true)
    origin.current = { x: event.clientX - offset.x, y: event.clientY - offset.y }

    const onMove = (move: PointerEvent): void => {
      // Se deja siempre un margen visible para que no se pueda perder fuera de la pantalla.
      const margin = 80
      setOffset({
        x: clamp(move.clientX - origin.current.x, -window.innerWidth / 2 + margin, window.innerWidth / 2 - margin),
        y: clamp(move.clientY - origin.current.y, -window.innerHeight / 2 + margin, window.innerHeight / 2 - margin)
      })
    }
    const onUp = (): void => {
      setDragging(false)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  return createPortal(
    <div
      className={`overlay${sobre ? ' sobre' : ''}${flotante ? ' flotante' : ''}${moved ? ' moved' : ''}${dragging ? ' dragging' : ''}`}
      // Una vez apartado el diálogo, un clic fuera ya no lo cierra: se supone
      // que se ha movido para mirar el fondo con calma. Flotando tampoco, que
      // ahí el clic de fuera es para lo de debajo y ni siquiera llega hasta aquí.
      onMouseDown={(event) =>
        !moved && !flotante && event.target === event.currentTarget && onClose()
      }
    >
      <div
        ref={dialog}
        className={`modal${wide ? ' wide' : ''}${sobre ? ' sobre' : ''}${estrecho ? ' estrecho' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        style={{ transform: `translate(${offset.x}px, ${offset.y}px)`, animation: moved ? 'none' : undefined }}
      >
        <div
          className="modal-header draggable"
          onPointerDown={startDrag}
          onDoubleClick={() => setOffset({ x: 0, y: 0 })}
          title="Arrastra para mover el diálogo · doble clic para recentrarlo"
        >
          <h2>{title}</h2>
          {moved && (
            <button
              className="btn ghost icon"
              onClick={() => setOffset({ x: 0, y: 0 })}
              aria-label="Recentrar"
              title="Volver al centro"
            >
              <Icon name="target" size={16} />
            </button>
          )}
          <button className="btn ghost icon" onClick={onClose} aria-label="Cerrar">
            <Icon name="close" size={17} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>,
    document.body
  )
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/* ---------- Confirmación ---------- */

interface ConfirmProps {
  title: string
  message: ReactNode
  confirmLabel?: string
  destructive?: boolean
  onConfirm: () => void
  onCancel: () => void
}

export function Confirm({
  title,
  message,
  confirmLabel = 'Aceptar',
  destructive,
  onConfirm,
  onCancel
}: ConfirmProps): ReactNode {
  return (
    <Modal
      title={title}
      onClose={onCancel}
      alConfirmar={onConfirm}
      footer={
        <>
          <button className="btn" onClick={onCancel}>
            Cancelar
          </button>
          <button className={`btn ${destructive ? 'danger' : 'primary'}`} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </>
      }
    >
      <div className="small">{message}</div>
    </Modal>
  )
}

/* ---------- Avisos ---------- */

export function Toasts(): ReactNode {
  const { toasts, dismissToast } = useStore()
  if (toasts.length === 0) return null

  return createPortal(
    <div className="toasts">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast ${toast.tone}`} onClick={() => dismissToast(toast.id)}>
          <span className="dot" />
          <span>{toast.message}</span>
        </div>
      ))}
    </div>,
    document.body
  )
}

/* ---------- Campos ---------- */

interface FieldProps {
  /** Sin rótulo cuando el propio campo ya se explica: un selector de tres. */
  label?: string
  children: ReactNode
  error?: string | null
  hint?: string
  /** Sin esto no se puede guardar. Se marca con un asterisco junto al rótulo. */
  required?: boolean
}

export function Field({ label, children, error, hint, required }: FieldProps): ReactNode {
  return (
    <div className="field">
      {/* Los pocos campos obligatorios llevan marca; el resto no dice nada, que
          decir «opcional» en la mayoría es repetir lo mismo en cada renglón. */}
      {label && (
        <label>
          {label}
          {required && <span className="requerido">*</span>}
        </label>
      )}
      {children}
      {error ? <span className="field-error">{error}</span> : hint ? <span className="field-hint">{hint}</span> : null}
    </div>
  )
}

interface CheckboxProps {
  checked: boolean
  onChange: (value: boolean) => void
  label: string
  hint?: string
  /** Se ve pero no se puede tocar: depende de otra casilla de la misma ficha. */
  disabled?: boolean
}

export function Checkbox({ checked, onChange, label, hint, disabled }: CheckboxProps): ReactNode {
  return (
    <label className={`checkbox${disabled ? ' apagada' : ''}`}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="checkbox-text">
        {label}
        {hint && <small>{hint}</small>}
      </span>
    </label>
  )
}

/* ---------- La acción de la cabecera ---------- */

/**
 * Manda un botón a la esquina de la cabecera, junto al título de la pantalla.
 *
 * «Nuevo movimiento» siempre vivió ahí y las demás pantallas lo tenían dentro
 * de su tarjeta: la misma acción en dos sitios distintos según dónde estuvieras.
 * Con esto cada pantalla conserva su botón y su formulario —no hay que subir
 * estado a ninguna parte— y solo comparte el lugar donde se dibuja.
 */
export function AccionCabecera({ children }: { children: ReactNode }): ReactNode {
  const [hueco, setHueco] = useState<HTMLElement | null>(null)

  // Al montar: la cabecera ya está en el árbol, pero no antes del primer pintado.
  useEffect(() => {
    setHueco(document.getElementById('acciones-cabecera'))
  }, [])

  return hueco ? createPortal(children, hueco) : null
}

/* ---------- Entrada de números ---------- */

interface NumberInputProps {
  value: number
  onChange: (value: number) => void
  min?: number
  max?: number
  decimals?: number
  disabled?: boolean
  className?: string
  style?: CSSProperties
  placeholder?: string
}

/** Campo para cifras sueltas (tipos de cambio, número de repeticiones). */
export function NumberInput({
  value,
  onChange,
  min,
  max,
  decimals = 0,
  disabled,
  className,
  style,
  placeholder
}: NumberInputProps): ReactNode {
  const [text, setText] = useState(() => String(value))
  const [focused, setFocused] = useState(false)

  useEffect(() => {
    if (!focused) setText(String(value))
  }, [value, focused])

  const commit = (raw: string): void => {
    const parsed = Number(raw.replace(',', '.'))
    if (!Number.isFinite(parsed)) return
    let next = decimals === 0 ? Math.round(parsed) : parsed
    if (min != null) next = Math.max(min, next)
    if (max != null) next = Math.min(max, next)
    onChange(next)
  }

  return (
    <input
      className={className ?? 'input'}
      style={style}
      inputMode={decimals > 0 ? 'decimal' : 'numeric'}
      disabled={disabled}
      placeholder={placeholder}
      value={text}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        setFocused(false)
        commit(event.target.value)
        setText(String(value))
      }}
      onChange={(event) => {
        const cleaned = keepNumericChars(event.target.value, {
          decimals: decimals > 0,
          negative: min != null && min < 0
        })
        /*
         * El máximo también manda mientras se escribe. Recortarlo solo al salir
         * guardaba bien el número, pero por el camino el campo aceptaba un
         * «9123131231231» que no significaba nada. El mínimo no se toca: se
         * escribe de izquierda a derecha, y un 5 camino del 50 no es un error
         * todavía.
         */
        const numero = Number(cleaned.replace(',', '.'))
        const visible =
          max != null && Number.isFinite(numero) && numero > max ? String(max) : cleaned
        setText(visible)
        if (visible !== '' && visible !== '-') commit(visible)
      }}
    />
  )
}

/* ---------- Importe ---------- */

interface AmountInputProps {
  value: number
  currency: string
  onChange: (minor: number) => void
  autoFocus?: boolean
  invalid?: boolean
  /** Para los importes que no son el protagonista del formulario. */
  compact?: boolean
  /**
   * El tope, en céntimos. Casi ningún importe lo tiene —un gasto es el que es—,
   * pero lo que se aparta en un plan de ahorro no puede pasar de lo que hay en
   * la hucha.
   *
   * Manda mientras se escribe y no solo al salir del campo: recortarlo al final
   * dejaba teclear 500 € con 0 € en la cuenta, verlos escritos, guardar, y que
   * el campo se quedara en cero sin haber dicho nunca que no cabían. Se compara
   * con la cifra sin signo, así que un campo con signo conserva el suyo.
   */
  max?: number
  /** Apagado: no hay nada que escribir, como una hucha sin un euro libre. */
  disabled?: boolean
  /**
   * Admite el signo. Casi ningún importe lo necesita —el de un movimiento lo
   * pone su tipo—, pero el saldo de una cuenta sí: una tarjeta de crédito o un
   * préstamo están en números rojos y se escriben tal cual.
   */
  signed?: boolean
  /** Para poder pedirle el foco desde fuera, como al encadenar apuntes. */
  inputRef?: RefObject<HTMLInputElement | null>
}

/**
 * Trabaja con texto mientras se escribe y solo convierte a céntimos al soltar,
 * para que se puedan teclear estados intermedios como "12," sin pelearse con el campo.
 */
export function AmountInput({
  value,
  currency,
  onChange,
  autoFocus,
  invalid,
  compact,
  signed,
  max,
  disabled,
  inputRef
}: AmountInputProps): ReactNode {
  const [text, setText] = useState(() => (value ? String(value / 100).replace('.', ',') : ''))
  const [focused, setFocused] = useState(false)
  // El estado del foco también en una referencia: el efecto de abajo corre
  // después de que el campo con autoFocus se haya enfocado, y leyendo el estado
  // se encontraba el valor viejo (false) y volvía a escribir el 0,00 encima de
  // lo que el foco acababa de vaciar. De ahí que hubiera que borrarlo a mano.
  const focusedRef = useRef(false)

  useEffect(() => {
    // El cero también se escribe: dejarlo en blanco hacía parecer que el campo
    // había rechazado lo que acababas de teclear.
    if (!focusedRef.current) setText(formatMoney(value, currency, { noSymbol: true }))
  }, [value, currency, focused])

  /** El tope, escrito como se teclea: pelado y con coma. */
  const alTope = (): string => String(toMajor(max ?? 0, currency)).replace('.', ',')

  /** Lo que cabe, con su signo. Lo de fuera del tope se recorta al tope. */
  const cabe = (minor: number): number =>
    max == null || Math.abs(minor) <= max ? minor : minor < 0 ? -max : max

  return (
    <div style={{ position: 'relative' }}>
      <input
        ref={inputRef}
        className={`input amount-input${compact ? ' compact' : ''}${invalid ? ' invalid' : ''}`}
        inputMode="decimal"
        autoFocus={autoFocus}
        disabled={disabled}
        value={text}
        placeholder="0,00"
        onFocus={(event) => {
          focusedRef.current = true
          setFocused(true)
          // Mientras se edita se muestra el valor pelado: con el separador de
          // millares puesto, cualquier retoque a mano acabaría descuadrando.
          setText(value ? String(toMajor(value, currency)).replace('.', ',') : '')
          event.target.select()
        }}
        onBlur={() => {
          focusedRef.current = false
          setFocused(false)
          const parsed = parseAmount(text, currency, { grouping: false })
          onChange(cabe(parsed == null ? 0 : signed ? parsed : Math.abs(parsed)))
        }}
        onChange={(event) => {
          // Salvo donde se pida, los importes son positivos: el signo lo pone el
          // tipo de movimiento, no quien escribe.
          const cleaned = keepNumericChars(event.target.value, { decimals: true, negative: signed })
          // Un solo separador y decimal: aquí no se agrupan millares, así que
          // "1,23334" y "1.23334" son el mismo importe.
          const parsed = parseAmount(cleaned, currency, { grouping: false })
          /*
           * Pasado el tope, lo que se ve es el tope.
           *
           * Como en el campo de números de al lado: si solo se recortara el
           * valor por dentro, el campo enseñaría los 500 € que acabas de
           * teclear mientras por debajo vale 0, y no hay forma de saber que no
           * caben hasta que guardas y la cifra se desploma.
           */
          const pasado = max != null && parsed != null && Math.abs(parsed) > max
          setText(pasado ? alTope() : cleaned)
          if (pasado) onChange(cabe(parsed))
          else if (parsed != null) onChange(signed ? parsed : Math.abs(parsed))
          // Vaciado vale cero: si no, seguía valiendo la última cifra tecleada y
          // Ctrl+Intro guardaba un importe que ya no se veía en el campo.
          else if (cleaned.trim() === '') onChange(0)
        }}
      />
      <span
        style={{
          position: 'absolute',
          left: 14,
          top: '50%',
          transform: 'translateY(-50%)',
          color: 'var(--fg-subtle)',
          fontSize: 18,
          fontWeight: 600,
          pointerEvents: 'none'
        }}
      >
        {currencySymbol(currency)}
      </span>
    </div>
  )
}

/* ---------- Avatar de categoría o cuenta ---------- */

interface AvatarProps {
  icon: string
  color: string
  size?: 'small' | 'normal' | 'large'
}

/**
 * Con qué tinta se dibuja encima.
 *
 * El icono es blanco, que va bien sobre los colores vivos de la paleta; sobre
 * blanco o gris claro desaparecía. Se mira cuánta luz tiene el fondo y, si es
 * mucha, se dibuja en oscuro. Los colores que no son un hexadecimal —alguno sale
 * de una variable del tema— se dejan como estaban.
 */
function tinta(fondo: string): string | undefined {
  const hex = /^#([0-9a-f]{6})$/i.exec(fondo)
  if (!hex) return undefined
  const n = parseInt(hex[1], 16)
  const luz = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255
  return luz > 0.68 ? '#15171b' : undefined
}

export function Avatar({ icon, color, size = 'normal' }: AvatarProps): ReactNode {
  const className = size === 'normal' ? 'avatar' : `avatar ${size}`
  const iconSize = size === 'small' ? 15 : size === 'large' ? 23 : 19
  return (
    <div className={className} style={{ background: color, color: tinta(color) }}>
      <Icon name={icon} size={iconSize} strokeWidth={1.9} />
    </div>
  )
}

/* ---------- Selectores de icono y color ---------- */

/** Un icono de la rejilla. Igual esté agrupada o desnuda. */
function BotonIcono({
  icon,
  value,
  onChange
}: {
  icon: string
  value: string
  onChange: (icon: string) => void
}): ReactNode {
  return (
    <button
      type="button"
      className={icon === value ? 'active' : undefined}
      onClick={() => onChange(icon)}
      title={ICON_LABELS[icon] ?? icon}
    >
      <Icon name={icon} size={19} />
    </button>
  )
}

/**
 * Ciento veinte iconos no caben en una rejilla plana sin volverse un muro, así que van
 * repartidos por familias, con el rótulo pegado arriba mientras se baja, y con
 * un buscador que filtra por nombre, familia o sinónimo. Los que el formulario
 * ofrezca y no estén en ninguna familia caen en «Otros»: así, si algún día se
 * añade un icono y se olvida meterlo en su grupo, se ve en vez de desaparecer.
 *
 * Con `plano` se pide lo contrario: la rejilla desnuda, sin buscador ni
 * rótulos. Es lo que quiere una lista corta —los catorce del dinero de una
 * cuenta—, donde buscar y agrupar es andamiaje para nada.
 */
export function IconPicker({
  value,
  options,
  onChange,
  plano
}: {
  value: string
  options: string[]
  onChange: (icon: string) => void
  plano?: boolean
}): ReactNode {
  const [query, setQuery] = useState('')
  const buscado = normalizarBusqueda(query.trim())

  if (plano) {
    /*
     * Una cuenta guardada con un icono de fuera de la lista —de cuando se
     * ofrecieron los cien, o de la lista corta de antes— lo lleva al final,
     * para que se vea cuál tiene puesto. Un formulario que no sabe enseñar su
     * propio estado es peor que uno con un botón de más.
     */
    const lista = options.includes(value) ? options : [...options, value]
    return (
      <div className="icon-grid">
        {lista.map((icon) => (
          <BotonIcono key={icon} icon={icon} value={value} onChange={onChange} />
        ))}
      </div>
    )
  }

  const disponibles = new Set(options)
  const agrupados = new Set<string>()
  const grupos: { label: string; icons: string[] }[] = []

  for (const grupo of ICON_GROUPS) {
    const icons: string[] = []
    for (const icon of grupo.icons) {
      if (!disponibles.has(icon)) continue
      agrupados.add(icon)
      if (!buscado || (ICON_SEARCH[icon] ?? icon).includes(buscado)) icons.push(icon)
    }
    if (icons.length) grupos.push({ label: grupo.label, icons })
  }

  const sueltos = options.filter(
    (icon) => !agrupados.has(icon) && (!buscado || normalizarBusqueda(icon).includes(buscado))
  )
  if (sueltos.length) grupos.push({ label: 'Otros', icons: sueltos })

  return (
    <div className="icon-picker">
      {/* Un campo pelado, como el de la categoría rápida: la lupa dibujada
          dentro no la lleva ningún otro buscador de la aplicación. */}
      <input
        className="input"
        value={query}
        placeholder="Buscar icono…"
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => event.key === 'Escape' && query && setQuery('')}
      />

      <div className="icon-picker-scroll">
        {grupos.map((grupo) => (
          <div className="icon-picker-group" key={grupo.label}>
            <div className="icon-picker-head">{grupo.label}</div>
            <div className="icon-grid">
              {grupo.icons.map((icon) => (
                <BotonIcono key={icon} icon={icon} value={value} onChange={onChange} />
              ))}
            </div>
          </div>
        ))}

        {!grupos.length && <p className="icon-picker-empty">Ningún icono se llama así.</p>}
      </div>
    </div>
  )
}

/**
 * El color, con dos barras en vez de la rejilla de 22 (2.58.0, lo pidió él tras
 * verlo en el móvil): el tono en la del arcoíris y la luz de oscuro a claro. El
 * círculo de la izquierda quita el color, para negros, grises y blancos. La
 * vista previa es la ficha que cada formulario ya enseña arriba.
 */
export function ColorPicker({ value, onChange }: { value: string; onChange: (color: string) => void }): ReactNode {
  const [h0, s0, l0] = hexAHsl(value)
  const [tono, setTono] = useState(h0)
  const [sat, setSat] = useState(s0 < UMBRAL_GRIS ? 0 : SATURACION_BARRA)
  const [luz, setLuz] = useState(Math.min(92, Math.max(8, l0)))
  const poner = (h: number, s: number, l: number): void => {
    setTono(h)
    setSat(s)
    setLuz(l)
    onChange(hslAHex(h, s, l))
  }
  return (
    <div className="color-barras">
      <div className="color-barras-fila">
        <button
          type="button"
          className={`color-gris${sat === 0 ? ' active' : ''}`}
          onClick={() => poner(tono, sat === 0 ? SATURACION_BARRA : 0, luz)}
          aria-label="Sin color"
          title="Sin color: negros, grises y blancos"
        />
        <input
          type="range"
          min={0}
          max={359}
          value={tono}
          aria-label="Color"
          className="color-barra arcoiris"
          onChange={(event) => poner(Number(event.target.value), sat === 0 ? SATURACION_BARRA : sat, luz)}
        />
      </div>
      <input
        type="range"
        min={8}
        max={92}
        value={luz}
        aria-label="Luz"
        className="color-barra"
        style={{
          background: `linear-gradient(to right, ${hslAHex(tono, sat, 8)}, ${hslAHex(tono, sat, 50)}, ${hslAHex(tono, sat, 92)})`
        }}
        onChange={(event) => poner(tono, sat, Number(event.target.value))}
      />
    </div>
  )
}

/* ---------- Estado vacío ---------- */

export function EmptyState({
  icon = 'list',
  title,
  message,
  action
}: {
  icon?: string
  title: string
  message?: string
  action?: ReactNode
}): ReactNode {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Icon name={icon} size={24} />
      </div>
      <h3>{title}</h3>
      {message && <p>{message}</p>}
      {action}
    </div>
  )
}

export function Loading(): ReactNode {
  return (
    <div className="loading">
      <div className="spinner" />
    </div>
  )
}

/* ---------- Segmentado ---------- */

interface SegmentedProps<T extends string> {
  value: T
  /** Texto, o un icono con su texto al lado. */
  options: Array<{ value: T; label: ReactNode; tone?: string }>
  onChange: (value: T) => void
}

export function Segmented<T extends string>({ value, options, onChange }: SegmentedProps<T>): ReactNode {
  return (
    <div className="segmented">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={option.value === value ? 'active' : undefined}
          data-tone={option.tone}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

/**
 * La barra de una deuda, cuota a cuota.
 *
 * Una barra continua dice un porcentaje, y de una deuda no se piensa en
 * porcentajes: se piensa en cuántas van y cuántas quedan. Partida en tramos,
 * cada uno es una cuota y se cuentan de un vistazo.
 *
 * En verde, que es lo pagado: lo que sube es lo bueno. Con muchas cuotas los
 * tramos se estrechan hasta que dejan de leerse, así que a partir de sesenta se
 * vuelve a una barra de una pieza.
 */
export function BarraCuotas({
  pagadas,
  restantes,
  turno,
  previstas = 0,
  onPrever,
  fechas
}: {
  pagadas: number
  restantes: number
  /** Su puesto en la lista: las de más abajo arrancan un poco después. */
  turno?: number
  /** Cuántas de las que quedan se pintan como si ya estuvieran pagadas. */
  previstas?: number
  /**
   * Con esto, pasar el ratón por una cuota sin pagar avisa de cuántas habría
   * que pagar para llegar hasta ella —ella y las de delante, que se pagan en
   * orden—, y salir de la barra o pisar una pagada avisa con null.
   */
  onPrever?: (cuantas: number | null) => void
  /**
   * El día de cada cuota sin pagar, en orden. Con ellas, la cuota bajo el ratón
   * dice debajo de qué mes es: «Febrero de 2027».
   */
  fechas?: string[] | null
}): ReactNode {
  // Las cuotas pagadas se encienden en cascada al asomar; ver `useEntrada`.
  const [entrada, estado] = useEntrada<HTMLDivElement>()
  /** La cuota sin pagar bajo el ratón, con su centro y el ancho de la barra. */
  const [globo, setGlobo] = useState<{ i: number; x: number; ancho: number } | null>(null)
  const total = pagadas + restantes
  if (total === 0) return null

  if (total > 60) {
    return (
      <div style={{ marginTop: 10 }}>
        <ProgressBar percent={(pagadas / total) * 100} color="var(--positive)" turno={turno} />
      </div>
    )
  }

  return (
    <div
      ref={entrada}
      data-entrada={estado}
      className="cuotas"
      role="img"
      aria-label={`${pagadas} de ${total} cuotas pagadas`}
      // Medio segundo para la cascada entera, tenga las cuotas que tenga.
      style={{ '--i': turno ?? 0, '--paso': `${Math.min(45, 500 / Math.max(1, pagadas))}ms` } as CSSProperties}
      // Se escucha en la barra y no en cada tramo: entre tramo y tramo hay una
      // rendija, y al cruzarla la previsión parpadearía. En la rendija se queda
      // la última que hubo.
      onMouseMove={
        onPrever &&
        ((event) => {
          const tramo = event.target as HTMLElement
          if (tramo.dataset.i === undefined) return
          const i = Number(tramo.dataset.i)
          onPrever(i < pagadas ? null : i - pagadas + 1)
          setGlobo(
            i < pagadas || !fechas?.[i - pagadas]
              ? null
              : {
                  i,
                  x: tramo.offsetLeft + tramo.offsetWidth / 2,
                  ancho: event.currentTarget.offsetWidth
                }
          )
        })
      }
      onMouseLeave={
        onPrever &&
        (() => {
          onPrever(null)
          setGlobo(null)
        })
      }
    >
      {Array.from({ length: total }, (_, i) => (
        <span
          key={i}
          data-i={i}
          className={
            i < pagadas ? 'cuota pagada' : i < pagadas + previstas ? 'cuota prevista' : 'cuota'
          }
          style={i < pagadas ? ({ '--j': i } as CSSProperties) : undefined}
        />
      ))}
      {/* Centrado sobre su cuota, salvo en los cabos, donde se arrima al borde
          de la barra para no salirse de la tarjeta. */}
      {globo && fechas?.[globo.i - pagadas] && (
        <div
          className="cuota-globo"
          style={
            globo.x < 70
              ? { left: 0 }
              : globo.x > globo.ancho - 70
                ? { right: 0 }
                : { left: globo.x, transform: 'translateX(-50%)' }
          }
        >
          {formatMonth(fechas[globo.i - pagadas])}
        </div>
      )}
    </div>
  )
}

/* ---------- Barra de progreso ---------- */

export function ProgressBar({
  percent,
  color,
  pacePercent,
  rojoDesde,
  late,
  turno
}: {
  percent: number
  color: string
  pacePercent?: number
  /**
   * Desde qué tanto por ciento el relleno pasa a rojo. Solo ese tramo, no la
   * barra entera: lo que se ha comido del margen se ve en rojo y lo que iba
   * bien se sigue viendo de su color, que es lo que dice cuánto te has salido.
   */
  rojoDesde?: number
  /** Y si ese tramo rojo late. */
  late?: boolean
  /** Su puesto en la lista: las de más abajo arrancan un poco después. */
  turno?: number
}): ReactNode {
  // Crece al asomar: el relleno, luego lo rojo y al final la marca del ritmo.
  const [entrada, estado] = useEntrada<HTMLDivElement>()
  const tope = Math.min(100, Math.max(0, percent))
  /*
   * El color se planta en la raya y no sigue por debajo del rojo.
   *
   * Dibujar la barra entera de su color y el rojo encima daba lo mismo a la
   * vista, pero en cuanto el rojo late se veía el color asomando por detrás en
   * cada latido. Así lo que hay pasada la raya es rojo y nada más.
   */
  const lleno = rojoDesde != null ? Math.min(tope, rojoDesde) : tope
  const exceso = rojoDesde != null && tope > rojoDesde ? tope - rojoDesde : 0

  return (
    <div
      ref={entrada}
      data-entrada={estado}
      className="progress"
      style={turno != null ? ({ '--i': turno } as CSSProperties) : undefined}
    >
      <div
        className={exceso > 0 ? 'progress-fill a-escuadra' : 'progress-fill'}
        style={{ width: `${lleno}%`, background: color }}
      />
      {exceso > 0 && (
        <div
          className={late ? 'progress-exceso late' : 'progress-exceso'}
          style={{ left: `${rojoDesde}%`, width: `${exceso}%` }}
        />
      )}
      {/* La raya, siempre que haya una: puesta desde el principio dice dónde
          está el límite antes de llegar a él, que es cuando sirve de algo. */}
      {rojoDesde != null && rojoDesde > 0 && rojoDesde < 100 && (
        <div
          className="progress-marca"
          style={{ left: `${rojoDesde}%` }}
          title={`El ${rojoDesde} % del presupuesto`}
        />
      )}
      {pacePercent != null && pacePercent > 0 && pacePercent < 100 && (
        <div className="progress-pace" style={{ left: `${pacePercent}%` }} title="Ritmo previsto para hoy" />
      )}
    </div>
  )
}
