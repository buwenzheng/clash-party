import * as z from 'zod/v4'
import type {
  GameAccelPreview,
  GameAccelState,
  GameCandidate,
  GameItem
} from '../../shared/game/types'
import { GAME_ACCEL_LISTEN_CHANNELS } from '../../shared/game/ipc-channels'
import {
  gameAccelDiagnose,
  gameAccelGetLiveState,
  gameAccelGetState,
  gameAccelOptimizeGroup,
  gameAccelPreview,
  gameAccelRemoveGame,
  gameAccelRestoreAuto,
  gameAccelSetEnable,
  gameAccelSetPlatformDirect,
  gameAccelTrafficTop,
  gameAccelUpsertGame
} from '../game/ipc'
import { scanGameCandidates } from '../game/scan'
import { publicScalar } from './security'

const gameIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9._-]+$/)

function sanitizeGame(game: GameItem): Record<string, unknown> {
  return {
    id: publicScalar(game.id),
    name: publicScalar(game.name),
    source: publicScalar(game.source),
    sourceId: publicScalar(game.sourceId),
    enable: game.enable === true,
    policy: publicScalar(game.policy),
    routeMode: publicScalar(game.routeMode),
    processNames: game.match.processNames,
    processPaths: game.match.processPaths,
    directories: game.match.directories,
    domains: game.match.domains,
    ipCidrs: game.match.ipCidrs
  }
}

function sanitizeCandidate(candidate: GameCandidate): Record<string, unknown> {
  return {
    source: publicScalar(candidate.source),
    sourceId: publicScalar(candidate.sourceId),
    name: publicScalar(candidate.name),
    directory: publicScalar(candidate.directory),
    executables: candidate.executables,
    added: candidate.added === true
  }
}

function sanitizeState(state: GameAccelState): Record<string, unknown> {
  return {
    enable: state.enable === true,
    mode: publicScalar(state.config.mode),
    downloadViaProxy: state.config.downloadViaProxy === true,
    groupNames: state.lastCompile?.groupNames ?? state.config.groupNames,
    games: state.config.games.map(sanitizeGame),
    diagnostics: state.diagnostics.map((item) => ({
      code: publicScalar(item.code),
      level: publicScalar(item.level),
      message: publicScalar(item.message)
    })),
    lastCompile: state.lastCompile
      ? {
          rules: state.lastCompile.rules.length,
          groups: state.lastCompile.groups,
          groupNames: state.lastCompile.groupNames
        }
      : null
  }
}

function sanitizePreview(preview: GameAccelPreview): Record<string, unknown> {
  return {
    summary: {
      rules: preview.summary.rules.length,
      groups: preview.summary.groups,
      groupNames: preview.summary.groupNames
    },
    diagnostics: preview.diagnostics.map((item) => ({
      code: publicScalar(item.code),
      level: publicScalar(item.level),
      message: publicScalar(item.message)
    }))
  }
}

const gameMatchSchema = z.strictObject({
  directories: z.array(z.string().min(1).max(1024)).max(32).default([]),
  processNames: z.array(z.string().min(1).max(256)).max(64).default([]),
  processPaths: z.array(z.string().min(1).max(1024)).max(32).default([]),
  domains: z.array(z.string().min(1).max(253)).max(64).default([]),
  ipCidrs: z.array(z.string().min(1).max(64)).max(64).default([])
})

export const gameUpsertSchema = z.strictObject({
  id: gameIdSchema,
  name: z
    .string()
    .min(1)
    .max(256)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u),
  source: z.enum([
    'steam',
    'epic',
    'gog',
    'ubisoft',
    'ea',
    'battlenet',
    'xbox',
    'riot',
    'manual',
    'capture'
  ]),
  sourceId: z.string().min(1).max(128).optional(),
  enable: z.boolean().default(true),
  match: gameMatchSchema,
  policy: z.string().min(1).max(256).default('inherit'),
  routeMode: z.enum(['process', 'global']).default('process')
})

export const gameRefreshChannels = [
  GAME_ACCEL_LISTEN_CHANNELS.updated,
  'groupsUpdated',
  'rulesUpdated'
] as const

export async function readGameAccelState(): Promise<Record<string, unknown>> {
  return sanitizeState(await gameAccelGetState())
}

export async function readGameLiveState(): Promise<Record<string, unknown>> {
  const live = await gameAccelGetLiveState()
  return {
    updatedAt: publicScalar(live.updatedAt),
    currentGame: live.currentGame
      ? { id: publicScalar(live.currentGame.id), name: publicScalar(live.currentGame.name) }
      : null,
    connections: live.connections,
    upload: live.upload,
    download: live.download,
    uploadSpeed: live.uploadSpeed,
    downloadSpeed: live.downloadSpeed,
    captureActive: live.captureActive === true,
    captureCount: live.capture.length,
    alertCount: live.alerts.length
  }
}

export async function scanGames(limit: number): Promise<Record<string, unknown>> {
  const candidates = (await scanGameCandidates()).map(sanitizeCandidate)
  return {
    items: candidates.slice(0, limit),
    total: candidates.length
  }
}

export async function readGamePreview(): Promise<Record<string, unknown>> {
  return sanitizePreview(await gameAccelPreview())
}

export async function diagnoseGameAccel(): Promise<unknown> {
  return (await gameAccelDiagnose()).map((item) => ({
    code: publicScalar(item.code),
    level: publicScalar(item.level),
    message: publicScalar(item.message)
  }))
}

export async function readGameTraffic(limit: number): Promise<unknown> {
  return (await gameAccelTrafficTop(limit)).map((item) => ({
    host: publicScalar(item.host),
    process: publicScalar(item.process),
    connections: item.connections,
    upload: item.upload,
    download: item.download,
    chain: item.chain
  }))
}

export async function setGameAccelEnable(enable: boolean): Promise<unknown> {
  return diagnoseAfter(await gameAccelSetEnable(enable))
}

function diagnoseAfter(diagnostics: Awaited<ReturnType<typeof gameAccelSetEnable>>): unknown {
  return diagnostics.map((item) => ({
    code: publicScalar(item.code),
    level: publicScalar(item.level),
    message: publicScalar(item.message)
  }))
}

export async function upsertGame(
  input: z.output<typeof gameUpsertSchema>
): Promise<{ success: true }> {
  const now = Date.now()
  await gameAccelUpsertGame({
    ...input,
    createdAt: now,
    updatedAt: now
  })
  return { success: true }
}

export async function removeGame(id: string): Promise<{ success: true }> {
  await gameAccelRemoveGame(id)
  return { success: true }
}

export async function optimizeGameGroup(group?: string): Promise<{ selected?: string }> {
  const selected = await gameAccelOptimizeGroup(group ?? '')
  return selected ? { selected } : {}
}

export async function setGamePlatformDirect(): Promise<{ success: true }> {
  await gameAccelSetPlatformDirect()
  return { success: true }
}

export async function restoreGameAuto(): Promise<{ success: true }> {
  await gameAccelRestoreAuto()
  return { success: true }
}

export { gameIdSchema }
