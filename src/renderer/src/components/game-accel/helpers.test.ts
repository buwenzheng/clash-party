import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'
import { createDefaultGameAccelConfig } from '../../../../shared/game/constants'
import type { GameCandidate, GameItem } from '../../../../shared/game/types'
import {
  delayTone,
  diagnosticText,
  hasAccelTargets,
  isCandidateAdded,
  latestDelay,
  nodeDelay,
  platformForSource
} from './helpers'

function game(paths: Partial<GameItem['match']>): GameItem {
  return {
    id: 'g',
    name: 'Game',
    source: 'manual',
    enable: true,
    policy: 'inherit',
    routeMode: 'process',
    createdAt: 0,
    updatedAt: 0,
    match: {
      directories: [],
      processNames: [],
      processPaths: [],
      domains: [],
      ipCidrs: [],
      ...paths
    }
  }
}

const candidate: GameCandidate = {
  source: 'steam',
  sourceId: '1',
  name: 'Apex',
  directory: 'D:/Steam/steamapps/common/Apex Legends/',
  executables: [],
  added: false
}

describe('isCandidateAdded', () => {
  it('matches directories and executables regardless of slashes and case', () => {
    expect(
      isCandidateAdded(candidate, [
        game({ directories: ['d:\\steam\\steamapps\\common\\apex legends'] })
      ])
    ).toBe(true)
    expect(
      isCandidateAdded(candidate, [
        game({ processPaths: ['D:\\Steam\\steamapps\\common\\Apex Legends\\r5apex.exe'] })
      ])
    ).toBe(true)
    expect(
      isCandidateAdded(candidate, [game({ directories: ['D:\\Steam\\steamapps\\common\\Apex'] })])
    ).toBe(false)
  })
})

describe('diagnosticText', () => {
  const t = ((key: string, options: Record<string, unknown>) =>
    `${key}|${JSON.stringify(options)}`) as unknown as TFunction

  it('passes params and falls back to the English message', () => {
    expect(
      diagnosticText(t, {
        level: 'info',
        code: 'REGION_EMPTY',
        message: 'Region has no nodes',
        params: { region: '香港' }
      })
    ).toBe('gameAccel.diag.REGION_EMPTY|{"region":"香港","defaultValue":"Region has no nodes"}')
  })

  it('uses a dedicated key when no upstream group exists at all', () => {
    expect(
      diagnosticText(t, { level: 'warning', code: 'PLATFORM_UPSTREAM_NOT_FOUND', message: 'm' })
    ).toMatch(/^gameAccel\.diag\.PLATFORM_UPSTREAM_NOT_FOUND_NONE\|/)
  })
})

describe('setup helpers', () => {
  it('detects whether anything is selected for acceleration', () => {
    const config = createDefaultGameAccelConfig()
    expect(hasAccelTargets(config)).toBe(false)
    expect(
      hasAccelTargets({
        ...config,
        platforms: {
          steam: {
            enable: true,
            extraDownload: [],
            extraDownloadKeyword: [],
            extraPlatform: [],
            removed: []
          }
        }
      })
    ).toBe(true)
    expect(hasAccelTargets({ ...config, games: [game({})] })).toBe(true)
  })

  it('maps launcher sources to platform presets', () => {
    expect(platformForSource('riot')).toBe('riot')
    expect(platformForSource('battlenet')).toBe('battlenet')
    expect(platformForSource('manual')).toBeUndefined()
    expect(platformForSource('capture')).toBeUndefined()
  })
})

describe('delay helpers', () => {
  const history = (delay: number, time: string): IMihomoHistory[] => [{ delay, time }]

  it('prefers the newest result across default and per-URL histories', () => {
    expect(latestDelay({ history: [] })).toBeUndefined()
    expect(
      latestDelay({
        history: history(80, '2026-12-18T07:00:00Z'),
        extra: { 'https://t': { alive: true, history: history(42, '2026-12-18T07:05:00Z') } }
      })
    ).toBe(42)
  })

  it('finds the resolved node in any group', () => {
    const groups = [
      { name: 'A', all: [{ name: 'A1', history: [] }] },
      { name: 'B', all: [{ name: 'HK', history: history(55, '2026-12-18T07:00:00Z') }] }
    ] as unknown as IMihomoMixedGroup[]
    expect(nodeDelay(groups, 'HK')).toBe(55)
    expect(nodeDelay(groups, 'A1')).toBeUndefined()
    expect(nodeDelay(groups, undefined)).toBeUndefined()
  })

  it('grades latency for games', () => {
    expect(delayTone(undefined)).toBe('default')
    expect(delayTone(0)).toBe('danger')
    expect(delayTone(60)).toBe('success')
    expect(delayTone(200)).toBe('warning')
    expect(delayTone(420)).toBe('danger')
  })
})
