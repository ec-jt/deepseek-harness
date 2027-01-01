/** Run the web build watchers and the local Mac desktop app as a single development session. */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { readLiveShell } from '../src/live-shell.ts'
import { preparedElectronExecutable, resolveDesktopTargetBuildPaths } from './desktop-build-paths.mjs'

/**
 * Reuse a downloaded Electron only when the workspace pins the same version.
 * @param appRoot - Desktop source directory.
 * @returns A prepared executable, or undefined to resolve the normal development dependency.
 */
export function cachedElectron(appRoot: string): string | undefined {
  const { electron } = resolveDesktopTargetBuildPaths()
  const path = preparedElectronExecutable(electron, 'darwin')
  if (!existsSync(path) || !existsSync(join(electron, 'version'))) return undefined
  const manifest: unknown = JSON.parse(readFileSync(join(appRoot, 'node_modules/electron/package.json'), 'utf8'))
  if (manifest && typeof manifest === 'object' && 'version' in manifest
    && manifest.version === readFileSync(join(electron, 'version'), 'utf8').trim()) return path
  return undefined
}

/**
 * Select the signed development helper from the native build output.
 * @param root - Native helper selection directory for this architecture.
 * @returns Absolute helper path in the chosen generation.
 */
export function liveHelper(root: string): string {
  const record: unknown = JSON.parse(readFileSync(join(root, 'selection.json'), 'utf8'))
  if (!record || typeof record !== 'object' || !('variant' in record) || record.variant !== 'dev'
    || !('generation' in record) || typeof record.generation !== 'string' || !/^[0-9a-f]{64}$/u.test(record.generation)) {
    throw new Error('No Mac development helper selected. Run pnpm run build:native-cua.')
  }
  const path = join(root, record.generation, 'DSH Computer Use Dev.app/Contents/MacOS/dsh-cua-native')
  if (!existsSync(path)) throw new Error('Mac development helper missing. Run pnpm run build:native-cua.')
  return path
}

function waitForChild(child: ChildProcess): Promise<number | null> {
  return new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', resolve)
  })
}

function signalGroup(pid: number | undefined, signal: NodeJS.Signals): void {
  if (!pid) return
  try {
    process.kill(-pid, signal)
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) throw error
  }
}

// dev-web starts Vite only after all plugin bundles have finished their initial writes.
// Waiting for the new shell also prevents booting from a stale --skip-build index.
function shellStamp(path: string): bigint | undefined {
  return statSync(path, { bigint: true, throwIfNoEntry: false })?.ctimeNs
}

async function firstBuild(path: string, previous: bigint | undefined, signal: AbortSignal): Promise<void> {
  const deadline = Date.now() + 180_000
  while (!signal.aborted) {
    const stamp = shellStamp(path)
    if (stamp !== undefined && stamp !== previous && readLiveShell(path) !== undefined) return
    if (Date.now() > deadline) throw new Error('The UI did not finish rebuilding. Check the compiler and Vite output.')
    await delay(250, undefined, { signal })
  }
}

/**
 * Keep the web compiler, plugin bundler and Vite watcher scoped to the Electron lifetime.
 * @param repo - Checkout root, also the working directory for the watchers.
 * @param executable - macOS development app executable.
 * @param userData - Browser data directory separate from the packaged application.
 * @param environment - Isolated Electron launch environment.
 * @returns Resolves after the app and watch processes exit.
 */
export async function runLiveDesktop(repo: string, executable: string, userData: string, environment: NodeJS.ProcessEnv): Promise<void> {
  const index = join(repo, 'apps/web/dist/index.html')
  const previous = shellStamp(index)
  const controller = new AbortController()
  const stop = (): void => controller.abort()
  const stopped = new Promise<void>(resolve => controller.signal.addEventListener('abort', () => resolve(), { once: true }))
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  const watcher = spawn(process.execPath, ['--import', 'tsx/esm', 'scripts/dev-web.ts', '--skip-build', '--no-serve'], {
    cwd: repo, detached: true, stdio: 'inherit', env: { ...process.env, DSH_BUILD_CLIENT_PROFILE: 'local' },
  })
  const watched = waitForChild(watcher)
  const failed = watched.then((code) => {
    if (!controller.signal.aborted) throw new Error(`UI watcher exited (${String(code)}). Check the development log.`)
  })
  let app: ChildProcess | undefined
  let exited: Promise<number | null> | undefined
  try {
    console.log('Harness Dev: preparing UI plugins and the web shell…')
    await Promise.race([firstBuild(index, previous, controller.signal), failed, stopped])
    if (controller.signal.aborted) return
    console.log('Harness Dev: UI ready. Opening Electron.')
    const desktop = join(repo, 'apps/desktop')
    // Keep the live renderer drawing during rebuilds behind the source editor.
    app = spawn(executable, ['--disable-backgrounding-occluded-windows', `--user-data-dir=${userData}`, desktop],
      { cwd: desktop, env: environment, stdio: 'inherit' })
    exited = waitForChild(app)
    const code = await Promise.race([exited, failed, stopped])
    if (!controller.signal.aborted && code !== 0) throw new Error(`Harness Dev exited (${String(code)}).`)
  } finally {
    stop()
    if (app && app.exitCode === null && app.signalCode === null) app.kill('SIGTERM')
    signalGroup(watcher.pid, 'SIGINT')
    const children = Promise.allSettled([watched, exited])
    await Promise.race([children, delay(8000, undefined, { ref: false })])
    signalGroup(watcher.pid, 'SIGKILL')
    if (app && app.exitCode === null && app.signalCode === null) app.kill('SIGKILL')
    await children
    process.off('SIGTERM', stop)
    process.off('SIGINT', stop)
  }
}
