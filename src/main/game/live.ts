import { randomUUID } from 'node:crypto'
import { BrowserWindow } from 'electron'
import { GAME_ACCEL_LISTEN_CHANNELS } from '../../shared/game/ipc-channels'
import { normalizeDomain } from '../../shared/game/rule-utils'
import type {
  GameAccelConfig,
  GameAccelLiveState,
  GameTrafficTop,
  GeneratedRule,
  GeneratedSummary,
  GuardAlert
} from '../../shared/game/types'
import {
  aggregateCapture,
  connectionKey,
  connectionName,
  evaluateGuardHits,
  findCurrentGame,
  findGlobalGame,
  inferGuardLayer,
  isInGameWindow,
  resolveAntiCheatTarget,
  type GuardState
} from './live-utils'
import { addDirectDomains, loadGameAccelConfig, patchGameAccelConfig } from './store'

const GAME_SESSION_GRACE_MS = 10 * 60 * 1000
const GUARD_RETENTION_MS = 60 * 60 * 1000
const GLOBAL_VERIFY_INTERVAL_MS = 3000
const ANTI_CHEAT_VERIFY_INTERVAL_MS = 30 * 1000
const WARMUP_AFTER_RELOAD_MS = 5000
const WARMUP_ON_GAME_START_MIN_GAP_MS = 10 * 60 * 1000
let lastInfo: IMihomoConnectionsInfo | undefined
let latestInfo: IMihomoConnectionsInfo | undefined
let processing = false
let live: GameAccelLiveState = {
  updatedAt: 0,
  connections: 0,
  upload: 0,
  download: 0,
  uploadSpeed: 0,
  downloadSpeed: 0,
  captureActive: false,
  capture: [],
  alerts: []
}
let captureActive = false
let captureStartedAt = 0
let capturePreexisting = new Set<string>()
const captureFirstSeen = new Map<string, number>()
let alerts: GuardAlert[] = []
let lastNotifyAt = 0
let configCache: { at: number; config: GameAccelConfig } | undefined
let generated: Pick<GeneratedSummary, 'groupNames' | 'gamePolicies'> | undefined
let generatedRules: GeneratedRule[] = []
let globalGameId: string | undefined
let globalBusy = false
let lastGlobalVerifyAt = 0
let lastGameAt = 0
let lastGuardCleanup = 0
let pendingReload = false
let reloadBusy = false
let antiCheatBusy = false
let antiCheatTarget: string | undefined
let lastAntiCheatVerifyAt = 0
let warmupTimer: ReturnType<typeof setTimeout> | undefined
let lastWarmupAt = 0
const guardState: GuardState = { since: new Map(), alertAt: new Map() }

/**
 * Lazy url-test groups start on their first member and only re-test once traffic touches
 * them, so a fresh reload could route the first match through an arbitrary node.
 */
async function warmUpAutoGroup(): Promise<void> {
  const group = generated?.groupNames.auto
  if (!group) return
  lastWarmupAt = Date.now()
  try {
    const { mihomoGroupDelay } = await import('../core/mihomoApi')
    await mihomoGroupDelay(group)
  } catch {
    // The core may still be reloading; the url-test interval covers it later.
  }
}

function scheduleWarmUp(): void {
  clearTimeout(warmupTimer)
  warmupTimer = setTimeout(() => void warmUpAutoGroup(), WARMUP_AFTER_RELOAD_MS)
}

async function getConfig(): Promise<GameAccelConfig> {
  if (configCache && Date.now() - configCache.at < 2000) return configCache.config
  const config = await loadGameAccelConfig()
  configCache = { at: Date.now(), config }
  return config
}

