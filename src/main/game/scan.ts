import { execFile } from 'node:child_process'
import { mkdir, readFile, readdir, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { parse } from 'plist'
import { GAME_ACCEL_LOG_SCOPE } from '../../shared/game/constants'
import type { GameCandidate, GameSource } from '../../shared/game/types'
import { atomicWriteFile } from '../utils/safeFile'
import { createLogger } from '../utils/logger'
import { gameAccelCachePath } from './store'
import { isMacGameCategory } from './mac-category'
import { parseGogInfo, parseUninstallEntries, pickPrimaryExecutable } from './scan-parsers'

const execFileAsync = promisify(execFile)

const logger = createLogger(GAME_ACCEL_LOG_SCOPE)
const VDF_PATH = /"path"\s+"([^"]+)"/g

function unescapeVdf(value: string): string {
  return value.replace(/\\\\/g, '\\')
}

async function isFile(target: string): Promise<boolean> {
  try {
    return (await stat(target)).isFile()
  } catch {
    return false
  }
}

async function isDirectory(target: string): Promise<boolean> {
  try {
    return (await stat(target)).isDirectory()
  } catch {
    return false
  }
}

function steamRoots(): string[] {
  const home = os.homedir()
  const roots = [
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'],
    process.env.LOCALAPPDATA
  ]
    .filter((value): value is string => Boolean(value))
    .map((value) => path.join(value, 'Steam'))
  if (process.platform === 'win32') roots.push('C:\\Steam')
  if (process.platform === 'darwin') {
    roots.push(
      path.join(home, 'Library', 'Application Support', 'Steam'),
      '/Users/Shared/Library/Application Support/Steam'
    )
  }
  if (process.platform === 'linux') {
    roots.push(path.join(home, '.steam', 'steam'), path.join(home, '.local', 'share', 'Steam'))
  }
  return [...new Set(roots.map((value) => path.resolve(value)))]
}

async function steamLibraries(): Promise<string[]> {
  const libraries = new Set<string>()
  for (const root of steamRoots()) {
    const libraryFile = path.join(root, 'steamapps', 'libraryfolders.vdf')
    if (await isFile(libraryFile)) {
      const content = await readFile(libraryFile, 'utf8').catch(() => '')
      for (const match of content.matchAll(VDF_PATH)) {
        const library = match[1]?.trim()
        if (library) libraries.add(path.resolve(unescapeVdf(library)))
      }
    }
    if (await isDirectory(path.join(root, 'steamapps'))) libraries.add(root)
  }
  return [...libraries]
}

function acfField(content: string, name: string): string | undefined {
  const match = content.match(new RegExp(`"${name}"\\s+"([^"]*)"`, 'i'))
  return match?.[1]
}

async function scanSteam(): Promise<GameCandidate[]> {
  const candidates: GameCandidate[] = []
  for (const library of await steamLibraries()) {
    const steamapps = path.join(library, 'steamapps')
    if (!(await isDirectory(steamapps))) continue
    const entries = await readdir(steamapps).catch(() => [])
    for (const entry of entries) {
      if (!/^appmanifest_\d+\.acf$/i.test(entry)) continue
      const content = await readFile(path.join(steamapps, entry), 'utf8').catch(() => '')
      const name = acfField(content, 'name')
      const installDir = acfField(content, 'installdir')
      const appid = acfField(content, 'appid') ?? entry.match(/\d+/)?.[0]
      if (!name || !installDir || !appid) continue
      const directory = path.resolve(steamapps, 'common', unescapeVdf(installDir))
      if (!(await isDirectory(directory))) continue
      candidates.push({
        source: 'steam',
        sourceId: appid,
        name,
        directory,
        executables: [],
        added: false
      })
    }
  }
  return candidates
}

