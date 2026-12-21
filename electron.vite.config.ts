import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/main/index.ts') },
        external: ['node:sqlite']
      }
    },
    resolve: {
      alias: { '@shared': resolve('src/shared') }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/preload/index.ts') }
      }
    },
    resolve: {
      alias: { '@shared': resolve('src/shared') }
    }
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    build: {
      minify: 'esbuild',
      rollupOptions: {
        // Dos ventanas, dos entradas: la aplicación y el widget del escritorio.
        // Comparten la hoja de estilos y el puente, no el árbol de React.
        // BONK Móvil (rama `movil`): solo la página, sin el widget. Con dos entradas, lo que
        // comparten va a un trozo aparte que se ejecuta antes que la entrada, y leía
        // `window.bonk` antes de que el puente del móvil lo montase.
        input: process.env.BONK_MOVIL
          ? { index: resolve(__dirname, 'src/renderer/index.html') }
          : {
              index: resolve(__dirname, 'src/renderer/index.html'),
              widget: resolve(__dirname, 'src/renderer/widget.html')
            }
      }
    },
    resolve: {
      alias: {
        '@': resolve('src/renderer/src'),
        '@shared': resolve('src/shared')
      }
    },
    plugins: [react()]
  }
})
