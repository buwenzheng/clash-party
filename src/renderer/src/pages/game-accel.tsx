import { Button, Card, CardBody, CardHeader, Chip, Spinner, Switch } from '@heroui/react'
import BasePage from '@renderer/components/base/base-page'
import { toast } from '@renderer/components/base/toast'
import AdvancedPanel from '@renderer/components/game-accel/advanced-panel'
import DiagnosticsPanel, {
  type DiagnosticFix
} from '@renderer/components/game-accel/diagnostics-panel'
import GamesPanel from '@renderer/components/game-accel/games-panel'
import GroupCard from '@renderer/components/game-accel/group-card'
import {
  EMPTY_PLATFORM,
  hasAccelTargets,
  platformForSource
} from '@renderer/components/game-accel/helpers'
import LivePanel from '@renderer/components/game-accel/live-panel'
import QuickSetupModal from '@renderer/components/game-accel/quick-setup-modal'
import ScanModal from '@renderer/components/game-accel/scan-modal'
import { useGameAccel } from '@renderer/components/game-accel/use-game-accel'
import { useControledMihomoConfig } from '@renderer/hooks/use-controled-mihomo-config'
import {
  gameAccelAddFromPath,
  gameAccelDiagnose,
  gameAccelHandleGuardAlert,
  gameAccelOptimizeGroup,
  gameAccelRestoreAuto,
  gameAccelSetEnable,
  gameAccelSetPlatformDirect,
  gameAccelStartCapture,
  gameAccelStopCapture
} from '@renderer/utils/game-accel-ipc'
import { mihomoChangeProxy } from '@renderer/utils/ipc'
import { enableTun, ensureTunPermission } from '@renderer/utils/tun'
import React, { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { IoCheckmarkCircle, IoWarningOutline } from 'react-icons/io5'
import { useLocation, useNavigate } from 'react-router-dom'
import type { GameAccelDiagnostic } from '../../../shared/game/types'

const GameAccel: React.FC = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const location = useLocation()
  const ctrl = useGameAccel()
  const { state, draft, live, groups, groupNames, tunEnabled, saveStatus, update, commit } = ctrl
  const { patchControledMihomoConfig } = useControledMihomoConfig()
  const [quickOpen, setQuickOpen] = useState(false)
  const [scanOpen, setScanOpen] = useState(false)
  const [diagnostics, setDiagnostics] = useState<GameAccelDiagnostic[]>([])
  const [checking, setChecking] = useState(false)
  const autoDiagnosed = useRef(false)

  const runDiagnose = async (problemsOnly = false): Promise<GameAccelDiagnostic[]> => {
    setChecking(true)
    try {
      const result = await gameAccelDiagnose()
      const visible = problemsOnly ? result.filter((item) => item.level !== 'info') : result
      setDiagnostics(visible)
      if (!problemsOnly && result.length === 0) toast.success(t('gameAccel.diagnoseEmpty'))
      return visible
    } catch (error) {
      toast.error(`${t('gameAccel.diagnoseFailed')}: ${String(error)}`)
      return []
    } finally {
      setChecking(false)
    }
  }

  useEffect(() => {
    if (!state || autoDiagnosed.current) return
    autoDiagnosed.current = true
    if (state.enable) void runDiagnose(true)
    // Runs once after the first state load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state])

  const stateEnabled = state?.enable
  useEffect(() => {
    if (stateEnabled === false) setDiagnostics([])
  }, [stateEnabled])

  useEffect(() => {
    if (new URLSearchParams(location.search).get('setup') !== '1') return
    setQuickOpen(true)
    navigate(location.pathname, { replace: true })
  }, [location.search, location.pathname, navigate])

  if (!draft) {
    return (
      <BasePage title={t('gameAccel.title')}>
        <div className="flex h-full items-center justify-center">
          <Spinner />
        </div>
      </BasePage>
    )
  }

  const toggleEnable = async (enable: boolean): Promise<void> => {
    if (enable && (!tunEnabled || !hasAccelTargets(draft))) {
      setQuickOpen(true)
      return
    }
    await commit({ enable })
    if (enable) {
      void runDiagnose(true)
      return
    }
    setDiagnostics([])
    if (live?.captureActive) await gameAccelStopCapture().catch(() => undefined)
  }

  const fixDiagnostic = async (fix: DiagnosticFix): Promise<void> => {
    try {
      switch (fix) {
        case 'enable-tun':
          if ((await enableTun(t, patchControledMihomoConfig)) === 'restarting') return
          break
        case 'tun-permissions':
          if ((await ensureTunPermission(t)) === 'restarting') return
          break
        case 'import-profile':
          navigate('/profiles')
          return
        case 'scan-games':
          setQuickOpen(true)
          return
        case 'reapply':
          if (!draft.tuning.fixFindProcessMode) {
            await commit({ tuning: { ...draft.tuning, fixFindProcessMode: true } })
          } else {
            await gameAccelSetEnable(true)
          }
          break
      }
      await ctrl.refreshGroups()
      await runDiagnose(true)
    } catch (error) {
      toast.error(String(error))
    }
  }

  const toggleCapture = async (): Promise<void> => {
    try {
      if (live?.captureActive) await gameAccelStopCapture()
      else await gameAccelStartCapture()
      await ctrl.refreshLive()
    } catch (error) {
      toast.error(String(error))
    }
  }

  const handleAlert = async (id: string, action: 'direct' | 'proxy' | 'ignored'): Promise<void> => {
    try {
      await commit()
      await gameAccelHandleGuardAlert(id, action)
      await Promise.all([ctrl.refreshState(), ctrl.refreshLive()])
    } catch (error) {
      toast.error(String(error))
    }
  }

  const addProcess = async (processPath: string): Promise<void> => {
    try {
      const result = await gameAccelAddFromPath(processPath)
      if (result.duplicate) {
        toast.error(t('gameAccel.duplicateGame'))
        return
      }
      update({ games: [...draft.games, result.game] })
      toast.success(t('gameAccel.captureAdded'))
    } catch (error) {
      toast.error(String(error))
    }
  }

  const optimizeGameGroup = async (): Promise<void> => {
    try {
      const best = await gameAccelOptimizeGroup(groupNames.game)
      await ctrl.refreshGroups()
      if (best) toast.success(`${t('gameAccel.optimized')}: ${best}`)
      else toast.error(t('gameAccel.optimizeFailed'))
    } catch (error) {
      toast.error(String(error))
    }
  }

  const runGroupAction = async (action: () => Promise<void>): Promise<void> => {
    try {
      await action()
      await ctrl.refreshGroups()
    } catch (error) {
      toast.error(String(error))
    }
  }

  const changeGroupProxy = async (group: string, proxy: string): Promise<void> => {
    await runGroupAction(() => mihomoChangeProxy(group, proxy).then(() => undefined))
  }

  const updatePlatform = (id: string, enable: boolean): void => {
    update({
      platforms: {
        ...draft.platforms,
        [id]: { ...(draft.platforms[id] ?? EMPTY_PLATFORM), enable }
      }
    })
  }

  return (
    <BasePage
      title={t('gameAccel.title')}
      header={
        <div className="flex items-center gap-2">
          <span data-testid="game-save-status" className="text-tiny text-default-500">
            {saveStatus === 'saving'
              ? t('gameAccel.saving')
              : saveStatus === 'saved'
                ? t('gameAccel.savedShort')
                : saveStatus === 'error'
                  ? t('gameAccel.saveError')
                  : ''}
          </span>
          <span data-testid="game-diagnose">
            <Button
              size="sm"
              variant="flat"
              isLoading={checking}
              onPress={() => void runDiagnose()}
            >
              {t('gameAccel.diagnose')}
            </Button>
          </span>
        </div>
      }
    >
      <div data-testid="game-accel-page" className="flex flex-col gap-3 p-3">
        <Card className="shadow-none">
          <CardBody className="flex flex-row flex-wrap items-center justify-between gap-4 p-4">
            <div className="flex min-w-0 items-center gap-3">
              <div data-testid="game-enable">
                <Switch
                  aria-label={t('gameAccel.enable')}
                  isSelected={draft.enable}
                  onValueChange={(enable) => void toggleEnable(enable)}
                />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className="font-bold">{t('gameAccel.enable')}</p>
                  {draft.enable && (
                    <Chip
                      data-testid="game-status"
                      size="sm"
                      variant="flat"
                      color={tunEnabled ? 'success' : 'warning'}
                    >
                      {tunEnabled ? t('gameAccel.statusActive') : t('gameAccel.statusInactive')}
                    </Chip>
                  )}
                </div>
                <p className="text-tiny text-default-500">{t('gameAccel.enableHint')}</p>
              </div>
            </div>
            {draft.enable && (
              <span data-testid="game-quick-open">
                <Button size="sm" variant="flat" onPress={() => setQuickOpen(true)}>
                  {t('gameAccel.quick.open')}
                </Button>
              </span>
            )}
          </CardBody>
          {!draft.enable && (
            <CardBody
              data-testid="game-intro"
              className="flex flex-row flex-wrap items-end justify-between gap-4 border-t border-default-100 p-4"
            >
              <div className="flex flex-col gap-2">
                <p className="text-small font-medium">{t('gameAccel.intro.title')}</p>
                {(['games', 'node', 'download'] as const).map((key) => (
                  <p key={key} className="flex items-center gap-2 text-small text-default-600">
                    <IoCheckmarkCircle className="shrink-0 text-success" />
                    {t(`gameAccel.intro.${key}`)}
                  </p>
                ))}
              </div>
              <span data-testid="game-quick-open">
                <Button color="primary" onPress={() => setQuickOpen(true)}>
                  {t('gameAccel.quick.start')}
                </Button>
              </span>
            </CardBody>
          )}
        </Card>

        {draft.enable &&
          !tunEnabled &&
          !diagnostics.some((item) => item.code === 'TUN_DISABLED') && (
            <Card className="border border-warning/30 bg-warning/10 shadow-none">
              <CardBody className="flex flex-row items-center gap-3 p-3">
                <IoWarningOutline className="shrink-0 text-xl text-warning" />
                <p className="min-w-0 flex-1 text-small">{t('gameAccel.tunWarning')}</p>
                <Button
                  size="sm"
                  variant="flat"
                  color="warning"
                  onPress={() => void fixDiagnostic('enable-tun')}
                >
                  {t('gameAccel.fix.enable-tun')}
                </Button>
              </CardBody>
            </Card>
          )}

        <DiagnosticsPanel
          diagnostics={diagnostics}
          onClose={() => setDiagnostics([])}
          onFix={fixDiagnostic}
        />

        {draft.enable && (
          <Card className="shadow-none">
            <CardHeader className="p-4 pb-0">
              <h3 className="font-bold">{t('gameAccel.groups')}</h3>
            </CardHeader>
            <CardBody className="grid grid-cols-1 gap-3 p-4 xl:grid-cols-3">
              <GroupCard
                testId="game-group-game"
                title={groupNames.game}
                groupName={groupNames.game}
                groups={groups}
                hint={t('gameAccel.groupPending')}
                actions={[{ label: t('gameAccel.optimize'), onPress: optimizeGameGroup }]}
                onChange={changeGroupProxy}
              />
              <GroupCard
                testId="game-group-platform"
                title={groupNames.platform}
                groupName={groupNames.platform}
                groups={groups}
                hint={t('gameAccel.groupPending')}
                actions={[
                  {
                    label: t('gameAccel.webDirect'),
                    onPress: () => runGroupAction(gameAccelSetPlatformDirect)
                  },
                  {
                    label: t('gameAccel.restoreAuto'),
                    onPress: () => runGroupAction(gameAccelRestoreAuto)
                  }
                ]}
                onChange={changeGroupProxy}
              />
              <GroupCard
                testId="game-group-download"
                title={groupNames.download}
                groupName={groupNames.download}
                groups={groups}
                hint={t('gameAccel.groupPending')}
                disabled={!draft.downloadViaProxy}
                note={draft.downloadViaProxy ? undefined : t('gameAccel.downloadViaProxyHint')}
                onChange={changeGroupProxy}
              />
            </CardBody>
          </Card>
        )}

        {draft.enable && (
          <LivePanel
            live={live}
            enabled={draft.enable}
            onToggleCapture={toggleCapture}
            onAddProcess={addProcess}
            onHandleAlert={handleAlert}
          />
        )}

        <Card className="shadow-none">
          <CardHeader className="p-4 pb-0">
            <h3 className="font-bold">{t('gameAccel.platforms')}</h3>
          </CardHeader>
          <CardBody className="flex flex-row flex-wrap gap-2 p-4">
            {ctrl.platformItems.map((platform) => (
              <div
                key={platform.id}
                data-testid={`platform-${platform.id}`}
                className="flex items-center gap-2 rounded-medium border border-default-200 px-3 py-2"
              >
                <Switch
                  aria-label={platform.name}
                  isSelected={draft.platforms[platform.id]?.enable ?? false}
                  onValueChange={(enable) => updatePlatform(platform.id, enable)}
                />
                <span className="text-small">{platform.name}</span>
              </div>
            ))}
          </CardBody>
        </Card>

        <GamesPanel ctrl={ctrl} onScan={() => setScanOpen(true)} />

        <AdvancedPanel ctrl={ctrl} />
      </div>

      <QuickSetupModal
        ctrl={ctrl}
        isOpen={quickOpen}
        onOpenChange={setQuickOpen}
        onFinished={setDiagnostics}
      />

      <ScanModal
        isOpen={scanOpen}
        onOpenChange={setScanOpen}
        games={draft.games}
        onAdd={(additions, sources) => {
          const available = new Set(ctrl.platformItems.map((item) => item.id))
          const platforms = { ...draft.platforms }
          for (const candidate of sources) {
            const id = platformForSource(candidate.source)
            if (id && available.has(id) && !platforms[id]?.enable) {
              platforms[id] = { ...(platforms[id] ?? EMPTY_PLATFORM), enable: true }
            }
          }
          update({ games: [...draft.games, ...additions], platforms })
        }}
      />
    </BasePage>
  )
}

export default GameAccel
