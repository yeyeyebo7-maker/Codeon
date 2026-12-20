declare module '@codeon/sdk' {
  export const Codeon: {
    create(options?: Record<string, unknown>): Promise<any>
  }
}
