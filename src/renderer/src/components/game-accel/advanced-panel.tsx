import { Button, Card, CardBody, CardHeader, Chip, Input, Switch, Tab, Tabs } from '@heroui/react'
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { IoChevronDown, IoChevronUp } from 'react-icons/io5'
import type { DirectEntry } from '../../../../shared/game/types'
import type { GameAccelController } from './use-game-accel'

const IPV4_CIDR = /^\d{1,3}(?:\.\d{1,3}){3}(?:\/\d{1,2})?$/
const IPV6_CIDR = /^[0-9a-f:]+:[0-9a-f:]*(?:\/\d{1,3})?$/i

function normalizeHost(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .split(/[/?#]/)[0]
    .replace(/^\*\./, '')
}

function toDirectEntry(value: string): DirectEntry | undefined {
  const raw = value.trim()
  if (IPV4_CIDR.test(raw)) {
    return {
      value: raw.includes('/') ? raw : `${raw}/32`,
      kind: 'cidr',
      origin: 'user',
      addedAt: Date.now()
    }
  }
  if (IPV6_CIDR.test(raw)) {
    return {
      value: raw.includes('/') ? raw : `${raw}/128`,
      kind: 'cidr',
      origin: 'user',
      addedAt: Date.now()
    }
  }
  const host = normalizeHost(raw)
  return host ? { value: host, kind: 'domain', origin: 'user', addedAt: Date.now() } : undefined
}

interface RowProps {
  title: string
  hint?: string
  children: React.ReactNode
  testId?: string
}

const Row: React.FC<RowProps> = ({ title, hint, children, testId }) => (
  <div
    data-testid={testId}
    className="flex flex-col gap-2 border-b border-default-100 py-3 last:border-none md:flex-row md:items-center md:justify-between"
  >
    <div className="min-w-0">
      <p className="text-small font-medium">{title}</p>
      {hint && <p className="text-tiny leading-5 text-default-500">{hint}</p>}
    </div>
    <div className="shrink-0">{children}</div>
  </div>
)

interface AdvancedPanelProps {
  ctrl: GameAccelController
}

const AdvancedPanel: React.FC<AdvancedPanelProps> = ({ ctrl }) => {
  const { t } = useTranslation()
  const { draft, groups, update, isGeneratedGroup } = ctrl
  const [open, setOpen] = useState(false)
  const [directInput, setDirectInput] = useState('')
  const [proxyInput, setProxyInput] = useState('')
  if (!draft) return null

  const upstreamOptions = [
    ...(draft.platformUpstream && !isGeneratedGroup(draft.platformUpstream)
      ? [draft.platformUpstream]
      : []),
    ...(groups ?? [])
      .map((group) => group.name)
      .filter(
        (name) =>
          name !== 'GLOBAL' &&
          name !== 'auto' &&
          name !== draft.platformUpstream &&
          !isGeneratedGroup(name)
      )
  ]

  const addDirect = (): void => {
    const entry = toDirectEntry(directInput)
    if (!entry) return
    if (!draft.customDirect.some((item) => item.value === entry.value)) {
      update({ customDirect: [...draft.customDirect, entry] })
    }
    setDirectInput('')
  }

  const addProxy = (): void => {
    const value = toDirectEntry(proxyInput)?.value
    if (!value) return
    if (!draft.customProxy.includes(value)) update({ customProxy: [...draft.customProxy, value] })
    setProxyInput('')
  }

  return (
    <Card data-testid="game-advanced" className="shadow-none">
      <CardHeader className="p-0">
        <button
          type="button"
          data-testid="game-advanced-toggle"
          className="flex w-full items-center justify-between gap-2 p-4 text-left"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <div>
            <h3 className="font-bold">{t('gameAccel.advanced')}</h3>
            <p className="text-tiny text-default-500">{t('gameAccel.advancedHint')}</p>
          </div>
          {open ? <IoChevronUp /> : <IoChevronDown />}
        </button>
      </CardHeader>
      {open && (
        <CardBody className="px-4 pb-4 pt-0">
          <Row
            title={t('gameAccel.mode')}
            hint={t(`gameAccel.modeHint.${draft.mode}`)}
            testId="game-mode"
          >
            <Tabs
              size="sm"
              aria-label={t('gameAccel.mode')}
              selectedKey={draft.mode}
              onSelectionChange={(key) => {
                if (key === 'overlay' || key === 'exclusive') update({ mode: key })
              }}
            >
              <Tab key="overlay" title={t('gameAccel.modeOverlay')} />
              <Tab key="exclusive" title={t('gameAccel.modeExclusive')} />
            </Tabs>
          </Row>

          <Row
            title={t('gameAccel.upstream')}
            hint={t('gameAccel.upstreamHint')}
            testId="game-upstream"
          >
            <select
              className="h-8 w-48 rounded-medium border border-default-200 bg-transparent px-2 text-small"
              aria-label={t('gameAccel.upstream')}
              value={draft.platformUpstream ?? 'auto'}
              onChange={(event) => {
                const value = event.target.value
                update({ platformUpstream: value === 'auto' ? undefined : value })
              }}
            >
              <option value="auto">{t('gameAccel.upstreamAuto')}</option>
              {upstreamOptions.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </Row>

          <Row
            title={t('gameAccel.downloadViaProxy')}
            hint={t('gameAccel.downloadViaProxyHint')}
            testId="game-download-proxy"
          >
            <Switch
              aria-label={t('gameAccel.downloadViaProxy')}
              isSelected={draft.downloadViaProxy}
              onValueChange={(downloadViaProxy) => update({ downloadViaProxy })}
            />
          </Row>

          <Row title={t('gameAccel.antiCheat')} hint={t('gameAccel.antiCheatHint')}>
            <Switch
              aria-label={t('gameAccel.antiCheat')}
              isSelected={draft.antiCheat}
              onValueChange={(antiCheat) => update({ antiCheat })}
            />
          </Row>

          <Row title={t('gameAccel.sessionProtect')} hint={t('gameAccel.sessionProtectHint')}>
            <Switch
              aria-label={t('gameAccel.sessionProtect')}
              isSelected={draft.session.protect}
              onValueChange={(protect) => update({ session: { ...draft.session, protect } })}
            />
          </Row>

          <Row
            title={t('gameAccel.regions')}
            hint={t('gameAccel.regionsHint')}
            testId="game-regions"
          >
            <div className="flex max-w-md flex-wrap justify-end gap-2">
              {draft.regions.map((region, index) => (
                <Chip
                  key={region.name}
                  as="button"
                  variant={region.enable ? 'solid' : 'bordered'}
                  color={region.enable ? 'primary' : 'default'}
                  className="cursor-pointer"
                  onClick={() =>
                    update({
                      regions: draft.regions.map((item, i) =>
                        i === index ? { ...item, enable: !item.enable } : item
                      )
                    })
                  }
                >
                  {region.name}
                </Chip>
              ))}
            </div>
          </Row>

          <Row
            title={t('gameAccel.guard')}
            hint={t('gameAccel.guardHint', {
              total: draft.guard.totalThresholdMB,
              speed: draft.guard.speedThresholdMBps,
              duration: draft.guard.speedDurationSec
            })}
            testId="game-guard"
          >
            <Switch
              aria-label={t('gameAccel.guard')}
              isSelected={draft.guard.enable}
              onValueChange={(enable) => update({ guard: { ...draft.guard, enable } })}
            />
          </Row>

          <Row title={t('gameAccel.guardAutoDirect')} hint={t('gameAccel.guardAutoDirectHint')}>
            <Switch
              aria-label={t('gameAccel.guardAutoDirect')}
              isDisabled={!draft.guard.enable}
              isSelected={draft.guard.autoDirect}
              onValueChange={(autoDirect) => update({ guard: { ...draft.guard, autoDirect } })}
            />
          </Row>

          <div
            data-testid="game-direct-list"
            className="flex flex-col gap-2 border-b border-default-100 py-3"
          >
            <p className="text-small font-medium">{t('gameAccel.directList')}</p>
            <p className="text-tiny text-default-500">{t('gameAccel.directListHint')}</p>
            <div className="flex gap-2">
              <Input
                size="sm"
                value={directInput}
                placeholder={t('gameAccel.listPlaceholder')}
                onValueChange={setDirectInput}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') addDirect()
                }}
              />
              <Button size="sm" variant="flat" onPress={addDirect}>
                {t('gameAccel.listAdd')}
              </Button>
            </div>
            <div className="flex flex-wrap gap-2">
              {draft.customDirect.length === 0 && (
                <span className="text-tiny text-default-400">{t('gameAccel.listEmpty')}</span>
              )}
              {draft.customDirect.map((entry) => (
                <Chip
                  key={`${entry.kind}:${entry.value}`}
                  size="sm"
                  variant="flat"
                  color={entry.origin === 'guard' ? 'warning' : 'default'}
                  onClose={() =>
                    update({
                      customDirect: draft.customDirect.filter((item) => item.value !== entry.value)
                    })
                  }
                >
                  {entry.value}
                  {entry.origin === 'guard' ? ` · ${t('gameAccel.fromGuard')}` : ''}
                </Chip>
              ))}
            </div>
          </div>

          <div data-testid="game-proxy-list" className="flex flex-col gap-2 py-3">
            <p className="text-small font-medium">{t('gameAccel.proxyList')}</p>
            <p className="text-tiny text-default-500">{t('gameAccel.proxyListHint')}</p>
            <div className="flex gap-2">
              <Input
                size="sm"
                value={proxyInput}
                placeholder={t('gameAccel.listPlaceholderDomain')}
                onValueChange={setProxyInput}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') addProxy()
                }}
              />
              <Button size="sm" variant="flat" onPress={addProxy}>
                {t('gameAccel.listAdd')}
              </Button>
            </div>
            <div className="flex flex-wrap gap-2">
              {draft.customProxy.length === 0 && (
                <span className="text-tiny text-default-400">{t('gameAccel.listEmpty')}</span>
              )}
              {draft.customProxy.map((value) => (
                <Chip
                  key={value}
                  size="sm"
                  variant="flat"
                  onClose={() =>
                    update({ customProxy: draft.customProxy.filter((item) => item !== value) })
                  }
                >
                  {value}
                </Chip>
              ))}
            </div>
          </div>
        </CardBody>
      )}
    </Card>
  )
}

export default AdvancedPanel
