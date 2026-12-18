import { Button, Card, CardBody, CardHeader, Chip } from '@heroui/react'
import React from 'react'
import { useTranslation } from 'react-i18next'
import type { GameAccelLiveState } from '../../../../shared/game/types'
import { formatBytes } from './helpers'

interface LivePanelProps {
  live: GameAccelLiveState | undefined
  enabled: boolean
  onToggleCapture: () => Promise<void>
  onAddProcess: (processPath: string) => Promise<void>
  onHandleAlert: (id: string, action: 'direct' | 'proxy' | 'ignored') => Promise<void>
}

const Stat: React.FC<{
  label: string
  value: string
  className: string
  testId?: string
  highlight?: boolean
}> = ({ label, value, className, testId, highlight = false }) => (
  <div className={`min-w-0 rounded-medium bg-default-100 px-3 py-2 ${className}`}>
    <p className="text-tiny text-default-500">{label}</p>
    <p
      data-testid={testId}
      className={`mt-0.5 truncate text-small font-medium ${highlight ? 'text-success' : ''}`}
      title={value}
    >
      {value}
    </p>
  </div>
)

const LivePanel: React.FC<LivePanelProps> = ({
  live,
  enabled,
  onToggleCapture,
  onAddProcess,
  onHandleAlert
}) => {
  const { t } = useTranslation()
  const alerts = (live?.alerts ?? [])
    .filter((alert) => !alert.handled || (alert.handled === 'auto' && alert.deferred))
    .slice(0, 5)

  return (
    <Card data-testid="game-live" className="shadow-none">
      <CardHeader className="flex items-center justify-between gap-2 p-4 pb-0">
        <h3 className="font-bold">{t('gameAccel.live')}</h3>
        <Button
          size="sm"
          variant="flat"
          isDisabled={!enabled}
          onPress={() => void onToggleCapture()}
        >
          {live?.captureActive ? t('gameAccel.captureStop') : t('gameAccel.captureStart')}
        </Button>
      </CardHeader>
      <CardBody className="gap-4 p-4">
        <div className="grid grid-cols-6 gap-2">
          <Stat
            className="col-span-3"
            label={t('gameAccel.currentGame')}
            testId="game-live-current"
            value={live?.currentGame?.name ?? t('gameAccel.noCurrentGame')}
            highlight={Boolean(live?.currentGame)}
          />
          <Stat
            className="col-span-3"
            label={t('gameAccel.currentNode')}
            testId="game-live-node"
            value={live?.currentGame?.node ?? '—'}
          />
          <Stat
            className="col-span-2"
            label={t('gameAccel.connections')}
            value={String(live?.connections ?? 0)}
          />
          <Stat
            className="col-span-2"
            label={t('gameAccel.uploadSpeed')}
            value={`${formatBytes(live?.uploadSpeed ?? 0)}/s`}
          />
          <Stat
            className="col-span-2"
            label={t('gameAccel.downloadSpeed')}
            value={`${formatBytes(live?.downloadSpeed ?? 0)}/s`}
          />
        </div>

        {live?.captureActive && (
          <div className="flex flex-col gap-2">
            <p className="text-small font-medium">{t('gameAccel.capture')}</p>
            <p className="text-tiny text-default-500">{t('gameAccel.captureHint')}</p>
            {live.capture.length === 0 ? (
              <p className="text-tiny text-default-500">{t('gameAccel.captureEmpty')}</p>
            ) : (
              live.capture.slice(0, 8).map((item) => (
                <div
                  key={item.processPath || item.process}
                  className="flex items-center gap-3 rounded-medium border border-default-200 p-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-small font-medium">{item.process}</p>
                      {item.suggested && (
                        <Chip size="sm" variant="flat" color="success">
                          {t('gameAccel.captureSuggested')}
                        </Chip>
                      )}
                    </div>
                    <p className="truncate text-tiny text-default-500">{item.processPath || '—'}</p>
                    <p className="text-tiny text-default-500">
                      {item.connections} · UDP {(item.udpRatio * 100).toFixed(0)}% ·{' '}
                      {formatBytes(item.download)}
                      {item.countries.length > 0 ? ` · ${item.countries.join(', ')}` : ''}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="flat"
                    isDisabled={!item.processPath}
                    onPress={() => void onAddProcess(item.processPath)}
                  >
                    {t('gameAccel.addProcess')}
                  </Button>
                </div>
              ))
            )}
          </div>
        )}

        {alerts.length > 0 && (
          <div className="flex flex-col gap-2">
            <p className="text-small font-medium">{t('gameAccel.guardAlerts')}</p>
            {alerts.map((alert) => (
              <div
                key={alert.id}
                data-testid={`game-alert-${alert.id}`}
                className="flex flex-col gap-2 rounded-medium border border-warning/30 bg-warning/10 p-3 md:flex-row md:items-center"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-small font-medium">{alert.host}</p>
                  <p className="truncate text-tiny text-default-500">
                    {alert.process} · {formatBytes(alert.download)} · {formatBytes(alert.speed)}/s
                    {alert.chain.length ? ` · ${alert.chain.join(' → ')}` : ''}
                  </p>
                </div>
                {alert.handled === 'auto' ? (
                  <Chip size="sm" variant="flat" color="warning">
                    {t('gameAccel.alertDeferred')}
                  </Chip>
                ) : (
                  <div className="flex shrink-0 gap-1">
                    <Button
                      size="sm"
                      variant="flat"
                      onPress={() => void onHandleAlert(alert.id, 'direct')}
                    >
                      {t('gameAccel.markDirect')}
                    </Button>
                    <Button
                      size="sm"
                      variant="flat"
                      onPress={() => void onHandleAlert(alert.id, 'proxy')}
                    >
                      {t('gameAccel.markProxy')}
                    </Button>
                    <Button
                      size="sm"
                      variant="light"
                      onPress={() => void onHandleAlert(alert.id, 'ignored')}
                    >
                      {t('gameAccel.ignore')}
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </CardBody>
    </Card>
  )
}

export default LivePanel
