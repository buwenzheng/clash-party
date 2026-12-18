import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultGameAccelConfig } from '../../shared/game/constants'
import type { GameAccelState } from '../../shared/game/types'

const backend = vi.hoisted(() => ({
  patchGameAccelConfig: vi.fn(),
  mihomoHotReloadConfig: vi.fn(),
  mihomoGroups: vi.fn(),
  mihomoGroupDelay: vi.fn(),
  mihomoChangeProxy: vi.fn(),
  mihomoProxyDelay: vi.fn(),
  getGameAccelState: vi.fn(),
  send: vi.fn()
}))

vi.mock('electron', () => ({ app: { getPath: () => '' } }))
vi.mock('../window', () => ({ mainWindow: { webContents: { send: backend.send } } }))
vi.mock('../config', () => ({ getAppConfig: vi.fn(async () => ({})) }))
vi.mock('../core/mihomoApi', () => ({
  mihomoChangeProxy: backend.mihomoChangeProxy,
  mihomoGroupDelay: backend.mihomoGroupDelay,
  mihomoGroups: backend.mihomoGroups,
  mihomoHotReloadConfig: backend.mihomoHotReloadConfig,
  mihomoProxyDelay: backend.mihomoProxyDelay,
  mihomoUnfixedProxy: vi.fn()
}))
vi.mock('./live', () => ({
  getGameLiveState: vi.fn(),
  getGuardAlerts: vi.fn(),
  getTrafficTop: vi.fn(),
  handleGuardAlert: vi.fn(),
  startGameCapture: vi.fn(),
  stopGameCapture: vi.fn()
}))
vi.mock('./presets', () => ({ listBuiltinPresets: () => [], mergePlatformPreset: vi.fn() }))
vi.mock('./scan', () => ({ scanGameCandidates: vi.fn(), saveGameScanCache: vi.fn() }))
vi.mock('./store', () => ({
  addDirectDomains: vi.fn(),
  ignoreGuardHost: vi.fn(),
  loadGameAccelConfig: vi.fn(),
  mutateGameAccelConfig: vi.fn(),
  patchGameAccelConfig: backend.patchGameAccelConfig
}))
vi.mock('./index', () => ({
  getGameAccelPreview: vi.fn(),
  getGameAccelState: backend.getGameAccelState,
  runGameAccelDiagnose: vi.fn(async () => [])
}))

const { gameAccelOptimizeGroup, gameAccelPatchConfig } = await import('./ipc')

function group(name: string, now: string, all: string[]): IMihomoMixedGroup {
  return {
    name,
    now,
    type: 'Selector',
    all: all.map((item) => ({ name: item, history: [] })),
    history: []
  } as unknown as IMihomoMixedGroup
}

function stateWithAuto(): GameAccelState {
  const config = { ...createDefaultGameAccelConfig(), enable: true }
  return {
    enable: true,
    config,
    diagnostics: [],
    lastCompile: {
      groupNames: {
        game: config.groupNames.game,
        platform: config.groupNames.platform,
        download: config.groupNames.download,
        auto: config.groupNames.auto,
        antiCheat: ''
      },
      gamePolicies: {},
      groups: [],
      rules: [],
      ruleProviders: [],
      tunPatches: []
    }
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('gameAccelPatchConfig', () => {
  it('saves guard and session changes without reloading the core', async () => {
    await gameAccelPatchConfig({ guard: createDefaultGameAccelConfig().guard })
    await gameAccelPatchConfig({ session: { protect: false } })
    expect(backend.patchGameAccelConfig).toHaveBeenCalledTimes(2)
    expect(backend.mihomoHotReloadConfig).not.toHaveBeenCalled()
    expect(backend.send).toHaveBeenCalledTimes(2)
  })

  it('reloads the core when routing settings change', async () => {
    await gameAccelPatchConfig({ guard: createDefaultGameAccelConfig().guard, mode: 'exclusive' })
    expect(backend.mihomoHotReloadConfig).toHaveBeenCalledTimes(1)
  })

  it('ignores main-process owned keys and skips empty patches', async () => {
    await gameAccelPatchConfig({
      version: 2,
      pendingGlobalRestore: { mode: 'rule', gameId: 'x' }
    })
    expect(backend.patchGameAccelConfig).not.toHaveBeenCalled()
    expect(backend.mihomoHotReloadConfig).not.toHaveBeenCalled()
  })
})

describe('gameAccelOptimizeGroup', () => {
  it('tests the auto group and points the game group at it', async () => {
    const state = stateWithAuto()
    const { game, auto } = state.config.groupNames
    backend.getGameAccelState.mockResolvedValue(state)
    backend.mihomoGroups
      .mockResolvedValueOnce([group(game, 'DIRECT', [auto, 'DIRECT']), group(auto, 'HK 01', [])])
      .mockResolvedValueOnce([group(game, auto, [auto, 'DIRECT']), group(auto, 'JP 02', [])])
    backend.mihomoGroupDelay.mockResolvedValue({ 'HK 01': 0, 'JP 02': 48 })

    await expect(gameAccelOptimizeGroup(game)).resolves.toBe('JP 02')
    expect(backend.mihomoChangeProxy).toHaveBeenCalledWith(game, auto)
    expect(backend.mihomoProxyDelay).not.toHaveBeenCalled()
  })

  it('falls back to per-node testing when the auto group has no reachable node', async () => {
    const state = stateWithAuto()
    const { game, auto } = state.config.groupNames
    const groups = [group(game, auto, ['HK 01', 'JP 02']), group(auto, 'HK 01', [])]
    backend.getGameAccelState.mockResolvedValue(state)
    backend.mihomoGroups.mockResolvedValue(groups)
    backend.mihomoGroupDelay.mockResolvedValue({ 'HK 01': 0 })
    backend.mihomoProxyDelay.mockImplementation(async (name: string) => ({
      delay: name === 'JP 02' ? 60 : 0
    }))

    await expect(gameAccelOptimizeGroup(game)).resolves.toBe('JP 02')
    expect(backend.mihomoChangeProxy).toHaveBeenCalledWith(game, 'JP 02')
  })
})
