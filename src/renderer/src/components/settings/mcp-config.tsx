import React, { useEffect, useRef, useState } from 'react'
import { Button, Input, Switch, Tooltip } from '@heroui/react'
import { IoIosHelpCircle } from 'react-icons/io'
import { toast } from '@renderer/components/base/toast'
import SettingItem from '@renderer/components/base/base-setting-item'
import SettingCard from '@renderer/components/base/base-setting-card'
import { useAppConfig } from '@renderer/hooks/use-app-config'
import { useTranslation } from 'react-i18next'
import {
  getAppConfig,
  getMcpStatus,
  importMcpAgent,
  patchAppConfig as saveAppConfig
} from '@renderer/utils/ipc'
import { mcpAgents, type McpAgent } from '../../../../shared/mcp-agents'

const agentNames: Record<McpAgent, string> = {
  cursor: 'Cursor',
  vscode: 'VS Code',
  'claude-code': 'Claude Code',
  codex: 'Codex'
}

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const McpConfig: React.FC = () => {
  const { t } = useTranslation()
  const { appConfig, patchAppConfig, mutateAppConfig } = useAppConfig()
  const {
    mcpEnabled = false,
    mcpAllowWrites = false,
    mcpAutoApprove = false,
    mcpPort = 28765,
    mcpToken = ''
  } = appConfig || {}
  const [port, setPort] = useState(String(mcpPort))
  const [token, setToken] = useState(mcpToken)
  const [importing, setImporting] = useState<McpAgent | undefined>()
  const pendingSave = useRef<Promise<void>>(Promise.resolve())

  useEffect(() => {
    setPort(String(mcpPort))
  }, [mcpPort])
  useEffect(() => setToken(mcpToken), [mcpToken])

  const normalizedPort = (): number => {
    const value = Number(port)
    return Number.isInteger(value) && value >= 1024 && value <= 65535 ? value : 28765
  }

  const saveConnection = (patch: Partial<IAppConfig>): Promise<void> => {
    const task = pendingSave.current.catch(() => {}).then(() => saveAppConfig(patch))
    pendingSave.current = task
    return task.finally(() => mutateAppConfig())
  }

  const waitForGeneratedToken = async (): Promise<string> => {
    for (let attempt = 0; attempt < 20; attempt++) {
      const config = await getAppConfig(true)
      const next = config.mcpToken?.trim()
      if (next) {
        setToken(next)
        return next
      }
      await delay(100)
    }
    return ''
  }

  const waitForMcpServer = async (): Promise<boolean> => {
    for (let attempt = 0; attempt < 20; attempt++) {
      const status = await getMcpStatus()
      if (status.running) return true
      await delay(100)
    }
    return false
  }

  const importAgent = async (agent: McpAgent): Promise<void> => {
    if (importing) return
    setImporting(agent)
    try {
      const nextToken = token.trim()
      await saveConnection({
        mcpPort: normalizedPort(),
        ...(nextToken ? { mcpToken: nextToken } : {})
      })
      if (!nextToken) await waitForGeneratedToken()
      const result = await importMcpAgent(agent)
      if (result.status === 'error') {
        toast.error(t(`settings.mcp.importError.${result.code}`))
      } else if (result.status !== 'cancelled') {
        toast.success(t(`settings.mcp.importResult.${result.status}`, { agent: agentNames[agent] }))
      }
    } catch {
      toast.error(t('settings.mcp.importError.saveFailed'))
    } finally {
      setImporting(undefined)
    }
  }

  return (
    <SettingCard title={t('settings.mcp.title')}>
      <SettingItem title={t('settings.mcp.enabled')} divider>
        <Switch
          size="sm"
          isSelected={mcpEnabled}
          onValueChange={async (value) => {
            try {
              await patchAppConfig({ mcpEnabled: value })
              if (!value) return
              await waitForGeneratedToken()
              if (!(await waitForMcpServer())) {
                toast.error(t('settings.mcp.startFailed'))
              }
              mutateAppConfig()
            } catch (error) {
              toast.error(String(error))
            }
          }}
        />
      </SettingItem>
      <SettingItem title={t('settings.mcp.allowWrites')} divider>
        <Switch
          size="sm"
          isSelected={mcpAllowWrites}
          isDisabled={!mcpEnabled}
          onValueChange={async (value) => {
            try {
              await patchAppConfig({ mcpAllowWrites: value })
            } catch (error) {
              toast.error(String(error))
            }
          }}
        />
      </SettingItem>
      <SettingItem
        title={t('settings.mcp.autoApprove')}
        actions={
          <Tooltip content={t('settings.mcp.autoApproveHint')}>
            <Button isIconOnly size="sm" variant="light">
              <IoIosHelpCircle className="text-lg" />
            </Button>
          </Tooltip>
        }
        divider
      >
        <Switch
          size="sm"
          isSelected={mcpAutoApprove}
          isDisabled={!mcpEnabled || !mcpAllowWrites}
          onValueChange={async (value) => {
            try {
              await patchAppConfig({ mcpAutoApprove: value })
            } catch (error) {
              toast.error(String(error))
            }
          }}
        />
      </SettingItem>
      <SettingItem title={t('settings.mcp.port')} divider>
        <Input
          size="sm"
          className="w-28"
          value={port}
          onValueChange={setPort}
          onBlur={async () => {
            const value = normalizedPort()
            setPort(String(value))
            try {
              await saveConnection({ mcpPort: value })
              if (mcpEnabled && !(await waitForMcpServer())) {
                toast.error(t('settings.mcp.startFailed'))
              }
            } catch {
              toast.error(t('settings.mcp.importError.saveFailed'))
            }
          }}
        />
      </SettingItem>
      <SettingItem title={t('settings.mcp.token')} divider>
        <Input
          size="sm"
          className="w-70"
          value={token}
          placeholder={t('settings.mcp.tokenPlaceholder')}
          onValueChange={setToken}
          onBlur={async () => {
            const nextToken = token.trim()
            try {
              if (!nextToken) {
                if (mcpEnabled) await waitForGeneratedToken()
                else await mutateAppConfig()
                return
              }
              await saveConnection({ mcpToken: nextToken })
            } catch {
              toast.error(t('settings.mcp.importError.saveFailed'))
            }
          }}
        />
      </SettingItem>
      <SettingItem title={t('settings.mcp.importTitle')} divider>
        <div className="flex flex-wrap gap-2">
          {mcpAgents.map((agent) => (
            <Button
              key={agent}
              size="sm"
              variant="flat"
              isDisabled={!mcpEnabled || Boolean(importing)}
              isLoading={importing === agent}
              onPress={() => void importAgent(agent)}
            >
              {agentNames[agent]}
            </Button>
          ))}
        </div>
      </SettingItem>
      <div className="text-xs text-foreground-500 px-1 pb-1">{t('settings.mcp.importHint')}</div>
    </SettingCard>
  )
}

export default McpConfig
