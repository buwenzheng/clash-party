import { describe, expect, it } from 'vitest'
import { migrateGameAccelConfig } from './config'

describe('migrateGameAccelConfig', () => {
  it('fills defaults for missing fields', () => {
    const config = migrateGameAccelConfig({})
    expect(config.version).toBe(2)
    expect(config.enable).toBe(false)
    expect(config.groupNames.auto).toBe('🎮 自动优选')
    expect(config.groupNames.antiCheat).toBe('🛡️ 反作弊')
    expect(config.regions.map((region) => region.name)).toEqual([
      '香港',
      '台湾',
      '日本',
      '新加坡',
      '韩国',
      '美国'
    ])
    expect(config.mode).toBe('overlay')
    expect(config.downloadViaProxy).toBe(false)
    expect(config.tuning.downloadDns).toBe(true)
    expect(config.tuning.ensureSniffer).toBe(true)
    expect(config.tuning.gameFakeIpFilter).toBe(false)
    expect(config.guard.ignored).toEqual([])
  })

  it('migrates game defaults and inherits antiCheatPolicy', () => {
    const config = migrateGameAccelConfig({
      antiCheatPolicy: { eac: 'follow', vanguard: 'direct' },
      games: [
        {
          id: 'apex',
          name: 'Apex Legends',
          source: 'steam',
          match: { directories: ['D:\\Apex'] }
        }
      ]
    })
    expect(config.games[0].routeMode).toBe('process')
    expect(config.games[0].enable).toBe(true)
    expect(config.games[0].antiCheat).toEqual({ eac: 'follow', vanguard: 'direct' })
  })

  it('keeps a pending global restore marker even without the previous selection', () => {
    const config = migrateGameAccelConfig({
      pendingGlobalRestore: { mode: 'rule', gameId: 'apex' }
    })
    expect(config.pendingGlobalRestore).toEqual({ mode: 'rule', gameId: 'apex' })
  })

  it('fills default regions for an empty v1 list but respects an empty v2 list', () => {
    expect(migrateGameAccelConfig({ version: 1, regions: [] }).regions).toHaveLength(6)
    expect(migrateGameAccelConfig({ version: 2, regions: [] }).regions).toEqual([])
    expect(
      migrateGameAccelConfig({ version: 1, regions: [{ name: '德国', filter: '德国' }] }).regions
    ).toEqual([{ name: '德国', filter: '德国', enable: true }])
  })

  it('keeps explicit values and drops invalid games', () => {
    const config = migrateGameAccelConfig({
      enable: true,
      mode: 'exclusive',
      tuning: { downloadDns: false, gameFakeIpFilter: true },
      guard: { enable: false, ignored: ['a.com'] },
      games: [{ id: 'ok' }, { name: 'missing id' }, null]
    })
    expect(config.enable).toBe(true)
    expect(config.mode).toBe('exclusive')
    expect(config.tuning.downloadDns).toBe(false)
    expect(config.tuning.gameFakeIpFilter).toBe(true)
    expect(config.guard.enable).toBe(false)
    expect(config.guard.ignored).toEqual(['a.com'])
    expect(config.games).toHaveLength(1)
    expect(config.games[0].id).toBe('ok')
  })
})
