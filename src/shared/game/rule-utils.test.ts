import { describe, expect, it } from 'vitest'
import {
  directoryToProcessPathRegex,
  formatRule,
  isValidCidr,
  isValidDirectoryPath,
  isValidDomain,
  isValidGroupName,
  isValidProcessName,
  isValidProcessPath,
  joinRuleList,
  matchesGroupFilter,
  normalizeCidr,
  normalizeDomain,
  processPathToRegex,
  uniqueRules
} from './rule-utils'
import { DEFAULT_GAME_ACCEL_REGIONS } from './constants'

describe('directoryToProcessPathRegex', () => {
  it('escapes Windows paths and appends a separator', () => {
    expect(
      directoryToProcessPathRegex('D:\\SteamLibrary\\steamapps\\common\\Apex Legends', 'win32')
    ).toBe('(?i)^D:\\\\SteamLibrary\\\\steamapps\\\\common\\\\Apex Legends\\\\')
  })

  it('removes a trailing separator before appending one', () => {
    expect(directoryToProcessPathRegex('C:\\Games\\Apex\\', 'win32')).toBe(
      '(?i)^C:\\\\Games\\\\Apex\\\\'
    )
  })

  it('escapes parentheses and encodes commas', () => {
    expect(directoryToProcessPathRegex('C:\\Program Files (x86)\\Game,One', 'win32')).toBe(
      '(?i)^C:\\\\Program Files \\(x86\\)\\\\Game\\x2COne\\\\'
    )
  })

  it('keeps Chinese characters and handles UNC paths', () => {
    expect(directoryToProcessPathRegex('D:\\游戏\\Apex', 'win32')).toBe(
      '(?i)^D:\\\\游戏\\\\Apex\\\\'
    )
    expect(directoryToProcessPathRegex('\\\\server\\share\\game', 'win32')).toBe(
      '(?i)^\\\\\\\\server\\\\share\\\\game\\\\'
    )
  })

  it('omits the case-insensitive flag on Linux', () => {
    expect(directoryToProcessPathRegex('/home/user/game', 'linux')).toBe('^/home/user/game/')
    expect(directoryToProcessPathRegex('/Users/me/game', 'darwin')).toBe('(?i)^/Users/me/game/')
  })
})

describe('domain and CIDR validation', () => {
  it('accepts and normalizes valid domains', () => {
    expect(isValidDomain('store.steampowered.com')).toBe(true)
    expect(normalizeDomain(' Store.SteamPowered.COM. ')).toBe('store.steampowered.com')
    expect(normalizeDomain('localhost')).toBe('localhost')
  })

  it('rejects invalid domains', () => {
    expect(isValidDomain('')).toBe(false)
    expect(isValidDomain('a..b')).toBe(false)
    expect(isValidDomain('a,b')).toBe(false)
    expect(isValidDomain('-a.com')).toBe(false)
    expect(isValidDomain('a b.com')).toBe(false)
  })

  it('validates IPv4 and IPv6 CIDRs', () => {
    expect(isValidCidr('192.168.1.0/24')).toBe(true)
    expect(isValidCidr('10.0.0.0/8')).toBe(true)
    expect(isValidCidr('2001:db8::/32')).toBe(true)
    expect(isValidCidr('192.168.1.0/33')).toBe(false)
    expect(isValidCidr('999.1.1.1/24')).toBe(false)
    expect(isValidCidr('not-a-cidr')).toBe(false)
    expect(normalizeCidr(' 192.168.1.0/24 ')).toBe('192.168.1.0/24')
  })
})

describe('process and group validation', () => {
  it('rejects commas and newlines', () => {
    expect(isValidProcessName('game.exe')).toBe(true)
    expect(isValidProcessName('game,exe')).toBe(false)
    expect(isValidProcessName('game\n.exe')).toBe(false)
    expect(isValidProcessPath('C:\\Games\\a.exe')).toBe(true)
    expect(isValidProcessPath('C:\\Games\\a,b.exe')).toBe(false)
    expect(isValidGroupName('🎮 游戏加速')).toBe(true)
    expect(isValidGroupName('a,b')).toBe(false)
  })

  it('allows commas in directories but not newlines', () => {
    expect(isValidDirectoryPath('D:\\Games\\Foo, Bar')).toBe(true)
    expect(isValidDirectoryPath('D:\\Games\nX')).toBe(false)
    expect(isValidDirectoryPath('  ')).toBe(false)
  })
})

describe('processPathToRegex', () => {
  it('anchors the full path and encodes commas', () => {
    expect(processPathToRegex('C:\\A, B\\g.exe', 'win32')).toBe('(?i)^C:\\\\A\\x2C B\\\\g\\.exe$')
    expect(processPathToRegex('/opt/a,b/g', 'linux')).toBe('^/opt/a\\x2Cb/g$')
  })
})

describe('matchesGroupFilter', () => {
  const region = (name: string): string =>
    DEFAULT_GAME_ACCEL_REGIONS.find((item) => item.name === name)?.filter ?? ''

  it('handles the mihomo (?i) prefix and backtick-separated patterns', () => {
    expect(matchesGroupFilter('(?i)hk', 'HK-01')).toBe(true)
    expect(matchesGroupFilter('日本`jp', 'JP 02')).toBe(true)
    expect(matchesGroupFilter('日本`jp', '香港')).toBe(false)
    expect(matchesGroupFilter('[', 'x')).toBeUndefined()
    expect(matchesGroupFilter('', 'anything')).toBe(true)
  })

  it('matches common node names with the default regions without false positives', () => {
    expect(matchesGroupFilter(region('香港'), '🇭🇰 香港 01')).toBe(true)
    expect(matchesGroupFilter(region('香港'), 'HK-IEPL-02')).toBe(true)
    expect(matchesGroupFilter(region('美国'), 'US 01')).toBe(true)
    expect(matchesGroupFilter(region('美国'), '美国 洛杉矶')).toBe(true)
    expect(matchesGroupFilter(region('美国'), 'Russia 01')).toBe(false)
    expect(matchesGroupFilter(region('美国'), 'Australia 01')).toBe(false)
    expect(matchesGroupFilter(region('日本'), 'Tokyo-03')).toBe(true)
    expect(matchesGroupFilter(region('新加坡'), 'SG|Premium')).toBe(true)
    expect(matchesGroupFilter(region('韩国'), 'Korea Seoul')).toBe(true)
    expect(matchesGroupFilter(region('台湾'), 'TW 1')).toBe(true)
  })
})

describe('rule helpers', () => {
  it('formats rules and joins unique entries', () => {
    expect(formatRule('DOMAIN-SUFFIX', 'steampowered.com', '🌐 游戏平台')).toBe(
      'DOMAIN-SUFFIX,steampowered.com,🌐 游戏平台'
    )
    expect(formatRule('IP-CIDR', '10.0.0.0/8', 'DIRECT', 'no-resolve')).toBe(
      'IP-CIDR,10.0.0.0/8,DIRECT,no-resolve'
    )
    expect(joinRuleList(['a', 'b'])).toBe('a\nb')
    expect(uniqueRules(['a', 'b', 'a'])).toEqual(['a', 'b'])
  })
})
