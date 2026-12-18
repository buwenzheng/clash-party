import { Button, Card, CardBody, Chip, Spinner } from '@heroui/react'
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { delayTone, nodeDelay } from './helpers'
import NodePickerModal, { type NodePickerItem } from './node-picker'

export interface GroupAction {
  label: string
  onPress: () => Promise<void>
}

interface GroupCardProps {
  testId: string
  title: string
  groupName: string
  groups: IMihomoMixedGroup[] | undefined
  hint: string
  note?: string
  disabled?: boolean
  actions?: GroupAction[]
  onChange: (group: string, proxy: string) => Promise<void>
}

/** Follows `now` through nested groups so "🎮 自动优选" shows the node it actually picked. */
function resolveNode(groups: IMihomoMixedGroup[] | undefined, name: string): string | undefined {
  const seen = new Set<string>()
  let current = name
  while (!seen.has(current)) {
    seen.add(current)
    const group = groups?.find((item) => item.name === current)
    if (!group?.now) return current === name ? undefined : current
    current = group.now
  }
  return undefined
}

const GroupCard: React.FC<GroupCardProps> = ({
  testId,
  title,
  groupName,
  groups,
  hint,
  note,
  disabled = false,
  actions = [],
  onChange
}) => {
  const { t } = useTranslation()
  const [changing, setChanging] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const group = groups?.find((item) => item.name === groupName)
  const node = group ? resolveNode(groups, group.now) : undefined
  const delay = nodeDelay(groups, node ?? group?.now)
  const pickerItems: NodePickerItem[] = (group?.all ?? []).map((item) => ({
    name: item.name,
    kind: 'all' in item ? 'group' : 'node',
    udp: 'all' in item ? undefined : item.udp,
    provider: 'all' in item ? undefined : item['provider-name'],
    history: item.history
  }))

  return (
    <div data-testid={testId}>
      <Card className="h-full border border-default-200 shadow-none">
        <CardBody className="gap-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="min-w-0 truncate font-bold">{title}</h3>
            {delay !== undefined && (
              <Chip size="sm" variant="flat" color={delayTone(delay)}>
                {delay > 0 ? `${delay} ms` : t('proxies.delay.timeout')}
              </Chip>
            )}
          </div>
          {group ? (
            <Button
              size="sm"
              variant="flat"
              className="h-8 w-full justify-between px-2"
              data-testid={`${testId}-picker`}
              isDisabled={disabled || changing}
              onPress={() => setPickerOpen(true)}
            >
              <span
                className="min-w-0 truncate"
                title={node ? `${group.now} → ${node}` : group.now}
              >
                {node ? `${group.now} → ${node}` : group.now}
              </span>
              <span className="shrink-0 text-tiny text-default-500">
                {changing ? <Spinner size="sm" /> : t('gameAccel.chooseNode')}
              </span>
            </Button>
          ) : (
            <p className="text-tiny leading-5 text-default-500">{hint}</p>
          )}
          {group && note && <p className="text-tiny leading-5 text-default-500">{note}</p>}
          {group && actions.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {actions.map((action) => (
                <Button
                  key={action.label}
                  size="sm"
                  variant="flat"
                  isDisabled={disabled || changing}
                  onPress={async () => {
                    setChanging(true)
                    try {
                      await action.onPress()
                    } finally {
                      setChanging(false)
                    }
                  }}
                >
                  {action.label}
                </Button>
              ))}
            </div>
          )}
        </CardBody>
      </Card>
      {group && (
        <NodePickerModal
          isOpen={pickerOpen}
          onOpenChange={setPickerOpen}
          title={title}
          items={pickerItems}
          current={group.now}
          onSelect={async (value) => {
            if (value === group.now) return
            setChanging(true)
            try {
              await onChange(group.name, value)
            } finally {
              setChanging(false)
            }
          }}
        />
      )}
    </div>
  )
}

export default GroupCard
