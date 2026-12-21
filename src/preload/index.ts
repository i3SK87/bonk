import { contextBridge, ipcRenderer } from 'electron'
import { crearApi } from '@shared/puente'

const api = crearApi(ipcRenderer)

export type { BonkApi } from '@shared/puente'

// El renderer corre aislado: solo ve este objeto, nunca Node ni Electron directamente.
contextBridge.exposeInMainWorld('bonk', api)
