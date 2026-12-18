import { describe, expect, it } from 'vitest'
import { isMacGameCategory } from './mac-category'
import {
  parseDisplayIcon,
  parseGogInfo,
  parseUninstallEntries,
  pickPrimaryExecutable
} from './scan-parsers'

describe('isMacGameCategory', () => {
  it('accepts categories that include game', () => {
    expect(isMacGameCategory('public.app-category.games')).toBe(true)
    expect(isMacGameCategory('public.app-category.action-games')).toBe(true)
  })

  it('rejects other or missing categories', () => {
    expect(isMacGameCategory('public.app-category.productivity')).toBe(false)
    expect(isMacGameCategory(undefined)).toBe(false)
    expect(isMacGameCategory('')).toBe(false)
    expect(isMacGameCategory(1)).toBe(false)
  })
})

describe('parseUninstallEntries', () => {
  const entries = [
    {
      DisplayName: 'VALORANT',
      Publisher: 'Riot Games, Inc',
      InstallLocation: 'C:\\Riot Games\\VALORANT\\live\\',
      DisplayIcon: 'C:\\Riot Games\\VALORANT\\live\\VALORANT.exe,0',
      PSChildName: 'Riot Game valorant.live'
    },
    {
      DisplayName: 'Riot Vanguard',
      Publisher: 'Riot Games, Inc',
      InstallLocation: 'C:\\Program Files\\Riot Vanguard'
    },
    {
      DisplayName: 'Overwatch',
      Publisher: 'Blizzard Entertainment',
      InstallLocation: '"C:\\Program Files (x86)\\Overwatch"'
    },
    { DisplayName: 'Battle.net', Publisher: 'Blizzard Entertainment', InstallLocation: 'C:\\BN' },
    { DisplayName: 'EA app', Publisher: 'Electronic Arts', InstallLocation: 'C:\\EA' },
    { DisplayName: '永劫无间', Publisher: 'NetEase', InstallLocation: 'D:\\Naraka' },
    { DisplayName: '原神', Publisher: 'miHoYo', InstallLocation: 'D:\\Genshin' },
    { DisplayName: 'Genshin Impact', Publisher: 'COGNOSPHERE PTE. LTD.', InstallLocation: 'D:\\GI' }
  ]

  it('keeps overseas publisher games and drops launchers and domestic builds', () => {
    const candidates = parseUninstallEntries(JSON.stringify(entries))
    expect(candidates.map((item) => item.name)).toEqual(['VALORANT', 'Overwatch', 'Genshin Impact'])
    expect(candidates[0]).toMatchObject({
      source: 'riot',
      sourceId: 'Riot Game valorant.live',
      directory: 'C:\\Riot Games\\VALORANT\\live',
      executables: ['C:\\Riot Games\\VALORANT\\live\\VALORANT.exe']
    })
    expect(candidates[1]).toMatchObject({
      source: 'battlenet',
      directory: 'C:\\Program Files (x86)\\Overwatch'
    })
  })

  it('accepts a single object and tolerates invalid JSON', () => {
    expect(parseUninstallEntries(JSON.stringify(entries[0]))).toHaveLength(1)
    expect(parseUninstallEntries('not json')).toEqual([])
    expect(parseUninstallEntries('')).toEqual([])
  })

  it('only keeps exe display icons', () => {
    expect(parseDisplayIcon('"C:\\Game\\game.exe",0')).toBe('C:\\Game\\game.exe')
    expect(parseDisplayIcon('C:\\Game\\icon.ico')).toBe('')
  })
})

describe('parseGogInfo', () => {
  it('reads the display name and primary play task', () => {
    const content = JSON.stringify({
      name: 'The Witcher 3: Wild Hunt',
      playTasks: [
        { category: 'tool', path: 'tools\\editor.exe' },
        { category: 'game', isPrimary: true, path: 'bin\\x64\\witcher3.exe' }
      ]
    })
    expect(parseGogInfo(content, 'C:\\GOG Games\\Witcher 3')).toEqual({
      name: 'The Witcher 3: Wild Hunt',
      executable: 'C:\\GOG Games\\Witcher 3\\bin\\x64\\witcher3.exe'
    })
    expect(parseGogInfo('{', 'C:\\x')).toEqual({})
  })
})

describe('pickPrimaryExecutable', () => {
  it('skips installers, crash reporters and launchers', () => {
    expect(
      pickPrimaryExecutable([
        { name: 'unins000.exe', size: 9_000_000 },
        { name: 'CrashReporter.exe', size: 8_000_000 },
        { name: 'Game.exe', size: 300_000 },
        { name: 'readme.txt', size: 99_000_000 }
      ])
    ).toBe('Game.exe')
    expect(pickPrimaryExecutable([{ name: 'setup.exe', size: 1 }])).toBeUndefined()
  })
})
