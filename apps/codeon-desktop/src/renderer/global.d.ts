type EngineEvent = {
  type: 'event'
  event: string
  data: any
}

type CodeonBridge = {
  request: (method: string, params?: Record<string, unknown>) => Promise<any>
  onEvent: (callback: (event: EngineEvent) => void) => () => void
  onMenuAction: (callback: (action: string) => void) => () => void
  pickFolder: () => Promise<string | null>
  pickModelFolder: () => Promise<string | null>
  pickFiles: () => Promise<string[]>
  inspectAttachments: (
    paths: string[],
  ) => Promise<Array<{ path: string; name: string; mime: string; size: number; previewUrl?: string }>>
  saveAttachment: (input: {
    name: string
    mime: string
    bytes: Uint8Array
  }) => Promise<{ path: string; name: string; mime: string; size: number }>
  pickMarkdownFile: () => Promise<{ path: string; name: string; content: string } | null>
  openExternal: (url: string) => Promise<boolean>
  openPath: (target: string) => Promise<string>
  openNotices: () => Promise<string>
  appInfo: () => Promise<any>
  quit: () => Promise<boolean>
}

declare global {
  interface Window {
    codeon: CodeonBridge
  }
}

export {}