export async function restorePendingGlobal(): Promise<void> {
  const config = await loadGameAccelConfig().catch(() => undefined)
  const pending = config?.pendingGlobalRestore
  if (!pending) {
    globalGameId = undefined
    return
  }
  try {
    const { mihomoChangeProxy, patchMihomoConfig } = await import('../core/mihomoApi')
    // Restore the mode first: this may start the core, after which GLOBAL can be selected again.
    await patchMihomoConfig({ mode: pending.mode })
    if (pending.global) {
      await mihomoChangeProxy('GLOBAL', pending.global).catch(() => undefined)
    }
    await patchGameAccelConfig({ pendingGlobalRestore: undefined })
    globalGameId = undefined
    lastGlobalVerifyAt = 0
    configCache = undefined
  } catch {
    // Keep the marker for the next startup attempt.
    globalGameId = undefined
    configCache = undefined
  }
}

async function handleGlobalFallback(
  config: GameAccelConfig,
  connections: IMihomoConnectionDetail[]
): Promise<void> {
  if (globalBusy) return
  globalBusy = true
  try {
    const active = config.enable ? findGlobalGame(config, connections) : undefined
    if (active) {
      if (globalGameId === active.id || config.pendingGlobalRestore) {
        globalGameId = active.id
        const now = Date.now()
        if (now - lastGlobalVerifyAt >= GLOBAL_VERIFY_INTERVAL_MS) {
          lastGlobalVerifyAt = now
          try {
            const { mihomoChangeProxy, mihomoMode, mihomoProxies, patchMihomoConfig } =
              await import('../core/mihomoApi')
            const target = generated?.groupNames.game || config.groupNames.game
            const [mode, proxies] = await Promise.all([mihomoMode(), mihomoProxies()])
            const global = proxies.proxies.GLOBAL
            const currentGlobal = global && 'now' in global ? global.now : undefined
            if (mode !== 'global' || currentGlobal !== target) {
              await mihomoChangeProxy('GLOBAL', target)
              await patchMihomoConfig({ mode: 'global' })
            }
          } catch {
            // Retry on the next verification interval.
          }
        }
        return
      }
      const { getControledMihomoConfig } = await import('../config')
      const { mihomoChangeProxy, mihomoProxies, patchMihomoConfig } =
        await import('../core/mihomoApi')
      const controlled = await getControledMihomoConfig()
      let originalGlobal = ''
      try {
        const global = (await mihomoProxies()).proxies.GLOBAL
        if (global && 'now' in global) originalGlobal = global.now
      } catch {
        // GLOBAL is unavailable in some core modes; mode restore still works.
      }
      await patchGameAccelConfig({
        pendingGlobalRestore: {
          mode: controlled.mode ?? 'rule',
          ...(originalGlobal ? { global: originalGlobal } : {}),
          gameId: active.id
        }
      })
      configCache = undefined
      try {
        await mihomoChangeProxy('GLOBAL', generated?.groupNames.game || config.groupNames.game)
        await patchMihomoConfig({ mode: 'global' })
        globalGameId = active.id
        lastGlobalVerifyAt = Date.now()
      } catch (error) {
        if (originalGlobal) {
          await mihomoChangeProxy('GLOBAL', originalGlobal).catch(() => undefined)
        }
        await patchGameAccelConfig({ pendingGlobalRestore: undefined }).catch(() => undefined)
        configCache = undefined
        throw error
      }
      return
    }
    if (globalGameId || config.pendingGlobalRestore) await restorePendingGlobal()
  } finally {
    globalBusy = false
  }
}

async function reconcileAntiCheat(
  config: GameAccelConfig,
  currentGame: GameAccelLiveState['currentGame'],
  now: number
): Promise<void> {
  const group = generated?.groupNames.antiCheat
  if (!config.enable || !group || antiCheatBusy) return
  const target = resolveAntiCheatTarget(
    currentGame?.id,
    generated?.gamePolicies ?? {},
    generated?.groupNames.game || config.groupNames.game
  )
  // Re-verify periodically: store-selected or a manual switch can move the selector.
  if (target === antiCheatTarget && now - lastAntiCheatVerifyAt < ANTI_CHEAT_VERIFY_INTERVAL_MS) {
    return
  }
  antiCheatBusy = true
  try {
    const { mihomoChangeProxy, mihomoProxies } = await import('../core/mihomoApi')
    const selector = (await mihomoProxies()).proxies[group]
    const selected = selector && 'now' in selector ? selector.now : undefined
    if (selector && selected !== target) await mihomoChangeProxy(group, target)
    antiCheatTarget = target
    lastAntiCheatVerifyAt = now
  } catch {
    // The core may be reloading; the next tick retries.
  } finally {
    antiCheatBusy = false
  }
}

