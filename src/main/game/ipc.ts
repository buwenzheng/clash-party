import { randomUUID } from 'node:crypto'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { app } from 'electron'
import {
  GAME_ACCEL_INVOKE_CHANNELS,
  GAME_ACCEL_LISTEN_CHANNELS
} from '../../shared/game/ipc-channels'
import type {
  GameAccelAddResult,
  GameAccelConfig,
  GameAccelConfigPatch,
  GameAccelDiagnostic,
  GameAccelLiveState,
  GameAccelPreview,
  GameAccelState,
  GameCandidate,
  GameItem,
  GameTrafficTop,
  GuardAlert,
  PlatformPreset
} from '../../shared/game/types'
import { DEFAULT_DELAY_TEST_CONCURRENCY } from '../../shared/appConfig'
import {
  mihomoChangeProxy,
  mihomoGroupDelay,
  mihomoGroups,
  mihomoHotReloadConfig,
  mihomoProxyDelay,
  mihomoUnfixedProxy
} from '../core/mihomoApi'
import { getAppConfig } from '../config'
import { mapWithConcurrency } from '../utils/concurrency'
import { mainWindow } from '../window'
import { isValidDomain, normalizeDomain } from '../../shared/game/rule-utils'
import {
  getGameLiveState,
  getGuardAlerts,
  getTrafficTop,
  handleGuardAlert as markGuardAlertHandled,
  startGameCapture,
  stopGameCapture
} from './live'
import { listBuiltinPresets, mergePlatformPreset } from './presets'
import { scanGameCandidates, saveGameScanCache } from './scan'
import {
  addDirectDomains,
  ignoreGuardHost,
  loadGameAccelConfig,
  mutateGameAccelConfig,
  patchGameAccelConfig
} from './store'
import { getGameAccelPreview, getGameAccelState, runGameAccelDiagnose } from './index'

function notifyUpdated(): void {
  mainWindow?.webContents.send(GAME_ACCEL_LISTEN_CHANNELS.updated)
}

