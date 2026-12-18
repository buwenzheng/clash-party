import {
  Button,
  Chip,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  Spinner
} from '@heroui/react'
import { toast } from '@renderer/components/base/toast'
import { gameAccelScan } from '@renderer/utils/game-accel-ipc'
import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { GameCandidate, GameItem } from '../../../../shared/game/types'
import { candidateKey, candidatesToGames, isCandidateAdded } from './helpers'

export function useGameScan(isOpen: boolean, games: GameItem[]) {
  const { t } = useTranslation()
  const [scanning, setScanning] = useState(false)
  const [results, setResults] = useState<GameCandidate[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())

  useEffect(() => {
    if (!isOpen) return
    let cancelled = false
    setScanning(true)
    setResults([])
    setSelected(new Set())
    gameAccelScan()
      .then((found) => {
        if (cancelled) return
        setResults(found)
        setSelected(
          new Set(found.filter((item) => !isCandidateAdded(item, games)).map(candidateKey))
        )
      })
      .catch((error) => {
        if (!cancelled) toast.error(`${t('gameAccel.scanFailed')}: ${String(error)}`)
      })
      .finally(() => {
        if (!cancelled) setScanning(false)
      })
    return () => {
      cancelled = true
    }
    // Scan once per open; later edits to the game list must not trigger a rescan.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen])

  const toggle = (key: string): void => {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const chosen = results.filter(
    (item) => selected.has(candidateKey(item)) && !isCandidateAdded(item, games)
  )

  return { scanning, results, selected, toggle, chosen }
}

interface ScanListProps {
  scanning: boolean
  results: GameCandidate[]
  selected: Set<string>
  games: GameItem[]
  onToggle: (key: string) => void
}

export const ScanList: React.FC<ScanListProps> = ({
  scanning,
  results,
  selected,
  games,
  onToggle
}) => {
  const { t } = useTranslation()
  if (scanning) {
    return (
      <div className="flex items-center justify-center gap-2 p-6 text-small text-default-500">
        <Spinner size="sm" />
        {t('gameAccel.scanning')}
      </div>
    )
  }
  if (!results.length) {
    return <p className="p-4 text-small text-default-500">{t('gameAccel.scanEmpty')}</p>
  }
  return (
    <div data-testid="game-scan-results" className="flex flex-col gap-2">
      {results.map((candidate) => {
        const key = candidateKey(candidate)
        const added = isCandidateAdded(candidate, games)
        return (
          <label
            key={key}
            className={`flex cursor-pointer items-center gap-3 rounded-medium border border-default-200 p-3 ${added ? 'opacity-60' : ''}`}
          >
            <input
              type="checkbox"
              className="h-4 w-4"
              checked={added || selected.has(key)}
              disabled={added}
              onChange={() => onToggle(key)}
            />
            {candidate.icon ? (
              <img
                src={candidate.icon}
                alt=""
                className="h-8 w-8 shrink-0 rounded-medium object-contain"
              />
            ) : (
              <div className="h-8 w-8 shrink-0 rounded-medium bg-default-100" />
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-small font-medium">{candidate.name}</p>
              <p className="truncate text-tiny text-default-500">
                {t(`gameAccel.source.${candidate.source}`, { defaultValue: candidate.source })} ·{' '}
                {candidate.directory}
              </p>
            </div>
            {added && (
              <Chip size="sm" variant="flat">
                {t('gameAccel.scanAdded')}
              </Chip>
            )}
          </label>
        )
      })}
    </div>
  )
}

interface ScanModalProps {
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  games: GameItem[]
  onAdd: (additions: GameItem[], sources: GameCandidate[]) => void
}

const ScanModal: React.FC<ScanModalProps> = ({ isOpen, onOpenChange, games, onAdd }) => {
  const { t } = useTranslation()
  const scan = useGameScan(isOpen, games)
  const [adding, setAdding] = useState(false)

  const add = async (): Promise<void> => {
    setAdding(true)
    try {
      const additions = await candidatesToGames(scan.chosen, games)
      if (!additions.length) {
        toast.error(t('gameAccel.duplicateGame'))
        return
      }
      onAdd(additions, scan.chosen)
      onOpenChange(false)
    } catch (error) {
      toast.error(String(error))
    } finally {
      setAdding(false)
    }
  }

  return (
    <Modal isOpen={isOpen} onOpenChange={onOpenChange} size="2xl" scrollBehavior="inside">
      <ModalContent>
        {(onClose) => (
          <>
            <ModalHeader>{t('gameAccel.scan')}</ModalHeader>
            <ModalBody>
              <ScanList
                scanning={scan.scanning}
                results={scan.results}
                selected={scan.selected}
                games={games}
                onToggle={scan.toggle}
              />
            </ModalBody>
            <ModalFooter>
              <Button variant="light" onPress={onClose}>
                {t('common.cancel')}
              </Button>
              <Button
                color="primary"
                isDisabled={scan.scanning || scan.chosen.length === 0}
                isLoading={adding}
                onPress={() => void add()}
              >
                {`${t('gameAccel.scanAdd')} (${scan.chosen.length})`}
              </Button>
            </ModalFooter>
          </>
        )}
      </ModalContent>
    </Modal>
  )
}

export default ScanModal
