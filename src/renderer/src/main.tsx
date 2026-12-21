// En el móvil, `window.bonk` lo monta este módulo (en el PC lo pone el preload).
import './puenteMovil'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { StoreProvider } from './lib/store'
import { App } from './App'
import { Maqueta } from './maqueta/Maqueta'
import { aplicarTemaGuardado } from './lib/tema'
import './styles.css'
import './movil.css'

// Antes de montar nada: si no, el primer fotograma sale en claro y da un fogonazo.
aplicarTemaGuardado()

// Rama `movil`: en el móvil, la página pensada para el iPhone (empezó como maqueta y desde el
// 21/12/2026 guarda de verdad); la de siempre, la del PC, ya no se sirve allí.
const maqueta = document.documentElement.classList.contains('movil')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {maqueta ? (
      <Maqueta />
    ) : (
      <StoreProvider>
        <App />
      </StoreProvider>
    )}
  </StrictMode>
)

