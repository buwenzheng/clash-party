import path from 'node:path'
import type { GameCandidate, GameSource } from '../../shared/game/types'

// Publishers whose titles usually connect to overseas servers. Domestic operators (Tencent,
// NetEase, the miHoYo CN builds) are intentionally absent: proxying them only adds latency.
const PUBLISHER_SOURCES: { pattern: RegExp; source: GameSource }[] = [
  { pattern: /riot games/i, source: 'riot' },
  { pattern: /blizzard/i, source: 'battlenet' },
  { pattern: /electronic arts/i, source: 'ea' },
  { pattern: /ubisoft/i, source: 'ubisoft' },
  { pattern: /rockstar games/i, source: 'manual' },
  { pattern: /hoyoverse|cognosphere/i, source: 'manual' },
  { pattern: /bethesda/i, source: 'manual' },
  { pattern: /wargaming/i, source: 'manual' }
]

const NON_GAME_NAME =
  /launcher|vanguard|^battle\.net$|^ea app$|^ea desktop|ubisoft connect|uplay|redistributable|directx|anti-?cheat|uninstall|^origin$|^riot client$|social club|\bhelper\b/i

const AUXILIARY_EXECUTABLE =
  /unins|crash|report|setup|install|launcher|redist|helper|dxsetup|easyanticheat|battleye|vc_?redist|updater|cefprocess|webhelper/i

interface UninstallEntry {
  DisplayName?: unknown
  Publisher?: unknown
  InstallLocation?: unknown
  DisplayIcon?: unknown
  PSChildName?: unknown
}

function asTrimmed(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function stripQuotes(value: string): string {
  return value.replace(/^"+|"+$/g, '').trim()
}

/** `"C:\Game\game.exe",0` -> `C:\Game\game.exe`; returns '' for non-exe icons. */
export function parseDisplayIcon(value: string): string {
  const cleaned = stripQuotes(value.replace(/,\s*-?\d+\s*$/, ''))
  return /\.exe$/i.test(cleaned) ? cleaned : ''
}

/** Parses `Get-ItemProperty ... | ConvertTo-Json` output into overseas game candidates. */
export function parseUninstallEntries(json: string): GameCandidate[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    return []
  }
  const entries = (Array.isArray(parsed) ? parsed : [parsed]) as UninstallEntry[]
  const candidates: GameCandidate[] = []
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue
    const name = asTrimmed(entry.DisplayName)
    const publisher = asTrimmed(entry.Publisher)
    const directory = stripQuotes(asTrimmed(entry.InstallLocation)).replace(/[\\/]+$/, '')
    if (!name || !publisher || !directory || NON_GAME_NAME.test(name)) continue
    const source = PUBLISHER_SOURCES.find((item) => item.pattern.test(publisher))?.source
    if (!source) continue
    const icon = parseDisplayIcon(asTrimmed(entry.DisplayIcon))
    candidates.push({
      source,
      sourceId: asTrimmed(entry.PSChildName) || name,
      name,
      directory,
      executables: icon && !AUXILIARY_EXECUTABLE.test(path.win32.basename(icon)) ? [icon] : [],
      added: false
    })
  }
  return candidates
}

/** Reads a GOG `goggame-<id>.info` file: display name and primary executable. */
export function parseGogInfo(
  content: string,
  directory: string
): { name?: string; executable?: string } {
  let data: Record<string, unknown>
  try {
    data = JSON.parse(content) as Record<string, unknown>
  } catch {
    return {}
  }
  const name = asTrimmed(data.name) || undefined
  const tasks = Array.isArray(data.playTasks) ? (data.playTasks as Record<string, unknown>[]) : []
  const primary =
    tasks.find((task) => task?.isPrimary === true && typeof task.path === 'string') ??
    tasks.find((task) => task?.category === 'game' && typeof task.path === 'string')
  const relative = asTrimmed(primary?.path)
  const executable = relative
    ? path.win32.isAbsolute(relative)
      ? relative
      : path.win32.join(directory, relative)
    : undefined
  return { ...(name ? { name } : {}), ...(executable ? { executable } : {}) }
}

export function isAuxiliaryExecutable(fileName: string): boolean {
  return AUXILIARY_EXECUTABLE.test(fileName)
}

/** Picks the largest non-auxiliary exe, which is almost always the game itself. */
export function pickPrimaryExecutable(files: { name: string; size: number }[]): string | undefined {
  return files
    .filter((file) => /\.exe$/i.test(file.name) && !isAuxiliaryExecutable(file.name))
    .sort((a, b) => b.size - a.size)[0]?.name
}
