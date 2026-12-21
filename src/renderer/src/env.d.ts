/// <reference types="vite/client" />
import type { BonkApi } from '@shared/puente'

declare global {
  interface Window {
    bonk: BonkApi
  }
}

export {}
