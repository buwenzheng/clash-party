import { gameAccelAddFromPath } from '@renderer/utils/game-accel-ipc'
import type { TFunction } from 'i18next'
import type {
  GameAccelConfig,
  GameAccelDiagnostic,
  GameCandidate,
  GameItem,
  GameSource,
  PlatformSetting
} from '../../../../shared/game/types'

export const DEFAULT_PLATFORMS = [
  { id: 'steam', name: 'Steam' },
  { id: 'epic', name: 'Epic Games' }
]

export const EMPTY_PLATFORM: PlatformSetting = {
  enable: false,
  extraDownload: [],
  extraDownloadKeyword: [],
  extraPlatform: [],
  removed: []
}

export const SPECIAL_PROXY_NAMES = new Set([
  'DIRECT',
  'REJECT',
  'REJECT-DROP',
  'PASS',
  'COMPATIBLE',
  'GLOBAL'
])

const SOURCE_PLATFORM: Partial<Record<GameSource, string>> = {
  steam: 'steam',
  epic: 'epic',
  gog: 'gog',
  ubisoft: 'ubisoft',
  ea: 'ea',
  battlenet: 'battlenet',
  riot: 'riot',
  xbox: 'xbox'
}

export function platformForSource(source: GameSource): string | undefined {
  return SOURCE_PLATFORM[source]
}

export function candidateKey(candidate: GameCandidate): string {
  return `${candidate.source}:${candidate.sourceId}`
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}

function normalizePath(value: string): string {
  return value.toLowerCase().replace(/\//g, '\\').replace(/\\+$/, '')
}

export function isCandidateAdded(candidate: GameCandidate, games: GameItem[]): boolean {
  const directory = normalizePath(candidate.directory)
  return games.some((game) =>
    [...game.match.directories, ...game.match.processPaths].some((value) => {
      const normalized = normalizePath(value)
      return normalized === directory || normalized.startsWith(`${directory}\\`)
    })
  )
}

export async function candidatesToGames(
  candidates: GameCandidate[],
  games: GameItem[]
): Promise<GameItem[]> {
  const additions: GameItem[] = []
  for (const candidate of candidates) {
    if (isCandidateAdded(candidate, [...games, ...additions])) continue
    const result = await gameAccelAddFromPath(candidate.directory)
    if (result.duplicate) continue
    additions.push({
      ...result.game,
      name: candidate.name,
      source: candidate.source,
      sourceId: candidate.sourceId,
      icon: result.game.icon ?? candidate.icon,
      match: { ...result.game.match, directories: [candidate.directory] }
    })
  }
  return additions
}

export function hasAccelTargets(config: GameAccelConfig): boolean {
  return (
    config.games.some((game) => game.enable) ||
    Object.values(config.platforms).some((platform) => platform.enable)
  )
}

export function diagnosticText(t: TFunction, diagnostic: GameAccelDiagnostic): string {
  const variant =
    diagnostic.code === 'PLATFORM_UPSTREAM_NOT_FOUND' && !diagnostic.params?.name ? '_NONE' : ''
  return t(`gameAccel.diag.${diagnostic.code}${variant}`, {
    ...diagnostic.params,
    defaultValue: diagnostic.message
  })
}

type DelayHistorySource = Pick<IMihomoProxy, 'history'> & Partial<Pick<IMihomoProxy, 'extra'>>

/** url-test groups record results under their test URL in `extra`, not in `history`. */
export function latestDelay(proxy: DelayHistorySource): number | undefined {
  const latest = [proxy.history ?? [], ...Object.values(proxy.extra ?? {}).map((e) => e.history)]
    .map((history) => history?.at(-1))
    .filter((entry): entry is IMihomoHistory => Boolean(entry))
    .sort((a, b) => Date.parse(b.time) - Date.parse(a.time))[0]
  return latest?.delay
}

export function nodeDelay(
  groups: IMihomoMixedGroup[] | undefined,
  name: string | undefined
): number | undefined {
  if (!name) return undefined
  for (const group of groups ?? []) {
    const item = group.all.find((proxy) => proxy.name === name)
    const delay = item ? latestDelay(item) : undefined
    if (delay !== undefined) return delay
  }
  return undefined
}

/** Game-oriented thresholds; the generic proxy page treats anything under 500 ms as good. */
export function delayTone(delay: number | undefined): 'default' | 'success' | 'warning' | 'danger' {
  if (delay === undefined) return 'default'
  if (delay <= 0 || delay >= 300) return 'danger'
  if (delay < 150) return 'success'
  return 'warning'
}

export function isRegionGroupName(config: GameAccelConfig, name: string): boolean {
  return Boolean(config.groupNames.regionPrefix) && name.startsWith(config.groupNames.regionPrefix)
}
