import {
  Button,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  Spinner
} from '@heroui/react'
import { useControledMihomoConfig } from '@renderer/hooks/use-controled-mihomo-config'
import {
  gameAccelDiagnose,
  gameAccelGetState,
  gameAccelOptimizeGroup
} from '@renderer/utils/game-accel-ipc'
import { getControledMihomoConfig } from '@renderer/utils/ipc'
import { enableTun } from '@renderer/utils/tun'
import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { IoCheckmarkCircle, IoEllipseOutline, IoWarning } from 'react-icons/io5'
import type { GameAccelDiagnostic, PlatformSetting } from '../../../../shared/game/types'
import { candidatesToGames, EMPTY_PLATFORM, hasAccelTargets, platformForSource } from './helpers'
import { ScanList, useGameScan } from './scan-modal'
import type { GameAccelController } from './use-game-accel'

type StepId = 'games' | 'tun' | 'optimize' | 'diagnose'
type StepStatus = 'pending' | 'running' | 'done' | 'failed'
type Phase = 'select' | 'running' | 'done'

interface StepState {
  status: StepStatus
  detail?: string
}

const STEP_IDS: StepId[] = ['games', 'tun', 'optimize', 'diagnose']
const FALLBACK_PLATFORMS = ['steam', 'epic']

const initialSteps = (): Record<StepId, StepState> => ({
  games: { status: 'pending' },
  tun: { status: 'pending' },
  optimize: { status: 'pending' },
  diagnose: { status: 'pending' }
})

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

interface QuickSetupModalProps {
  ctrl: GameAccelController
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  onFinished: (diagnostics: GameAccelDiagnostic[]) => void
}

