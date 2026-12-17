import { useEffect } from 'react'

export function useSimpleConfigRefresh(refresh: () => unknown, enabled = true): void {
  useEffect(() => {
    if (!enabled) return
    return window.electron.ipcRenderer.on('simpleConfigUpdated', () => {
      void refresh()
    })
  }, [enabled, refresh])
}