function cleanupGuardMaps(config: GameAccelConfig, now: number): void {
  if (now - lastGuardCleanup < 60_000) return
  lastGuardCleanup = now
  const retention = Math.max(config.guard.cooldownMin * 60 * 1000, GUARD_RETENTION_MS)
  for (const [key, at] of guardState.alertAt) {
    if (now - at > retention) guardState.alertAt.delete(key)
  }
  for (const [key, at] of guardState.since) {
    if (now - at > GUARD_RETENTION_MS) guardState.since.delete(key)
  }
}

function evaluateGuard(
  config: GameAccelConfig,
  connections: IMihomoConnectionDetail[],
  now: number,
  inGame: boolean
): string[] {
  cleanupGuardMaps(config, now)
  const auto = config.guard.autoDirect
  const autoDirectHosts = new Set<string>()
  for (const hit of evaluateGuardHits(config.guard, connections, now, guardState)) {
    const alert: GuardAlert = {
      id: randomUUID(),
      ...hit,
      layer: inferGuardLayer(hit.host, generatedRules),
      suggestedAction: 'direct',
      at: now,
      ...(auto ? { handled: 'auto' as const } : {}),
      ...(auto && inGame ? { deferred: true } : {})
    }
    alerts = [alert, ...alerts].slice(0, 20)
    if (auto) {
      autoDirectHosts.add(hit.host)
      continue
    }
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send(GAME_ACCEL_LISTEN_CHANNELS.guardAlert, alert)
    }
  }
  return [...autoDirectHosts]
}

async function reloadCore(): Promise<void> {
  if (reloadBusy) return
  reloadBusy = true
  try {
    const { mihomoHotReloadConfig } = await import('../core/mihomoApi')
    await mihomoHotReloadConfig()
    pendingReload = false
    const { mainWindow } = await import('../window')
    mainWindow?.webContents.send(GAME_ACCEL_LISTEN_CHANNELS.updated)
  } finally {
    reloadBusy = false
  }
}

async function applyAutoDirectHosts(hosts: string[], inGame: boolean): Promise<void> {
  const domains = [
    ...new Set(hosts.map((host) => normalizeDomain(host)).filter((host): host is string => !!host))
  ]
  if (!domains.length) return
  await addDirectDomains(domains, 'guard')
  configCache = undefined
  // A hot reload can drop in-flight game sessions; the rule is saved and applied afterwards.
  if (inGame) {
    pendingReload = true
    return
  }
  await reloadCore()
}

function notifyLive(): void {
  if (Date.now() - lastNotifyAt < 1000) return
  lastNotifyAt = Date.now()
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send(GAME_ACCEL_LISTEN_CHANNELS.liveUpdated, live)
  }
}

