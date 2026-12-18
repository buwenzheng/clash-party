import path from 'node:path'
import type {
  CaptureProcess,
  GameAccelConfig,
  GameAccelGuardConfig,
  GameAccelLiveState,
  GeneratedRule,
  GeneratedRuleLayer
} from '../../shared/game/types'

/** How long without a detected game before deferred core reloads are applied. */
export const DEFERRED_RELOAD_IDLE_MS = 60 * 1000

type GameEntry = GameAccelConfig['games'][number]

export function normalizeProcessPath(value: string): string {
  return value.trim().toLowerCase().replace(/\\/g, '/').replace(/\/+$/, '')
}

export function connectionKey(connection: IMihomoConnectionDetail): string {
  return connection.metadata.processPath || connection.metadata.process || connection.id
}

export function connectionName(connection: IMihomoConnectionDetail): string {
  return (
    connection.metadata.process ||
    path.basename((connection.metadata.processPath || '').replace(/\\/g, '/')) ||
    connection.metadata.host ||
    'unknown'
  )
}

export function guardHost(value: string): string {
  return value.trim().toLowerCase().replace(/\.$/, '')
}

export function matchesGame(game: GameEntry, connection: IMihomoConnectionDetail): boolean {
  const processName = connection.metadata.process.toLowerCase()
  const processPath = normalizeProcessPath(connection.metadata.processPath)
  if (game.match.processNames.some((name) => name.toLowerCase() === processName)) return true
  if (!processPath) return false
  if (game.match.processPaths.some((value) => normalizeProcessPath(value) === processPath)) {
    return true
  }
  return game.match.directories.some((directory) => {
    const base = normalizeProcessPath(directory)
    return Boolean(base && processPath.startsWith(`${base}/`))
  })
}

export function findCurrentGame(
  config: GameAccelConfig,
  connections: IMihomoConnectionDetail[]
): GameAccelLiveState['currentGame'] {
  for (const game of config.games.filter((item) => item.enable)) {
    const matched = connections.filter((connection) => matchesGame(game, connection))
    if (!matched.length) continue
    // chains[0] is the concrete outbound; pick the one carrying the most traffic.
    const traffic = new Map<string, number>()
    for (const connection of matched) {
      const node = connection.chains[0]
      if (!node) continue
      traffic.set(node, (traffic.get(node) ?? 0) + connection.download + connection.upload + 1)
    }
    const node = [...traffic.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
    return { id: game.id, name: game.name, ...(node ? { node } : {}) }
  }
  return undefined
}

export function findGlobalGame(
  config: GameAccelConfig,
  connections: IMihomoConnectionDetail[]
): GameEntry | undefined {
  return config.games.find(
    (game) =>
      game.enable &&
      game.routeMode === 'global' &&
      connections.some((connection) => matchesGame(game, connection))
  )
}

export function aggregateCapture(
  connections: IMihomoConnectionDetail[],
  now: number,
  preexisting: Set<string>,
  firstSeen: Map<string, number>
): CaptureProcess[] {
  const entries = new Map<
    string,
    {
      process: string
      processPath: string
      connections: number
      udp: number
      upload: number
      download: number
      countries: Set<string>
    }
  >()
  for (const connection of connections) {
    const key = connectionKey(connection)
    const existing = entries.get(key) ?? {
      process: connectionName(connection),
      processPath: connection.metadata.processPath,
      connections: 0,
      udp: 0,
      upload: 0,
      download: 0,
      countries: new Set<string>()
    }
    existing.connections += 1
    if (connection.metadata.network === 'udp') existing.udp += 1
    existing.upload += connection.upload
    existing.download += connection.download
    const country =
      connection.metadata.destinationGeoIP?.find((value) => value && value !== 'LAN') ??
      connection.metadata.destinationIPASN
    if (country) existing.countries.add(country)
    entries.set(key, existing)
    if (!firstSeen.has(key)) firstSeen.set(key, now)
  }
  return [...entries.entries()]
    .map(([key, entry]) => {
      const seenBefore = preexisting.has(key)
      return {
        process: entry.process,
        processPath: entry.processPath,
        connections: entry.connections,
        udpRatio: entry.connections ? entry.udp / entry.connections : 0,
        countries: [...entry.countries].slice(0, 5),
        upload: entry.upload,
        download: entry.download,
        firstSeen: firstSeen.get(key) ?? now,
        preexisting: seenBefore,
        suggested: !seenBefore,
        suggestedRouteMode: 'process' as const
      }
    })
    .sort((a, b) => b.download - a.download)
    .slice(0, 50)
}

export function inferGuardLayer(
  host: string,
  generatedRules: GeneratedRule[]
): GeneratedRuleLayer | 'unknown' {
  for (const item of generatedRules) {
    const [type, value] = item.rule.split(',')
    if (!value) continue
    if (type === 'DOMAIN' && host === value) return item.layer
    if (type === 'DOMAIN-SUFFIX' && (host === value || host.endsWith(`.${value}`))) {
      return item.layer
    }
    if (type === 'DOMAIN-KEYWORD' && host.includes(value)) return item.layer
  }
  return 'unknown'
}

export interface GuardState {
  since: Map<string, number>
  alertAt: Map<string, number>
}

export interface GuardHit {
  host: string
  process: string
  chain: string[]
  download: number
  speed: number
}

/** Proxied connections that crossed the guard thresholds and are out of cooldown. */
export function evaluateGuardHits(
  guard: GameAccelGuardConfig,
  connections: IMihomoConnectionDetail[],
  now: number,
  state: GuardState
): GuardHit[] {
  const ignored = new Set(guard.ignored)
  const hits: GuardHit[] = []
  for (const connection of connections) {
    const host = connection.metadata.host ? guardHost(connection.metadata.host) : ''
    if (!host || ignored.has(host)) continue
    const proxied = connection.chains.length > 0 && !connection.chains.includes('DIRECT')
    if (!proxied) continue
    const speed = connection.downloadSpeed ?? 0
    const download = connection.download
    const speedHit = speed >= guard.speedThresholdMBps * 1024 * 1024
    const totalHit = download >= guard.totalThresholdMB * 1024 * 1024
    const key = `${host}|${connectionName(connection)}`
    if (!speedHit && !totalHit) {
      state.since.delete(key)
      continue
    }
    const since = state.since.get(key) ?? now
    state.since.set(key, since)
    const duration = speedHit && !totalHit ? guard.speedDurationSec * 1000 : 0
    if (now - since < duration) continue
    const last = state.alertAt.get(key) ?? 0
    if (last && now - last < guard.cooldownMin * 60 * 1000) continue
    state.alertAt.set(key, now)
    hits.push({
      host,
      process: connectionName(connection),
      chain: connection.chains,
      download,
      speed
    })
  }
  return hits
}

/** Anti-cheat services follow the running game's outbound, otherwise the game group. */
export function resolveAntiCheatTarget(
  currentGameId: string | undefined,
  gamePolicies: Record<string, string>,
  gameGroup: string
): string {
  return (currentGameId && gamePolicies[currentGameId]) || gameGroup
}

export function isInGameWindow(
  currentGame: GameAccelLiveState['currentGame'],
  lastGameAt: number,
  now: number
): boolean {
  return Boolean(currentGame) || (lastGameAt > 0 && now - lastGameAt < DEFERRED_RELOAD_IDLE_MS)
}
