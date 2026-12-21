import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, copyFileSync, readdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { MIGRATIONS } from './schema'
import { seedDefaults } from './seed'

let db: DatabaseSync | null = null
let dataDir = ''

export function getDb(): DatabaseSync {
  if (!db) throw new Error('La base de datos no está abierta todavía')
  return db
}

export function getDataDir(): string {
  return dataDir
}

export function dbPath(): string {
  return join(dataDir, 'bonk.db')
}

/**
 * El archivo se llamó `moneyflow.db` mientras la aplicación tuvo otro nombre.
 *
 * Se pasa al nombre nuevo con `VACUUM INTO`, que escribe una copia completa y
 * coherente —incluido lo que estuviera todavía en el WAL— en vez de mover tres
 * archivos sueltos y confiar en que casen. El original no se toca: si algo
 * saliera mal, sigue ahí.
 */
function adoptPreviousName(): void {
  const target = dbPath()
  if (existsSync(target)) return

  const previous = join(dataDir, 'moneyflow.db')
  if (!existsSync(previous)) return

  const source = new DatabaseSync(previous)
  try {
    source.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`)
    /*
     * A la consola y no al cuaderno de bitácora, por mucho que apeteciera.
     *
     * `registro.ts` pide la carpeta de datos a Electron, y esta capa la usa el
     * banco de pruebas, que corre en Node pelado: importarlo aquí arrastra
     * Electron al paquete y tumba las trescientas cincuenta comprobaciones. Que
     * los datos no sepan nada de Electron es justo lo que las hace posibles.
     */
    console.log('Base de datos renombrada:', previous, '→', target)
  } finally {
    source.close()
  }
}

export function openDatabase(userDataPath: string): DatabaseSync {
  dataDir = userDataPath
  if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true })
  adoptPreviousName()

  const file = dbPath()
  const isNew = !existsSync(file)
  db = new DatabaseSync(file)

  /*
   * BONK Móvil (21/12/2026) escribe en esta misma base desde otro programa.
   * Si los dos escriben a la vez, el segundo espera su turno hasta cinco
   * segundos en vez de fallar al momento con «database is locked».
   */
  db.exec('PRAGMA busy_timeout = 5000')

  // WAL aguanta mucho mejor un cierre abrupto de Windows que el journal por defecto.
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA synchronous = NORMAL')

  // Las claves foráneas se apagan mientras se migra y solo entonces: hay
  // migraciones que reconstruyen tablas, y el interruptor no surte efecto si se
  // toca dentro de una transacción. Al terminar se comprueba que todo cuadre.
  db.exec('PRAGMA foreign_keys = OFF')
  migrate(db)
  db.exec('PRAGMA foreign_keys = ON')
  if (isNew) seedDefaults(db)

  return db
}

function migrate(database: DatabaseSync): void {
  const row = database.prepare('PRAGMA user_version').get() as unknown as { user_version: number }
  const current = Number(row?.user_version ?? 0)

  for (let version = current; version < MIGRATIONS.length; version++) {
    database.exec('BEGIN')
    try {
      database.exec(MIGRATIONS[version])

      // Si una reconstrucción de tablas dejó referencias huérfanas, mejor
      // enterarse aquí y deshacer que arrastrar una base incoherente.
      const broken = database.prepare('PRAGMA foreign_key_check').all()
      if (broken.length > 0) {
        throw new Error(`quedaron ${broken.length} referencias rotas`)
      }

      database.exec(`PRAGMA user_version = ${version + 1}`)
      database.exec('COMMIT')
    } catch (error) {
      database.exec('ROLLBACK')
      throw new Error(`Falló la migración ${version + 1}: ${(error as Error).message}`)
    }
  }
}

/** Copia el archivo de base de datos a la carpeta de copias, rotando las antiguas. */
export function makeBackup(keep = 10): string {
  const dir = join(dataDir, 'backups')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })

  // El checkpoint vuelca el WAL para que la copia contenga hasta el último apunte.
  getDb().exec('PRAGMA wal_checkpoint(TRUNCATE)')

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const target = join(dir, `bonk-${stamp}.db`)
  copyFileSync(dbPath(), target)

  // Se cuentan también las copias con el nombre de antes, y se ordenan por su
  // fecha y no por el archivo: mezclando prefijos, el orden alfabético habría
  // borrado las nuevas primero.
  const when = (file: string): string => file.replace(/^[a-z]+-/, '')
  const old = readdirSync(dir)
    .filter((f) => /^(bonk|moneyflow)-/.test(f) && f.endsWith('.db'))
    .sort((a, b) => when(a).localeCompare(when(b)))
  while (old.length > keep) {
    const victim = old.shift()
    if (victim) unlinkSync(join(dir, victim))
  }
  return target
}

let versionVista = -1

/**
 * Si otro programa ha cambiado la base desde la última vez que se preguntó.
 *
 * `data_version` solo se mueve cuando escribe otra conexión, no esta: lo que
 * guarda la propia BONK no cuenta, que de eso ya se entera la ventana. La
 * primera pregunta solo toma la referencia.
 */
export function cambiadaDesdeFuera(): boolean {
  const fila = getDb().prepare('PRAGMA data_version').get() as unknown as { data_version: number }
  const ahora = Number(fila?.data_version ?? 0)
  const antes = versionVista
  versionVista = ahora
  return antes !== -1 && ahora !== antes
}

export function closeDatabase(): void {
  if (!db) return
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    db.close()
  } catch {
    // Cerrar es lo último que hacemos; si falla, no hay nada que salvar.
  }
  db = null
}

let transactionDepth = 0

/**
 * Ejecuta varias sentencias como una sola unidad atómica.
 *
 * Admite anidamiento: SQLite no deja abrir un BEGIN dentro de otro, así que a
 * partir del segundo nivel se usan savepoints. Hace falta porque hay operaciones
 * compuestas —generar las programadas vencidas, importar un CSV— que por dentro
 * llaman a otras que ya son atómicas por su cuenta.
 */
export function transaction<T>(fn: () => T): T {
  const database = getDb()

  if (transactionDepth > 0) {
    const savepoint = `mf_sp_${transactionDepth}`
    database.exec(`SAVEPOINT ${savepoint}`)
    transactionDepth++
    try {
      const result = fn()
      database.exec(`RELEASE ${savepoint}`)
      return result
    } catch (error) {
      database.exec(`ROLLBACK TO ${savepoint}`)
      database.exec(`RELEASE ${savepoint}`)
      throw error
    } finally {
      transactionDepth--
    }
  }

  /*
   * IMMEDIATE: el turno de escribir se pide al empezar y no a mitad. Con otro
   * programa escribiendo en la base (BONK Móvil), una transacción que empieza
   * leyendo y luego quiere escribir puede encontrarse que el otro ya escribió
   * entre medias, y eso SQLite no lo espera: falla. Pidiéndolo al principio,
   * espera su turno con el `busy_timeout`.
   */
  database.exec('BEGIN IMMEDIATE')
  transactionDepth = 1
  try {
    const result = fn()
    database.exec('COMMIT')
    return result
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  } finally {
    transactionDepth = 0
  }
}

/** node:sqlite solo admite number, string, null, bigint y Uint8Array como parámetros. */
export function bind(value: unknown): number | string | null | bigint | Uint8Array {
  if (value === undefined || value === null) return null
  if (typeof value === 'boolean') return value ? 1 : 0
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  if (typeof value === 'string' || typeof value === 'bigint') return value
  if (value instanceof Uint8Array) return value
  return String(value)
}

export const nowISO = (): string => new Date().toISOString()