function epicManifestDirs(): string[] {
  const home = os.homedir()
  if (process.platform === 'win32') {
    return process.env.ProgramData
      ? [path.join(process.env.ProgramData, 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests')]
      : []
  }
  if (process.platform === 'darwin') {
    return [
      path.join(
        home,
        'Library',
        'Application Support',
        'Epic',
        'EpicGamesLauncher',
        'Data',
        'Manifests'
      ),
      '/Users/Shared/Epic/EpicGamesLauncher/Data/Manifests'
    ]
  }
  return [
    path.join(home, '.config', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests'),
    path.join(home, '.local', 'share', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests')
  ]
}

async function scanEpic(): Promise<GameCandidate[]> {
  const candidates: GameCandidate[] = []
  for (const manifestDir of epicManifestDirs()) {
    if (!(await isDirectory(manifestDir))) continue
    candidates.push(...(await scanEpicManifests(manifestDir)))
  }
  return candidates
}

async function scanEpicManifests(manifestDir: string): Promise<GameCandidate[]> {
  if (!(await isDirectory(manifestDir))) return []

  const candidates: GameCandidate[] = []
  const entries = await readdir(manifestDir).catch(() => [])
  for (const entry of entries) {
    if (!entry.toLowerCase().endsWith('.item')) continue
    const content = await readFile(path.join(manifestDir, entry), 'utf8').catch(() => '')
    let data: Record<string, unknown>
    try {
      data = JSON.parse(content) as Record<string, unknown>
    } catch {
      continue
    }
    const name =
      typeof data.DisplayName === 'string'
        ? data.DisplayName
        : typeof data.AppName === 'string'
          ? data.AppName
          : ''
    const install = typeof data.InstallLocation === 'string' ? data.InstallLocation : ''
    if (!name || !install) continue
    const directory = path.resolve(install)
    if (!(await isDirectory(directory))) continue
    const launch = typeof data.LaunchExecutable === 'string' ? data.LaunchExecutable.trim() : ''
    const executables = launch
      ? [path.isAbsolute(launch) ? launch : path.join(directory, launch)]
      : []
    candidates.push({
      source: 'epic',
      sourceId:
        typeof data.AppName === 'string'
          ? data.AppName
          : typeof data.CatalogItemId === 'string'
            ? data.CatalogItemId
            : entry,
      name,
      directory,
      executables,
      added: false
    })
  }
  return candidates
}

function dedupe(candidates: GameCandidate[]): GameCandidate[] {
  const seen = new Set<string>()
  return candidates.filter((candidate) => {
    const key =
      process.platform === 'win32' ? candidate.directory.toLowerCase() : candidate.directory
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export { isMacGameCategory }

async function readMacAppInfo(appPath: string): Promise<Record<string, unknown> | undefined> {
  const infoPath = path.join(appPath, 'Contents', 'Info.plist')
  try {
    const { stdout } = await execFileAsync('plutil', ['-convert', 'xml1', '-o', '-', infoPath], {
      timeout: 3000,
      maxBuffer: 1024 * 1024
    })
    const parsed: unknown = parse(String(stdout))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}

async function scanMacApps(): Promise<GameCandidate[]> {
  if (process.platform !== 'darwin') return []
  const home = os.homedir()
  const roots = ['/Applications', path.join(home, 'Applications')]
  const skip = new Set([
    'Clash Party.app',
    'Utilities.app',
    'System Settings.app',
    'System Preferences.app'
  ])
  const candidates: GameCandidate[] = []
  for (const root of roots) {
    if (!(await isDirectory(root))) continue
    const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (!entry.isDirectory() || !entry.name.endsWith('.app') || skip.has(entry.name)) continue
      const directory = path.join(root, entry.name)
      const info = await readMacAppInfo(directory)
      if (!isMacGameCategory(info?.LSApplicationCategoryType)) continue
      const macosDir = path.join(directory, 'Contents', 'MacOS')
      const executables: string[] = []
      if (await isDirectory(macosDir)) {
        const files = await readdir(macosDir).catch(() => [])
        for (const file of files) {
          executables.push(path.join(macosDir, file))
        }
      }
      const displayName =
        typeof info?.CFBundleDisplayName === 'string' && info.CFBundleDisplayName.trim()
          ? info.CFBundleDisplayName.trim()
          : typeof info?.CFBundleName === 'string' && info.CFBundleName.trim()
            ? info.CFBundleName.trim()
            : entry.name.replace(/\.app$/i, '')
      candidates.push({
        source: 'manual',
        sourceId:
          typeof info?.CFBundleIdentifier === 'string' && info.CFBundleIdentifier.trim()
            ? info.CFBundleIdentifier.trim()
            : entry.name.replace(/\.app$/i, ''),
        name: displayName,
        directory,
        executables,
        added: false
      })
    }
  }
  return candidates
}

async function scanKnownFolders(): Promise<GameCandidate[]> {
  if (process.platform !== 'win32') return []
  const programFiles = process.env.ProgramFiles
  const programFilesX86 = process.env['ProgramFiles(x86)']
  const roots: { source: GameSource; root: string }[] = [{ source: 'gog', root: 'C:\\GOG Games' }]
  if (programFilesX86) {
    roots.push(
      { source: 'gog', root: path.join(programFilesX86, 'GOG Galaxy', 'Games') },
      {
        source: 'ubisoft',
        root: path.join(programFilesX86, 'Ubisoft', 'Ubisoft Game Launcher', 'games')
      },
      { source: 'ea', root: path.join(programFilesX86, 'Origin Games') }
    )
  }
  if (programFiles) {
    roots.push(
      { source: 'gog', root: path.join(programFiles, 'GOG Galaxy', 'Games') },
      {
        source: 'ubisoft',
        root: path.join(programFiles, 'Ubisoft', 'Ubisoft Game Launcher', 'games')
      },
      { source: 'ea', root: path.join(programFiles, 'EA Games') },
      { source: 'ea', root: path.join(programFiles, 'Electronic Arts') }
    )
  }
  const candidates: GameCandidate[] = []
  for (const { source, root } of roots) {
    if (!root || !(await isDirectory(root))) continue
    const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const directory = path.join(root, entry.name)
      const gog = source === 'gog' ? await readGogInfo(directory) : {}
      candidates.push({
        source,
        sourceId: entry.name,
        name: gog.name ?? entry.name,
        directory,
        executables: gog.executable ? [gog.executable] : [],
        added: false
      })
    }
  }
  return candidates
}

async function readGogInfo(directory: string): Promise<{ name?: string; executable?: string }> {
  const files = await readdir(directory).catch(() => [])
  const info = files.find((file) => /^goggame-\d+\.info$/i.test(file))
  if (!info) return {}
  const content = await readFile(path.join(directory, info), 'utf8').catch(() => '')
  return parseGogInfo(content, directory)
}

const UNINSTALL_SCRIPT = [
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
  "$paths = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'," +
    "'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'," +
    "'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'",
  'Get-ItemProperty -Path $paths -ErrorAction SilentlyContinue |',
  'Where-Object { $_.InstallLocation -and $_.Publisher -and $_.DisplayName } |',
  'Select-Object DisplayName, Publisher, InstallLocation, DisplayIcon, PSChildName |',
  'ConvertTo-Json -Compress'
].join('\n')

async function scanWindowsUninstall(): Promise<GameCandidate[]> {
  if (process.platform !== 'win32') return []
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', UNINSTALL_SCRIPT],
      { timeout: 15000, maxBuffer: 8 * 1024 * 1024, windowsHide: true, encoding: 'utf8' }
    )
    const candidates: GameCandidate[] = []
    for (const candidate of parseUninstallEntries(String(stdout).trim())) {
      const directory = path.resolve(candidate.directory)
      if (await isDirectory(directory)) candidates.push({ ...candidate, directory })
    }
    return candidates
  } catch (error) {
    logger.warn('Registry game scan failed', error)
    return []
  }
}

async function attachPrimaryExecutable(candidate: GameCandidate): Promise<GameCandidate> {
  if (process.platform !== 'win32' || candidate.executables.length) return candidate
  const entries = await readdir(candidate.directory, { withFileTypes: true }).catch(() => [])
  const files = await Promise.all(
    entries
      .filter((entry) => entry.isFile() && /\.exe$/i.test(entry.name))
      .map(async (entry) => ({
        name: entry.name,
        size:
          (await stat(path.join(candidate.directory, entry.name)).catch(() => undefined))?.size ?? 0
      }))
  )
  const primary = pickPrimaryExecutable(files)
  return primary
    ? { ...candidate, executables: [path.join(candidate.directory, primary)] }
    : candidate
}

export async function saveGameScanCache(candidates: GameCandidate[]): Promise<void> {
  await mkdir(path.dirname(gameAccelCachePath()), { recursive: true })
  await atomicWriteFile(
    gameAccelCachePath(),
    `${JSON.stringify({ version: 1, scannedAt: Date.now(), candidates }, null, 2)}\n`,
    { encoding: 'utf8' }
  )
}

export async function scanGameCandidates(): Promise<GameCandidate[]> {
  const [steam, epic, known, registry, mac] = await Promise.all([
    scanSteam(),
    scanEpic(),
    scanKnownFolders(),
    scanWindowsUninstall(),
    scanMacApps()
  ])
  const candidates = await Promise.all(
    dedupe([...steam, ...epic, ...known, ...registry, ...mac]).map(attachPrimaryExecutable)
  )
  logger.info(`Game scan finished, candidates=${candidates.length}`)
  return candidates
}
