import { describe, expect, it } from 'vitest'
import { createDefaultGameAccelConfig, DEFAULT_GAME_ACCEL_GUARD } from '../../shared/game/constants'
import type { GameAccelConfig } from '../../shared/game/types'
import {
  aggregateCapture,
  DEFERRED_RELOAD_IDLE_MS,
  evaluateGuardHits,
  findCurrentGame,
  isInGameWindow,
  matchesGame,
  resolveAntiCheatTarget,
  type GuardState
} from './live-utils'

function connection(
  overrides: Partial<IMihomoConnectionDetail['metadata']> & {
    id?: string
    chains?: string[]
    download?: number
    upload?: number
    downloadSpeed?: number
  } = {}
): IMihomoConnectionDetail {
  const { id, chains, download, upload, downloadSpeed, ...metadata } = overrides
  return {
    id: id ?? 'c1',
    isActive: true,
    metadata: {
      network: 'udp',
      type: 'Tun',
      sourceIP: '',
      sourceGeoIP: [],
      sourceIPASN: '',
      destinationIP: '1.2.3.4',
      destinationGeoIP: ['JP'],
      destinationIPASN: '',
      sourcePort: '',
      destinationPort: '',
      inboundIP: '',
      inboundPort: '',
      inboundName: '',
      inboundUser: '',
      host: '',
      dnsMode: '',
      uid: 0,
      process: '',
      processPath: '',
      specialProxy: '',
      specialRules: '',
      remoteDestination: '',
      dscp: 0,
      sniffHost: '',
      ...metadata
    },
    upload: upload ?? 0,
    download: download ?? 0,
    downloadSpeed,
    start: '',
    chains: chains ?? ['DIRECT'],
    providerChains: [],
    rule: '',
    rulePayload: ''
  }
}

function configWithGame(directory: string): GameAccelConfig {
  const config = createDefaultGameAccelConfig()
  config.enable = true
  config.games = [
    {
      id: 'apex',
      name: 'Apex Legends',
      source: 'steam',
      enable: true,
      match: {
        directories: [directory],
        processNames: [],
        processPaths: [],
        domains: [],
        ipCidrs: []
      },
      policy: 'inherit',
      routeMode: 'process',
      createdAt: 1,
      updatedAt: 1
    }
  ]
  return config
}

describe('matchesGame', () => {
  it('matches install directories regardless of separator style and case', () => {
    const game = configWithGame('D:/Games/Apex/').games[0]
    expect(matchesGame(game, connection({ processPath: 'd:\\games\\apex\\r5apex.exe' }))).toBe(true)
    expect(matchesGame(game, connection({ processPath: 'D:\\Games\\Apex Legends 2\\x.exe' }))).toBe(
      false
    )
  })

  it('matches process names case-insensitively', () => {
    const game = configWithGame('D:\\Other').games[0]
    game.match.processNames = ['R5Apex.exe']
    expect(matchesGame(game, connection({ process: 'r5apex.exe' }))).toBe(true)
  })
})

describe('findCurrentGame', () => {
  it('reports the outbound node carrying the most game traffic', () => {
    const config = configWithGame('D:\\Games\\Apex')
    const processPath = 'D:\\Games\\Apex\\r5apex.exe'
    const current = findCurrentGame(config, [
      connection({ id: 'a', processPath, chains: ['日本 01', '🎮 游戏加速'], download: 10 }),
      connection({ id: 'b', processPath, chains: ['香港 01', '🎮 游戏加速'], download: 5000 }),
      connection({ id: 'c', processPath: 'C:\\x.exe', chains: ['美国 01'], download: 99999 })
    ])
    expect(current).toEqual({ id: 'apex', name: 'Apex Legends', node: '香港 01' })
  })
})

describe('aggregateCapture', () => {
  it('keeps the first time a process was seen across refreshes', () => {
    const firstSeen = new Map<string, number>()
    const items = [connection({ processPath: 'C:\\game.exe', process: 'game.exe' })]
    expect(aggregateCapture(items, 1000, new Set(), firstSeen)[0].firstSeen).toBe(1000)
    const later = aggregateCapture(items, 5000, new Set(), firstSeen)[0]
    expect(later.firstSeen).toBe(1000)
    expect(later.suggested).toBe(true)
  })

  it('marks processes that existed before capture as not suggested', () => {
    const items = [connection({ processPath: 'C:\\chrome.exe', process: 'chrome.exe' })]
    const [entry] = aggregateCapture(items, 1, new Set(['C:\\chrome.exe']), new Map())
    expect(entry.preexisting).toBe(true)
    expect(entry.suggested).toBe(false)
  })
})

describe('evaluateGuardHits', () => {
  const guard = { ...DEFAULT_GAME_ACCEL_GUARD, ignored: [] }
  const mb = 1024 * 1024

  it('requires sustained speed and then applies a cooldown', () => {
    const state: GuardState = { since: new Map(), alertAt: new Map() }
    const fast = connection({
      host: 'cdn.example.com',
      process: 'steam.exe',
      chains: ['香港 01'],
      downloadSpeed: 6 * mb,
      download: mb
    })
    expect(evaluateGuardHits(guard, [fast], 0, state)).toHaveLength(0)
    expect(evaluateGuardHits(guard, [fast], 10_000, state)).toHaveLength(1)
    expect(evaluateGuardHits(guard, [fast], 20_000, state)).toHaveLength(0)
  })

  it('fires immediately once the total threshold is exceeded and ignores direct traffic', () => {
    const state: GuardState = { since: new Map(), alertAt: new Map() }
    const big = connection({ host: 'big.example.com', chains: ['香港 01'], download: 300 * mb })
    const direct = connection({
      host: 'direct.example.com',
      chains: ['DIRECT'],
      download: 900 * mb
    })
    const hits = evaluateGuardHits(guard, [big, direct], 0, state)
    expect(hits.map((hit) => hit.host)).toEqual(['big.example.com'])
  })
})

describe('session helpers', () => {
  it('resolves the anti-cheat selector target from the running game', () => {
    const policies = { apex: '香港 01', cs2: '🎮 游戏加速' }
    expect(resolveAntiCheatTarget('apex', policies, '🎮 游戏加速')).toBe('香港 01')
    expect(resolveAntiCheatTarget(undefined, policies, '🎮 游戏加速')).toBe('🎮 游戏加速')
    expect(resolveAntiCheatTarget('unknown', policies, '🎮 游戏加速')).toBe('🎮 游戏加速')
  })

  it('keeps the in-game window open briefly after the game disappears', () => {
    const game = { id: 'apex', name: 'Apex' }
    expect(isInGameWindow(game, 0, 0)).toBe(true)
    expect(isInGameWindow(undefined, 1000, 1000 + DEFERRED_RELOAD_IDLE_MS - 1)).toBe(true)
    expect(isInGameWindow(undefined, 1000, 1000 + DEFERRED_RELOAD_IDLE_MS)).toBe(false)
    expect(isInGameWindow(undefined, 0, 5)).toBe(false)
  })
})