async function processInfo(info: IMihomoConnectionsInfo): Promise<void> {
  const config = await getConfig()
  const connections = info.connections ?? []
  const now = Date.now()
  const currentGame = config.enable ? findCurrentGame(config, connections) : undefined
  if (
    currentGame &&
    !isInGameWindow(undefined, lastGameAt, now) &&
    now - lastWarmupAt > WARMUP_ON_GAME_START_MIN_GAP_MS
  ) {
    void warmUpAutoGroup()
  }
  if (currentGame) lastGameAt = now
  const inGame = isInGameWindow(currentGame, lastGameAt, now)
  if (config.enable && config.guard.enable) {
    const autoDirectHosts = evaluateGuard(config, connections, now, inGame)
    if (autoDirectHosts.length) {
      await applyAutoDirectHosts(autoDirectHosts, inGame).catch(() => undefined)
    }
  }
  if (pendingReload && !inGame) {
    await reloadCore().catch(() => undefined)
    alerts = alerts.map((alert) => (alert.deferred ? { ...alert, deferred: false } : alert))
  }
  await handleGlobalFallback(config, connections).catch(() => undefined)
  await reconcileAntiCheat(config, currentGame, now)
  const idle = !config.enable && !captureActive
  const shouldNotify =
    !idle || live.updatedAt === 0 || Boolean(live.currentGame) || live.captureActive
  live = {
    updatedAt: now,
    currentGame,
    connections: connections.length,
    upload: info.uploadTotal,
    download: info.downloadTotal,
    uploadSpeed: connections.reduce((sum, item) => sum + (item.uploadSpeed ?? 0), 0),
    downloadSpeed: connections.reduce((sum, item) => sum + (item.downloadSpeed ?? 0), 0),
    captureActive,
    capture: captureActive
      ? aggregateCapture(connections, now, capturePreexisting, captureFirstSeen)
      : [],
    alerts: [...alerts]
  }
  if (shouldNotify) notifyLive()
}

async function processLoop(): Promise<void> {
  processing = true
  try {
    while (latestInfo) {
      const info = latestInfo
      latestInfo = undefined
      lastInfo = info
      await processInfo(info).catch(() => undefined)
    }
  } finally {
    processing = false
  }
}

export function observeGameConnections(info: IMihomoConnectionsInfo): void {
  latestInfo = info
  if (!processing) void processLoop()
}

export function getGameLiveState(): GameAccelLiveState {
  return structuredClone(live)
}

export function getGuardAlerts(): GuardAlert[] {
  return structuredClone(alerts)
}

export function getTrafficTop(limit = 10): GameTrafficTop[] {
  const entries = new Map<string, GameTrafficTop>()
  for (const connection of lastInfo?.connections ?? []) {
    const host = connection.metadata.host || connection.metadata.destinationIP || 'unknown'
    const process = connectionName(connection)
    const key = `${host}|${process}`
    const entry = entries.get(key) ?? {
      host,
      process,
      connections: 0,
      upload: 0,
      download: 0,
      chain: connection.chains
    }
    entry.connections += 1
    entry.upload += connection.upload
    entry.download += connection.download
    entries.set(key, entry)
  }
  return [...entries.values()].sort((a, b) => b.download - a.download).slice(0, Math.max(1, limit))
}

export function startGameCapture(): void {
  captureStartedAt = Date.now()
  capturePreexisting = new Set(
    (lastInfo?.connections ?? []).map((connection) => connectionKey(connection))
  )
  captureFirstSeen.clear()
  captureActive = true
  live = { ...live, captureActive: true, capture: [] }
}

export function stopGameCapture(): void {
  captureActive = false
  captureStartedAt = 0
  capturePreexisting.clear()
  captureFirstSeen.clear()
  live = { ...live, captureActive: false, capture: [] }
}

export function handleGuardAlert(
  id: string,
  action: 'direct' | 'proxy' | 'ignored'
): GuardAlert | undefined {
  const alert = alerts.find((item) => item.id === id)
  if (!alert || alert.handled) return alert
  alert.handled = action
  live = { ...live, alerts: [...alerts] }
  return alert
}

export function isGameSessionActive(now = Date.now()): boolean {
  return Boolean(live.currentGame) || (lastGameAt > 0 && now - lastGameAt < GAME_SESSION_GRACE_MS)
}

export function setGeneratedSummary(summary: GeneratedSummary | undefined): void {
  generated = summary?.groupNames.game
    ? { groupNames: summary.groupNames, gamePolicies: summary.gamePolicies }
    : undefined
  generatedRules = summary?.rules ?? []
  antiCheatTarget = undefined
  lastAntiCheatVerifyAt = 0
  if (generated?.groupNames.auto) scheduleWarmUp()
  else clearTimeout(warmupTimer)
}

export { captureStartedAt }
