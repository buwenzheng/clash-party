import { Button, Card, CardBody, CardHeader, Chip, Switch, Tab, Tabs } from '@heroui/react'
import { toast } from '@renderer/components/base/toast'
import { gameAccelAddFromPath } from '@renderer/utils/game-accel-ipc'
import { getFilePath } from '@renderer/utils/ipc'
import React, { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { IoAdd, IoGameControllerOutline, IoTrashOutline } from 'react-icons/io5'
import type { GameItem } from '../../../../shared/game/types'
import { SPECIAL_PROXY_NAMES } from './helpers'
import NodePickerModal, { type NodePickerItem, type NodePickerSpecialOption } from './node-picker'
import type { GameAccelController } from './use-game-accel'

interface GamesPanelProps {
  ctrl: GameAccelController
  onScan: () => void
}

const GamesPanel: React.FC<GamesPanelProps> = ({ ctrl, onScan }) => {
  const { t } = useTranslation()
  const { draft, groups, proxies, groupNames, update } = ctrl
  const [adding, setAdding] = useState(false)
  const [policyPicker, setPolicyPicker] = useState<{ id: string; name: string }>()

  const { pickerItems, knownPolicies } = useMemo(() => {
    const excluded = new Set(
      [
        groupNames.game,
        groupNames.platform,
        groupNames.download,
        groupNames.antiCheat,
        draft?.groupNames.game,
        draft?.groupNames.platform,
        draft?.groupNames.download,
        draft?.groupNames.antiCheat,
        'GLOBAL'
      ].filter(Boolean)
    )
    const groupNamesList = (groups ?? [])
      .map((group) => group.name)
      .filter((name, index, values) => !excluded.has(name) && values.indexOf(name) === index)
    const groupSet = new Set(groupNamesList)
    const nodes = Object.values(proxies?.proxies ?? {})
      .filter((proxy): proxy is IMihomoProxy => !('all' in proxy))
      .filter(
        (proxy) =>
          !SPECIAL_PROXY_NAMES.has(proxy.name) &&
          !proxy['provider-name'] &&
          !excluded.has(proxy.name) &&
          !groupSet.has(proxy.name)
      )
      .filter(
        (proxy, index, values) => values.findIndex((item) => item.name === proxy.name) === index
      )
    const items: NodePickerItem[] = [
      ...groupNamesList.map((name) => ({ name, kind: 'group' as const })),
      ...nodes.map((node) => ({
        name: node.name,
        kind: 'node' as const,
        udp: node.udp,
        history: node.history
      }))
    ]
    return { pickerItems: items, knownPolicies: new Set(items.map((item) => item.name)) }
  }, [draft?.groupNames, groupNames, groups, proxies])

  if (!draft) return null

  const specialOptions: NodePickerSpecialOption[] = [
    { value: 'inherit', label: t('gameAccel.policyInherit') },
    { value: 'DIRECT', label: t('gameAccel.policyDirect') }
  ]

  const patchGame = (id: string, patch: Partial<GameItem>): void => {
    update({
      games: draft.games.map((game) =>
        game.id === id ? { ...game, ...patch, updatedAt: Date.now() } : game
      )
    })
  }

  const policyLabel = (policy: string | undefined): string => {
    if (!policy || policy === 'inherit') return t('gameAccel.policyInherit')
    if (policy === 'DIRECT') return t('gameAccel.policyDirect')
    return knownPolicies.has(policy) ? policy : `${policy} (${t('gameAccel.policyMissing')})`
  }

  const addGame = async (): Promise<void> => {
    setAdding(true)
    try {
      const files = await getFilePath(['exe'], t('gameAccel.addGameTitle'), 'Executable')
      if (!files?.length) return
      const results = await Promise.all(files.map((file) => gameAccelAddFromPath(file)))
      const additions = results.filter((result) => !result.duplicate).map((result) => result.game)
      if (results.some((result) => result.duplicate)) toast.error(t('gameAccel.duplicateGame'))
      if (additions.length) update({ games: [...draft.games, ...additions] })
    } catch (error) {
      toast.error(String(error))
    } finally {
      setAdding(false)
    }
  }

  return (
    <Card data-testid="game-games" className="shadow-none">
      <CardHeader className="flex items-center justify-between gap-2 p-4 pb-0">
        <h3 className="font-bold">{t('gameAccel.games')}</h3>
        <div className="flex items-center gap-2">
          <span data-testid="game-scan">
            <Button size="sm" variant="flat" onPress={onScan}>
              {t('gameAccel.scan')}
            </Button>
          </span>
          <span data-testid="game-add">
            <Button
              size="sm"
              variant="flat"
              color="primary"
              isLoading={adding}
              startContent={<IoAdd />}
              onPress={() => void addGame()}
            >
              {t('gameAccel.addGame')}
            </Button>
          </span>
        </div>
      </CardHeader>
      <CardBody className="p-4">
        {draft.games.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-medium border border-dashed border-default-300 px-4 py-6 text-center">
            <IoGameControllerOutline className="text-3xl text-default-400" />
            <p className="text-small text-default-500">{t('gameAccel.emptyGames')}</p>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {draft.games.map((game) => (
              <div
                key={game.id}
                data-testid={`game-item-${game.id}`}
                className="flex flex-col gap-2 rounded-medium border border-default-200 p-3"
              >
                <div className="flex items-center gap-3">
                  {game.icon ? (
                    <img
                      src={game.icon}
                      alt=""
                      className="h-8 w-8 shrink-0 rounded-medium object-contain"
                    />
                  ) : null}
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{game.name}</p>
                    <p className="truncate text-tiny text-default-500">
                      {game.match.processPaths[0] ??
                        game.match.directories[0] ??
                        game.match.processNames[0] ??
                        '—'}
                    </p>
                  </div>
                  <Chip size="sm" variant="flat">
                    {t(`gameAccel.source.${game.source}`, { defaultValue: game.source })}
                  </Chip>
                  <Switch
                    aria-label={game.name}
                    isSelected={game.enable}
                    onValueChange={(enable) => patchGame(game.id, { enable })}
                  />
                  <Button
                    isIconOnly
                    size="sm"
                    variant="light"
                    color="danger"
                    aria-label={t('common.delete')}
                    onPress={() =>
                      update({ games: draft.games.filter((item) => item.id !== game.id) })
                    }
                  >
                    <IoTrashOutline />
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-2 border-t border-default-100 pt-2">
                  <span className="text-tiny text-default-500">{t('gameAccel.gamePolicy')}</span>
                  <Button
                    size="sm"
                    variant="flat"
                    className="h-8 min-w-40 flex-1 justify-between px-2"
                    data-testid={`game-policy-${game.id}`}
                    aria-label={t('gameAccel.gamePolicy')}
                    onPress={() => setPolicyPicker({ id: game.id, name: game.name })}
                  >
                    <span className="min-w-0 truncate">{policyLabel(game.policy)}</span>
                    <span className="shrink-0 text-tiny text-default-500">
                      {t('gameAccel.chooseNode')}
                    </span>
                  </Button>
                  <Tabs
                    size="sm"
                    aria-label={t('gameAccel.routeMode')}
                    data-testid={`game-route-${game.id}`}
                    selectedKey={game.routeMode}
                    onSelectionChange={(key) => {
                      if (key === 'process' || key === 'global')
                        patchGame(game.id, { routeMode: key })
                    }}
                  >
                    <Tab key="process" title={t('gameAccel.routeProcess')} />
                    <Tab key="global" title={t('gameAccel.routeGlobal')} />
                  </Tabs>
                </div>
                {game.routeMode === 'global' && (
                  <p className="text-tiny text-default-500">{t('gameAccel.routeGlobalHint')}</p>
                )}
              </div>
            ))}
          </div>
        )}
      </CardBody>
      {policyPicker && (
        <NodePickerModal
          isOpen
          onOpenChange={(open) => {
            if (!open) setPolicyPicker(undefined)
          }}
          title={`${t('gameAccel.gamePolicy')}: ${policyPicker.name}`}
          items={pickerItems}
          specialOptions={specialOptions}
          current={draft.games.find((game) => game.id === policyPicker.id)?.policy || 'inherit'}
          onSelect={(value) => patchGame(policyPicker.id, { policy: value })}
        />
      )}
    </Card>
  )
}

export default GamesPanel