function normalizePath(value: string): string {
  const resolved = path.resolve(value)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function isBodyInvalidError(error: unknown): boolean {
  if (typeof error === 'string') return error.includes('Body invalid')
  if (error && typeof error === 'object') {
    const value = error as { message?: string; response?: { data?: unknown } }
    return (
      value.message?.includes('Body invalid') === true ||
      String(value.response?.data ?? '').includes('Body invalid')
    )
  }
  return false
}

async function buildGameFromPath(input: string): Promise<GameItem> {
  if (!input.trim()) throw new Error('Game path is required')
  const target = path.resolve(input.trim())
  const info = await stat(target).catch(() => undefined)
  if (!info) throw new Error('Game path does not exist')

  let icon: string | undefined
  try {
    const image = await app.getFileIcon(target, { size: 'normal' })
    if (!image.isEmpty()) icon = image.toDataURL()
  } catch {
    // Icon extraction is best-effort.
  }

  const now = Date.now()
  if (info.isDirectory()) {
    return {
      id: randomUUID(),
      name: path.basename(target) || target,
      source: 'manual',
      enable: true,
      match: {
        directories: [target],
        processNames: [],
        processPaths: [],
        domains: [],
        ipCidrs: []
      },
      policy: 'inherit',
      routeMode: 'process',
      icon,
      createdAt: now,
      updatedAt: now
    }
  }

  if (!info.isFile() || path.extname(target).toLowerCase() !== '.exe') {
    throw new Error('Only .exe files or game folders are supported')
  }

  return {
    id: randomUUID(),
    name: path.basename(target, path.extname(target)),
    source: 'manual',
    enable: true,
    match: {
      directories: [path.dirname(target)],
      processNames: [path.basename(target)],
      processPaths: [target],
      domains: [],
      ipCidrs: []
    },
    policy: 'inherit',
    routeMode: 'process',
    icon,
    createdAt: now,
    updatedAt: now
  }
}

export async function gameAccelAddFromPath(filePath: string): Promise<GameAccelAddResult> {
  const game = await buildGameFromPath(filePath)
  const config = await loadGameAccelConfig()
  const targetPaths = new Set(
    [...game.match.processPaths, ...game.match.directories].map(normalizePath)
  )
  const existing = config.games.find((item) =>
    [...item.match.processPaths, ...item.match.directories]
      .map(normalizePath)
      .some((value) => targetPaths.has(value))
  )
  return existing ? { game: existing, duplicate: true } : { game, duplicate: false }
}

export async function gameAccelScan(): Promise<GameCandidate[]> {
  const candidates = await scanGameCandidates()
  for (const candidate of candidates.slice(0, 100)) {
    try {
      const target = candidate.executables[0] ?? candidate.directory
      const image = await app.getFileIcon(target, { size: 'normal' })
      if (!image.isEmpty()) candidate.icon = image.toDataURL()
    } catch {
      // Icon extraction is best-effort.
    }
  }
  await saveGameScanCache(candidates).catch(() => undefined)
  return candidates
}

export async function gameAccelGetLiveState(): Promise<GameAccelLiveState> {
  return getGameLiveState()
}

export async function gameAccelStartCapture(): Promise<void> {
  startGameCapture()
}

export async function gameAccelStopCapture(): Promise<void> {
  stopGameCapture()
}

export async function gameAccelGuardAlerts(): Promise<GuardAlert[]> {
  return getGuardAlerts()
}

export async function gameAccelTrafficTop(limit = 10): Promise<GameTrafficTop[]> {
  return getTrafficTop(limit)
}

export async function gameAccelMarkHost(host: string, action: 'direct' | 'proxy'): Promise<void> {
  if (!isValidDomain(host)) throw new Error('Invalid host')
  const domain = normalizeDomain(host)
  if (!domain) throw new Error('Invalid host')
  if (action === 'direct') {
    await addDirectDomains([domain], 'user')
  } else {
    await mutateGameAccelConfig((current) => ({
      ...current,
      customDirect: current.customDirect.filter((entry) => entry.value !== domain),
      customProxy: [
        ...new Set([...current.customProxy.filter((value) => value !== domain), domain])
      ]
    }))
  }
  await mihomoHotReloadConfig()
  notifyUpdated()
}

export async function gameAccelHandleGuardAlert(
  id: string,
  action: 'direct' | 'proxy' | 'ignored'
): Promise<GuardAlert | undefined> {
  const current = getGuardAlerts().find((alert) => alert.id === id)
  if (!current || current.handled) return current
  if (action === 'direct' || action === 'proxy') {
    await gameAccelMarkHost(current.host, action)
  } else {
    const domain = normalizeDomain(current.host) || current.host.trim().toLowerCase()
    if (domain) await ignoreGuardHost(domain)
    notifyUpdated()
  }
  return markGuardAlertHandled(id, action) ?? current
}

function resolveGroupName(
  state: Awaited<ReturnType<typeof getGameAccelState>>,
  kind: 'game' | 'platform' | 'download',
  requested?: string
): string {
  const configured = state.config.groupNames[kind]
  const compiled = state.lastCompile?.groupNames[kind]
  if (!requested) return compiled || configured
  return requested === configured ? compiled || requested : requested
}

async function optimizeViaAutoGroup(
  gameGroup: string,
  autoGroup: string
): Promise<string | undefined> {
  const groups = await mihomoGroups()
  const auto = groups.find((item) => item.name === autoGroup)
  if (!auto || !groups.some((item) => item.name === gameGroup)) return undefined
  let delays: IMihomoGroupDelay = {}
  try {
    delays = await mihomoGroupDelay(autoGroup, auto.testUrl)
  } catch {
    return undefined
  }
  if (!Object.values(delays).some((delay) => delay > 0)) return undefined
  // Keep the game group on the auto selector so later re-tests can switch nodes by themselves.
  await mihomoChangeProxy(gameGroup, autoGroup)
  const refreshed = (await mihomoGroups()).find((item) => item.name === autoGroup)
  return refreshed?.now || autoGroup
}

export async function gameAccelOptimizeGroup(groupName: string): Promise<string | undefined> {
  const state = await getGameAccelState()
  const target = resolveGroupName(state, 'game', groupName)
  if (!target) throw new Error('Group name is required')
  const autoGroup = state.lastCompile?.groupNames.auto
  if (autoGroup && target === resolveGroupName(state, 'game')) {
    const best = await optimizeViaAutoGroup(target, autoGroup)
    if (best) return best
  }
  const groups = await mihomoGroups()
  const group = groups.find((item) => item.name === target)
  if (!group) throw new Error('Group not found')
  const { delayTestConcurrency } = await getAppConfig()
  const concurrency =
    delayTestConcurrency && delayTestConcurrency > 0
      ? delayTestConcurrency
      : DEFAULT_DELAY_TEST_CONCURRENCY
  const delays = await mapWithConcurrency(group.all, concurrency, async (proxy) => {
    try {
      const result = await mihomoProxyDelay(
        proxy.name,
        group.testUrl,
        'provider-name' in proxy ? proxy['provider-name'] : undefined
      )
      return { name: proxy.name, delay: result.delay }
    } catch {
      return { name: proxy.name, delay: undefined }
    }
  })
  let best: string | undefined
  let bestDelay = Number.POSITIVE_INFINITY
  for (const item of delays) {
    if (typeof item.delay === 'number' && item.delay > 0 && item.delay < bestDelay) {
      best = item.name
      bestDelay = item.delay
    }
  }
  if (!best) return undefined
  await mihomoChangeProxy(target, best)
  return best
}

export async function gameAccelSetPlatformDirect(): Promise<void> {
  const state = await getGameAccelState()
  await mihomoChangeProxy(resolveGroupName(state, 'platform'), 'DIRECT')
}

export async function gameAccelRestoreAuto(): Promise<void> {
  const state = await getGameAccelState()
  try {
    await mihomoUnfixedProxy(resolveGroupName(state, 'platform'))
  } catch (error) {
    if (!isBodyInvalidError(error)) throw error
  }
}

export async function gameAccelGetConfig(): Promise<GameAccelConfig> {
  return loadGameAccelConfig()
}

// Read only by the live connection monitor, so changing them never needs a core reload.
const RUNTIME_ONLY_KEYS = new Set<keyof GameAccelConfig>(['guard', 'session'])

export async function gameAccelPatchConfig(patch: GameAccelConfigPatch): Promise<void> {
  // pendingGlobalRestore is owned by the main process; never let a stale renderer draft erase it.
  const safePatch = { ...patch }
  delete safePatch.pendingGlobalRestore
  delete safePatch.version
  const keys = Object.keys(safePatch) as (keyof GameAccelConfig)[]
  if (!keys.length) return
  await patchGameAccelConfig(safePatch)
  if (keys.some((key) => !RUNTIME_ONLY_KEYS.has(key))) await mihomoHotReloadConfig()
  notifyUpdated()
}

export async function gameAccelSetEnable(enable: boolean): Promise<GameAccelDiagnostic[]> {
  await patchGameAccelConfig({ enable })
  await mihomoHotReloadConfig()
  notifyUpdated()
  return runGameAccelDiagnose()
}

export async function gameAccelUpsertGame(game: GameItem): Promise<void> {
  const now = Date.now()
  await mutateGameAccelConfig((current) => {
    const games = [...current.games]
    const index = games.findIndex((item) => item.id === game.id)
    if (index >= 0) {
      games[index] = { ...game, createdAt: games[index].createdAt, updatedAt: now }
    } else {
      games.push({ ...game, createdAt: game.createdAt || now, updatedAt: now })
    }
    return { ...current, games }
  })
  await mihomoHotReloadConfig()
  notifyUpdated()
}

export async function gameAccelRemoveGame(id: string): Promise<void> {
  await mutateGameAccelConfig((current) => ({
    ...current,
    games: current.games.filter((game) => game.id !== id)
  }))
  await mihomoHotReloadConfig()
  notifyUpdated()
}

export async function gameAccelPreview(): Promise<GameAccelPreview> {
  return getGameAccelPreview()
}

export async function gameAccelDiagnose(): Promise<GameAccelDiagnostic[]> {
  return runGameAccelDiagnose()
}

export async function gameAccelGetPresets(): Promise<PlatformPreset[]> {
  const config = await loadGameAccelConfig()
  return listBuiltinPresets().map((preset) =>
    mergePlatformPreset(preset, config.platforms[preset.id])
  )
}

export async function gameAccelGetState(): Promise<GameAccelState> {
  return getGameAccelState()
}

export const gameAccelHandlers = {
  [GAME_ACCEL_INVOKE_CHANNELS.getConfig]: gameAccelGetConfig,
  [GAME_ACCEL_INVOKE_CHANNELS.patchConfig]: gameAccelPatchConfig,
  [GAME_ACCEL_INVOKE_CHANNELS.setEnable]: gameAccelSetEnable,
  [GAME_ACCEL_INVOKE_CHANNELS.upsertGame]: gameAccelUpsertGame,
  [GAME_ACCEL_INVOKE_CHANNELS.removeGame]: gameAccelRemoveGame,
  [GAME_ACCEL_INVOKE_CHANNELS.addFromPath]: gameAccelAddFromPath,
  [GAME_ACCEL_INVOKE_CHANNELS.scan]: gameAccelScan,
  [GAME_ACCEL_INVOKE_CHANNELS.getLiveState]: gameAccelGetLiveState,
  [GAME_ACCEL_INVOKE_CHANNELS.startCapture]: gameAccelStartCapture,
  [GAME_ACCEL_INVOKE_CHANNELS.stopCapture]: gameAccelStopCapture,
  [GAME_ACCEL_INVOKE_CHANNELS.guardAlerts]: gameAccelGuardAlerts,
  [GAME_ACCEL_INVOKE_CHANNELS.trafficTop]: gameAccelTrafficTop,
  [GAME_ACCEL_INVOKE_CHANNELS.handleGuardAlert]: gameAccelHandleGuardAlert,
  [GAME_ACCEL_INVOKE_CHANNELS.markHost]: gameAccelMarkHost,
  [GAME_ACCEL_INVOKE_CHANNELS.optimizeGroup]: gameAccelOptimizeGroup,
  [GAME_ACCEL_INVOKE_CHANNELS.setPlatformDirect]: gameAccelSetPlatformDirect,
  [GAME_ACCEL_INVOKE_CHANNELS.restoreAuto]: gameAccelRestoreAuto,
  [GAME_ACCEL_INVOKE_CHANNELS.preview]: gameAccelPreview,
  [GAME_ACCEL_INVOKE_CHANNELS.diagnose]: gameAccelDiagnose,
  [GAME_ACCEL_INVOKE_CHANNELS.getPresets]: gameAccelGetPresets,
  [GAME_ACCEL_INVOKE_CHANNELS.getState]: gameAccelGetState
}
