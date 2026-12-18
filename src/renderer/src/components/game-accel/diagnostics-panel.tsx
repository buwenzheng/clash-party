import { Button, Card, CardBody, CardHeader, Chip } from '@heroui/react'
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { GameAccelDiagnostic } from '../../../../shared/game/types'
import { diagnosticText } from './helpers'

export type DiagnosticFix =
  'enable-tun' | 'tun-permissions' | 'import-profile' | 'reapply' | 'scan-games'

const KNOWN_FIXES = new Set<string>([
  'enable-tun',
  'tun-permissions',
  'import-profile',
  'reapply',
  'scan-games'
])

interface DiagnosticsPanelProps {
  diagnostics: GameAccelDiagnostic[]
  onClose: () => void
  onFix: (fix: DiagnosticFix) => Promise<void>
}

const LEVEL_COLOR = { error: 'danger', warning: 'warning', info: 'primary' } as const

const DiagnosticsPanel: React.FC<DiagnosticsPanelProps> = ({ diagnostics, onClose, onFix }) => {
  const { t } = useTranslation()
  const [fixing, setFixing] = useState<string>()
  if (!diagnostics.length) return null

  return (
    <Card data-testid="game-diagnostics" className="shadow-none">
      <CardHeader className="flex items-center justify-between gap-2 p-4 pb-0">
        <h3 className="font-bold">{t('gameAccel.diagnoseResult')}</h3>
        <Button size="sm" variant="light" onPress={onClose}>
          {t('common.close')}
        </Button>
      </CardHeader>
      <CardBody className="gap-2 p-4">
        {diagnostics.map((diagnostic, index) => {
          const fix = diagnostic.fix && KNOWN_FIXES.has(diagnostic.fix) ? diagnostic.fix : undefined
          const key = `${diagnostic.code}-${index}`
          return (
            <div
              key={key}
              data-code={diagnostic.code}
              className="flex items-center gap-2 rounded-medium border border-default-200 p-3"
            >
              <Chip size="sm" variant="flat" color={LEVEL_COLOR[diagnostic.level]}>
                {t(`gameAccel.level.${diagnostic.level}`)}
              </Chip>
              <p className="min-w-0 flex-1 text-small">{diagnosticText(t, diagnostic)}</p>
              {fix && (
                <Button
                  size="sm"
                  color={diagnostic.level === 'info' ? 'default' : 'primary'}
                  variant="flat"
                  isLoading={fixing === key}
                  isDisabled={fixing !== undefined && fixing !== key}
                  onPress={async () => {
                    setFixing(key)
                    try {
                      await onFix(fix as DiagnosticFix)
                    } finally {
                      setFixing(undefined)
                    }
                  }}
                >
                  {t(`gameAccel.fix.${fix}`)}
                </Button>
              )}
            </div>
          )
        })}
      </CardBody>
    </Card>
  )
}

export default DiagnosticsPanel
