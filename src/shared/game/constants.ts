import type {
  GameAccelConfig,
  GameAccelGuardConfig,
  GameAccelGroupNames,
  GameAccelRegion,
  GameAccelSessionConfig,
  GameAccelTuning
} from './types'

export const GAME_ACCEL_CONFIG_VERSION = 2 as const
export const GAME_ACCEL_FILE_NAME = 'game-accel.yaml'
export const GAME_ACCEL_CACHE_FILE_NAME = 'game-accel-cache.json'
export const GAME_ACCEL_PRESETS_FILE_NAME = 'game-accel-presets.json'
export const GAME_ACCEL_LOG_SCOPE = 'game-accel'

export const DEFAULT_GAME_ACCEL_GROUP_NAMES: GameAccelGroupNames = {
  game: '🎮 游戏加速',
  platform: '🌐 游戏平台',
  download: '⬇️ 游戏下载',
  auto: '🎮 自动优选',
  antiCheat: '🛡️ 反作弊',
  regionPrefix: '🎮 区域·'
}

// Patterns must stay valid for both JavaScript RegExp (compile-time matching) and mihomo's
// regexp2 filter. Two-letter codes are fenced by non-letters so `us` does not hit "Russia".
function regionPattern(words: string[], codes: string[]): string {
  const fenced = codes.map((code) => `(?:^|[^a-z])${code}(?:[^a-z]|$)`)
  return `(?i)${[...words, ...fenced].join('|')}`
}

export const DEFAULT_GAME_ACCEL_REGIONS: GameAccelRegion[] = [
  { name: '香港', filter: regionPattern(['香港', '港', 'hong ?kong', '🇭🇰'], ['hk']), enable: true },
  { name: '台湾', filter: regionPattern(['台湾', '台灣', 'taiwan', '🇹🇼'], ['tw']), enable: true },
  {
    name: '日本',
    filter: regionPattern(
      ['日本', '东京', '東京', '大阪', 'japan', 'tokyo', 'osaka', '🇯🇵'],
      ['jp']
    ),
    enable: true
  },
  {
    name: '新加坡',
    filter: regionPattern(['新加坡', '狮城', '獅城', 'singapore', '🇸🇬'], ['sg']),
    enable: true
  },
  {
    name: '韩国',
    filter: regionPattern(['韩国', '韓國', '首尔', '首爾', 'korea', 'seoul', '🇰🇷'], ['kr']),
    enable: true
  },
  {
    name: '美国',
    filter: regionPattern(
      ['美国', '美國', '洛杉矶', '硅谷', 'united ?states', 'america', 'los ?angeles', '🇺🇸'],
      ['us', 'usa']
    ),
    enable: true
  }
]

export const DEFAULT_GAME_ACCEL_TUNING: GameAccelTuning = {
  endpointIndependentNat: true,
  udpTimeout: 300,
  excludeProxyServerIps: true,
  fixFindProcessMode: true,
  gameFakeIpFilter: false,
  downloadDns: true,
  ensureSniffer: true,
  useRuleProviders: true
}

export const DEFAULT_GAME_ACCEL_GUARD: GameAccelGuardConfig = {
  enable: true,
  totalThresholdMB: 200,
  speedThresholdMBps: 5,
  speedDurationSec: 10,
  cooldownMin: 10,
  autoDirect: false,
  ignored: []
}

export const DEFAULT_GAME_ACCEL_SESSION: GameAccelSessionConfig = {
  protect: true
}

export const GAME_ACCEL_INLINE_RULE_PROVIDER_THRESHOLD = 200
export const GAME_ACCEL_DEFAULT_TEST_URL = 'https://www.gstatic.com/generate_204'
export const GAME_ACCEL_URL_TEST_INTERVAL_SEC = 300
export const GAME_ACCEL_URL_TEST_TOLERANCE_MS = 30
/** Subscription notice entries (quota, expiry, website, emergency) that must never carry games. */
export const GAME_ACCEL_INFO_NODE_FILTER =
  '(?i)剩余|剩餘|到期|过期|過期|续费|續費|重置|官网|官網|网址|網址|套餐|客服|公告|expire|traffic|remaining|official|website|renew'

export function createDefaultGameAccelRegions(): GameAccelRegion[] {
  return DEFAULT_GAME_ACCEL_REGIONS.map((region) => ({ ...region }))
}

export function createDefaultGameAccelConfig(): GameAccelConfig {
  return {
    version: GAME_ACCEL_CONFIG_VERSION,
    enable: false,
    mode: 'overlay',
    downloadViaProxy: false,
    groupNames: { ...DEFAULT_GAME_ACCEL_GROUP_NAMES },
    regions: createDefaultGameAccelRegions(),
    platforms: {},
    antiCheat: true,
    customDirect: [],
    customProxy: [],
    games: [],
    tuning: { ...DEFAULT_GAME_ACCEL_TUNING },
    guard: { ...DEFAULT_GAME_ACCEL_GUARD, ignored: [] },
    session: { ...DEFAULT_GAME_ACCEL_SESSION }
  }
}
