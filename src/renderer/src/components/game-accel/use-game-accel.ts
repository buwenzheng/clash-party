import { toast } from '@renderer/components/base/toast'
import { useControledMihomoConfig } from '@renderer/hooks/use-controled-mihomo-config'
import { useGroups } from '@renderer/hooks/use-groups'
import {
  gameAccelGetLiveState,
  gameAccelGetPresets,
  gameAccelGetState,
  gameAccelPatchConfig
} from '@renderer/utils/game-accel-ipc'
import { mihomoProxies } from '@renderer/utils/ipc'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import useSWR, { type KeyedMutator } from 'swr'
import type {
  GameAccelConfig,
  GameAccelConfigPatch,
  GameAccelLiveState,
  GameAccelState,
  GeneratedGroupNames,
  PlatformPreset
} from '../../../../shared/game/types'
import { DEFAULT_PLATFORMS, isRegionGroupName } from './helpers'

const AUTOSAVE_DELAY_MS = 600

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'

export interface GameAccelController {
  state: GameAccelState | undefined
  draft: GameAccelConfig | undefined
  live: GameAccelLiveState | undefined
  groups: IMihomoMixedGroup[] | undefined
  proxies: IMihomoProxies | undefined
  platformItems: Pick<PlatformPreset, 'id' | 'name'>[]
  tunEnabled: boolean
  groupNames: GeneratedGroupNames
  saveStatus: SaveStatus
  /** Names the user must not pick as an upstream (every generated group, regions included). */
  isGeneratedGroup: (name: string) => boolean
  update: (patch: GameAccelConfigPatch) => void
  commit: (patch?: GameAccelConfigPatch) => Promise<boolean>
  refreshState: KeyedMutator<GameAccelState>
  refreshGroups: () => Promise<void>
  refreshLive: () => Promise<void>
}

export function useGameAccel(): GameAccelController {
  const { data: state, mutate: refreshState } = useSWR('gameAccelGetState', gameAccelGetState, {
    revalidateOnFocus: false
  })
  const { data: liveData, mutate: mutateLive } = useSWR(
    'gameAccelGetLiveState',
    gameAccelGetLiveState,
    { refreshInterval: 5000, revalidateOnFocus: false }
  )
  const { groups, mutate: mutateGroups } = useGroups()
  const { data: proxies, mutate: mutateProxies } = useSWR('mihomoProxies', mihomoProxies, {
    refreshInterval: 30000,
    revalidateOnFocus: true
  })
  const { data: presets } = useSWR('gameAccelGetPresets', gameAccelGetPresets, {
    revalidateOnFocus: false
  })
  const { controledMihomoConfig } = useControledMihomoConfig()
  const [draft, setDraft] = useState<GameAccelConfig>()
  const [live, setLive] = useState<GameAccelLiveState>()
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle')
  const pendingRef = useRef<GameAccelConfigPatch>({})
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined)
  const chainRef = useRef<Promise<boolean>>(Promise.resolve(true))
  const dirtyRef = useRef(false)

  useEffect(() => {
    if (state && !dirtyRef.current) setDraft(state.config)
  }, [state])

  useEffect(() => {
    if (liveData) setLive(liveData)
  }, [liveData])

  useEffect(() => {
    return window.electron.ipcRenderer.on('gameAccelUpdated', () => {
      void refreshState()
      void mutateGroups()
      void mutateProxies()
    })
  }, [refreshState, mutateGroups, mutateProxies])

  useEffect(() => {
    const offLive = window.electron.ipcRenderer.on('gameAccelLiveUpdated', (_event, info) => {
      setLive(info as GameAccelLiveState)
    })
    const offAlert = window.electron.ipcRenderer.on('gameAccelGuardAlert', () => {
      void mutateLive()
    })
    return () => {
      offLive()
      offAlert()
    }
  }, [mutateLive])

  const runFlush = useCallback(async (): Promise<boolean> => {
    const patch = pendingRef.current
    if (!Object.keys(patch).length) return true
    pendingRef.current = {}
    setSaveStatus('saving')
    let ok = true
    try {
      await gameAccelPatchConfig(patch)
    } catch (error) {
      ok = false
      toast.error(String(error))
    }
    if (Object.keys(pendingRef.current).length) return ok
    dirtyRef.current = false
    const updated = await refreshState().catch(() => undefined)
    if (updated && !dirtyRef.current) setDraft(updated.config)
    setSaveStatus(ok ? 'saved' : 'error')
    return ok
  }, [refreshState])

  const flush = useCallback((): Promise<boolean> => {
    clearTimeout(timerRef.current)
    chainRef.current = chainRef.current.then(runFlush)
    return chainRef.current
  }, [runFlush])

  const queue = useCallback((patch: GameAccelConfigPatch): void => {
    setDraft((current) => (current ? { ...current, ...patch } : current))
    pendingRef.current = { ...pendingRef.current, ...patch }
    dirtyRef.current = true
  }, [])

  const update = useCallback(
    (patch: GameAccelConfigPatch): void => {
      queue(patch)
      setSaveStatus('saving')
      clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => void flush(), AUTOSAVE_DELAY_MS)
    },
    [queue, flush]
  )

  const commit = useCallback(
    (patch?: GameAccelConfigPatch): Promise<boolean> => {
      if (patch) queue(patch)
      return flush()
    },
    [queue, flush]
  )

  useEffect(() => {
    return () => {
      if (Object.keys(pendingRef.current).length) void flush()
    }
  }, [flush])

  const refreshGroups = useCallback(async (): Promise<void> => {
    await Promise.all([mutateGroups(), mutateProxies()])
  }, [mutateGroups, mutateProxies])

  const refreshLive = useCallback(async (): Promise<void> => {
    await mutateLive()
  }, [mutateLive])

  const compiled = state?.lastCompile?.groupNames
  const groupNames = useMemo<GeneratedGroupNames>(
    () => ({
      game: compiled?.game || draft?.groupNames.game || '',
      platform: compiled?.platform || draft?.groupNames.platform || '',
      download: compiled?.download || draft?.groupNames.download || '',
      auto: compiled?.auto ?? '',
      antiCheat: compiled?.antiCheat ?? ''
    }),
    [compiled, draft?.groupNames]
  )

  const isGeneratedGroup = useCallback(
    (name: string): boolean => {
      if (!draft) return false
      const names = new Set([
        ...Object.values(draft.groupNames),
        ...Object.values(groupNames).filter(Boolean)
      ])
      return names.has(name) || isRegionGroupName(draft, name)
    },
    [draft, groupNames]
  )

  return {
    state,
    draft,
    live,
    groups,
    proxies,
    platformItems: presets?.length ? presets : DEFAULT_PLATFORMS,
    tunEnabled: controledMihomoConfig?.tun?.enable === true,
    groupNames,
    saveStatus,
    isGeneratedGroup,
    update,
    commit,
    refreshState,
    refreshGroups,
    refreshLive
  }
}