const QuickSetupModal: React.FC<QuickSetupModalProps> = ({
  ctrl,
  isOpen,
  onOpenChange,
  onFinished
}) => {
  const { t } = useTranslation()
  const { patchControledMihomoConfig } = useControledMihomoConfig()
  const games = ctrl.draft?.games ?? []
  const scan = useGameScan(isOpen, games)
  const [phase, setPhase] = useState<Phase>('select')
  const [steps, setSteps] = useState(initialSteps)

  useEffect(() => {
    if (!isOpen) return
    setPhase('select')
    setSteps(initialSteps())
  }, [isOpen])

  const setStep = (id: StepId, status: StepStatus, detail?: string): void => {
    setSteps((current) => ({ ...current, [id]: { status, detail } }))
  }

  const optimize = async (): Promise<string | undefined> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const latest = await gameAccelGetState()
        const group = latest.lastCompile?.groupNames.game || latest.config.groupNames.game
        const best = await gameAccelOptimizeGroup(group)
        if (best) return best
      } catch {
        // The core may still be restarting after the TUN switch.
      }
      await sleep(1500)
    }
    return undefined
  }

  const run = async (): Promise<void> => {
    const draft = ctrl.draft
    if (!draft) return
    setPhase('running')

    setStep('games', 'running')
    try {
      const additions = await candidatesToGames(scan.chosen, draft.games)
      const nextGames = [...draft.games, ...additions]
      const platforms: Record<string, PlatformSetting> = { ...draft.platforms }
      const available = new Set(ctrl.platformItems.map((item) => item.id))
      const enablePlatform = (id: string): void => {
        if (!available.has(id)) return
        platforms[id] = { ...(platforms[id] ?? EMPTY_PLATFORM), enable: true }
      }
      for (const candidate of scan.chosen) {
        const platform = platformForSource(candidate.source)
        if (platform) enablePlatform(platform)
      }
      if (!hasAccelTargets({ ...draft, games: nextGames, platforms })) {
        FALLBACK_PLATFORMS.forEach(enablePlatform)
      }
      const saved = await ctrl.commit({ games: nextGames, platforms, enable: true })
      if (!saved) throw new Error(t('gameAccel.quick.saveFailed'))
      setStep('games', 'done', t('gameAccel.quick.gamesDone', { count: additions.length }))
    } catch (error) {
      setStep('games', 'failed', String(error))
      setPhase('done')
      return
    }

    if (ctrl.tunEnabled) {
      setStep('tun', 'done', t('gameAccel.quick.tunAlready'))
    } else {
      setStep('tun', 'running', t('gameAccel.quick.tunRunning'))
      const result = await enableTun(t, patchControledMihomoConfig).catch(() => 'denied' as const)
      if (result === 'restarting') {
        setStep('tun', 'running', t('gameAccel.quick.tunRestarting'))
        return
      }
      const config = await getControledMihomoConfig().catch(() => undefined)
      if (result === 'granted' && config?.tun?.enable) {
        setStep('tun', 'done', t('gameAccel.quick.tunDone'))
      } else {
        setStep('tun', 'failed', t('gameAccel.quick.tunFailed'))
      }
    }

    setStep('optimize', 'running', t('gameAccel.quick.optimizeRunning'))
    const best = await optimize()
    await ctrl.refreshGroups()
    if (best) setStep('optimize', 'done', t('gameAccel.quick.optimizeDone', { node: best }))
    else setStep('optimize', 'failed', t('gameAccel.quick.optimizeFailed'))

    setStep('diagnose', 'running')
    try {
      const problems = (await gameAccelDiagnose()).filter((item) => item.level !== 'info')
      setStep(
        'diagnose',
        problems.length ? 'failed' : 'done',
        problems.length
          ? t('gameAccel.quick.problems', { count: problems.length })
          : t('gameAccel.diagnoseEmpty')
      )
      onFinished(problems)
    } catch (error) {
      setStep('diagnose', 'failed', String(error))
    }
    setPhase('done')
  }

  const running = phase === 'running'

  return (
    <Modal
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!running) onOpenChange(open)
      }}
      isDismissable={!running}
      hideCloseButton={running}
      size="2xl"
      scrollBehavior="inside"
    >
      <ModalContent>
        <ModalHeader>{t('gameAccel.quick.title')}</ModalHeader>
        <ModalBody>
          <div data-testid="game-quick-setup" className="flex flex-col gap-4">
            {phase === 'select' ? (
              <>
                <p className="text-small leading-6 text-default-500">
                  {t('gameAccel.quick.description')}
                </p>
                <p className="text-small font-medium">{t('gameAccel.quick.foundGames')}</p>
                <ScanList
                  scanning={scan.scanning}
                  results={scan.results}
                  selected={scan.selected}
                  games={games}
                  onToggle={scan.toggle}
                />
              </>
            ) : (
              <div data-testid="game-quick-steps" className="flex flex-col gap-2">
                {STEP_IDS.map((id) => {
                  const step = steps[id]
                  return (
                    <div
                      key={id}
                      data-step={id}
                      data-status={step.status}
                      className="flex items-center gap-3 rounded-medium border border-default-200 p-3"
                    >
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center">
                        {step.status === 'running' ? (
                          <Spinner size="sm" />
                        ) : step.status === 'done' ? (
                          <IoCheckmarkCircle className="text-xl text-success" />
                        ) : step.status === 'failed' ? (
                          <IoWarning className="text-xl text-warning" />
                        ) : (
                          <IoEllipseOutline className="text-xl text-default-300" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-small font-medium">{t(`gameAccel.quick.step.${id}`)}</p>
                        {step.detail && (
                          <p className="truncate text-tiny text-default-500">{step.detail}</p>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </ModalBody>
        <ModalFooter>
          {phase === 'select' ? (
            <>
              <Button variant="light" onPress={() => onOpenChange(false)}>
                {t('common.cancel')}
              </Button>
              <Button
                color="primary"
                data-testid="game-quick-start"
                isDisabled={scan.scanning}
                onPress={() => void run()}
              >
                {scan.chosen.length
                  ? t('gameAccel.quick.startWithGames', { count: scan.chosen.length })
                  : t('gameAccel.quick.start')}
              </Button>
            </>
          ) : (
            <Button
              color="primary"
              data-testid="game-quick-done"
              isDisabled={running}
              onPress={() => onOpenChange(false)}
            >
              {t('common.done')}
            </Button>
          )}
        </ModalFooter>
      </ModalContent>
    </Modal>
  )
}

export default QuickSetupModal
