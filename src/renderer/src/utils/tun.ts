import type { TFunction } from 'i18next'

export type TunPermissionResult = 'granted' | 'restarting' | 'denied'

export async function ensureTunPermission(t: TFunction): Promise<TunPermissionResult> {
  const { ipcRenderer } = window.electron
  try {
    const hasPermissions = await ipcRenderer.invoke('checkMihomoCorePermissions')
    if (hasPermissions) return 'granted'

    if (window.electron.process.platform === 'win32') {
      const confirmed = await ipcRenderer.invoke('showTunPermissionDialog')
      if (!confirmed) return 'denied'
      try {
        const notification = new Notification(t('tun.permissions.restarting'))
        await ipcRenderer.invoke('restartAsAdmin')
        notification.close()
        return 'restarting'
      } catch (error) {
        console.error('Failed to restart as admin:', error)
        await ipcRenderer.invoke('showErrorDialog', t('tun.permissions.failed'), String(error))
        return 'denied'
      }
    }

    try {
      await ipcRenderer.invoke('requestTunPermissions')
    } catch (error) {
      console.warn('Permission grant failed:', error)
      await ipcRenderer.invoke('showErrorDialog', t('tun.permissions.failed'), String(error))
      return 'denied'
    }
  } catch (error) {
    console.warn('Permission check failed:', error)
  }
  return 'granted'
}

export async function refreshAutoRunAfterTunEnabled(): Promise<void> {
  const autoRunEnabled = await window.electron.ipcRenderer.invoke('checkAutoRun')
  if (autoRunEnabled) {
    await window.electron.ipcRenderer.invoke('enableAutoRun')
  }
}

export function notifyTunChanged(): void {
  window.electron.ipcRenderer.send('updateFloatingWindow')
  window.electron.ipcRenderer.send('updateTrayMenu')
}

/** Grants permissions if needed, then turns TUN on the same way as the sidebar switch. */
export async function enableTun(
  t: TFunction,
  patchControledMihomoConfig: (value: Partial<IMihomoConfig>) => Promise<void>
): Promise<TunPermissionResult> {
  const permission = await ensureTunPermission(t)
  if (permission !== 'granted') return permission
  await patchControledMihomoConfig({ tun: { enable: true }, dns: { enable: true } })
  await refreshAutoRunAfterTunEnabled()
  notifyTunChanged()
  return 'granted'
}
