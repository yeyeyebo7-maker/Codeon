import { contextBridge, ipcRenderer } from 'electron'

type EngineEvent = {
  type: 'event'
  event: string
  data: any
}

const api = {
  request: (method: string, params: Record<string, unknown> = {}) =>
    ipcRenderer.invoke('engine:request', method, params) as Promise<any>,
  onEvent: (callback: (event: EngineEvent) => void) => {
    const listener = (_event: unknown, payload: EngineEvent) => callback(payload)
    ipcRenderer.on('engine:event', listener)
    return () => {
      ipcRenderer.removeListener('engine:event', listener)
    }
  },
  onMenuAction: (callback: (action: string) => void) => {
    const listener = (_event: unknown, action: string) => callback(action)
    ipcRenderer.on('menu:action', listener)
    return () => {
      ipcRenderer.removeListener('menu:action', listener)
    }
  },
  pickFolder: () => ipcRenderer.invoke('dialog:pick-folder') as Promise<string | null>,
  pickModelFolder: () => ipcRenderer.invoke('dialog:pick-model-folder') as Promise<string | null>,
  pickFiles: () => ipcRenderer.invoke('dialog:pick-files') as Promise<string[]>,
  inspectAttachments: (paths: string[]) =>
    ipcRenderer.invoke('attachments.inspect', paths) as Promise<
      Array<{ path: string; name: string; mime: string; size: number; previewUrl?: string }>
    >,
  saveAttachment: (input: { name: string; mime: string; bytes: Uint8Array }) =>
    ipcRenderer.invoke('attachments.save', input) as Promise<{ path: string; name: string; mime: string; size: number }>,
  pickMarkdownFile: () =>
    ipcRenderer.invoke('dialog:pick-markdown') as Promise<{ path: string; name: string; content: string } | null>,
  openExternal: (url: string) => ipcRenderer.invoke('open:external', url) as Promise<boolean>,
  openPath: (target: string) => ipcRenderer.invoke('open:path', target) as Promise<string>,
  openNotices: () => ipcRenderer.invoke('open:notices') as Promise<string>,
  appInfo: () => ipcRenderer.invoke('app:info') as Promise<any>,
  quit: () => ipcRenderer.invoke('app:quit') as Promise<boolean>,
}

contextBridge.exposeInMainWorld('codeon', api)
