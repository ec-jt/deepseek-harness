/** Build and launch the unpackaged Electron shell against the current workspace. */

import { spawn, execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { DESKTOP_HOST_PROTOCOL_VERSION } from '../src/host-protocol.ts'
import type { DesktopRelease } from '../src/release.ts'
import { developmentRuntimeDirectory, resolveDesktopBuildTarget } from './desktop-build-paths.mjs'
import { prepareDevelopmentProject } from './development-project.ts'
import { prepareDevelopmentApp } from './development-app.ts'
import { prepareDevelopmentState, reserveLiveCheckout } from './development-state.ts'
import { nativeBuildEnvironment } from './native-package-builds.mjs'
import { cachedElectron, liveHelper, runLiveDesktop } from './live-development.ts'
import { preparePrimaryRuntime } from './prepare-primary-runtime.ts'

const APP_ROOT = resolve(import.meta.dirname, '..')
const REPOSITORY_ROOT = resolve(APP_ROOT, '..', '..')
const BUILD_ROOT = join(APP_ROOT, '.desktop-build')
const DEVELOPMENT_ROOT = join(BUILD_ROOT, 'development')

interface PackageManifest {
  readonly version?: string
}

function packageVersion(path: string, subject: string): string {
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as PackageManifest
  if (typeof manifest.version !== 'string') throw new Error(`desktop development: ${subject} has no version`)
  return manifest.version
}

function debugPort(name: string, fallback: number): number {
  const value = process.env[name]
  if (value === undefined || value === '') return fallback
  const port = Number(value)
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`desktop development: ${name} must be an integer from 1 through 65535`)
  }
  return port
}

async function run(command: string, args: readonly string[], cwd: string, environment = process.env): Promise<void> {
  await new Promise<void>((resolvePromise, reject) => {
    const child = spawn(command, args, { cwd, env: environment, stdio: 'inherit' })
    child.once('error', reject)
    child.once('exit', (code, signal) => {
      if (code === 0) resolvePromise()
      else reject(new Error(`desktop development: ${args.join(' ')} exited with ${String(code ?? signal)}`))
    })
  })
}

async function runPackageScript(script: string, cwd: string): Promise<void> {
  const packageManager = process.env.npm_execpath
  if (packageManager === undefined || packageManager === '') {
    throw new Error('desktop development: invoke this launcher through pnpm run dev:desktop or start:desktop')
  }
  await run(process.execPath, [packageManager, 'run', script], cwd)
}

async function launchElectron(electron: string, live: boolean): Promise<void> {
  const mainPort = debugPort('DSH_DESKTOP_MAIN_INSPECT_PORT', 9229)
  const rendererPort = debugPort('DSH_DESKTOP_RENDERER_DEBUG_PORT', 9222)
  const hostPort = debugPort('DSH_DESKTOP_HOST_INSPECT_PORT', 9230)
  const liveData = resolve(process.env.DSH_DESKTOP_USER_DATA_DIR || join(APP_ROOT, '.desktop-dev', 'live-user-data'))
  const { home, userData } = live ? { home: join(liveData, 'qwen-local'), userData: liveData } : prepareDevelopmentState(APP_ROOT)
  const environment: NodeJS.ProcessEnv = {
    ...process.env,
    DSH_HOME: home,
    DSH_DESKTOP_PRIMARY_RUNTIME_DIR: process.env.DSH_DESKTOP_PRIMARY_RUNTIME_DIR ?? developmentRuntimeDirectory(),
    DSH_DESKTOP_HOST_INSPECT_PORT: String(hostPort),
    DSH_DESKTOP_OPEN_DEVTOOLS: process.env.DSH_DESKTOP_OPEN_DEVTOOLS ?? (live ? '0' : '1'),
    ELECTRON_ENABLE_LOGGING: process.env.ELECTRON_ENABLE_LOGGING ?? '1',
  }
  console.log(`desktop development: DSH_HOME=${home}`)
  console.log(`desktop development: userData=${userData}`)
  if (live) {
    const helper = liveHelper(join(REPOSITORY_ROOT, 'packages/computer-use/cua-macos/native/.build/prepared', process.arch))
    const executable = prepareDevelopmentApp({ electron, appRoot: APP_ROOT, directory: join(BUILD_ROOT, 'live'),
      home, userData, mainPort, rendererPort, hostPort, live, openDevtools: environment.DSH_DESKTOP_OPEN_DEVTOOLS! })
    console.log('Harness Dev: watching the UI in this checkout. Quit the development app to stop watching.')
    await runLiveDesktop(REPOSITORY_ROOT, executable, userData, {
      ...environment, DSH_DESKTOP_HOST_INSPECT_PORT: '', DSH_DESKTOP_DEV_APP: '0',
      DSH_DESKTOP_LIVE_HELPER: helper, DSH_DESKTOP_DSH_DIR: join(BUILD_ROOT, 'live-project'),
    })
    return
  }
  console.log(`desktop development: inspectors main=${String(mainPort)}, renderer=${String(rendererPort)}, host=${String(hostPort)}`)
  if (process.platform === 'darwin') {
    const executable = prepareDevelopmentApp({ electron, appRoot: APP_ROOT, directory: DEVELOPMENT_ROOT, home, userData,
      mainPort, rendererPort, hostPort, openDevtools: environment.DSH_DESKTOP_OPEN_DEVTOOLS! })
    await run(executable, [], APP_ROOT, environment)
    return
  }
  await run(electron, [
    `--inspect=127.0.0.1:${String(mainPort)}`,
    `--remote-debugging-port=${String(rendererPort)}`,
    `--user-data-dir=${userData}`,
    APP_ROOT,
  ], APP_ROOT, environment)
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: {
    'skip-build': { type: 'boolean', default: false }, live: { type: 'boolean', default: false },
  } })
  const live = values.live
  if (live && (process.platform !== 'darwin' || process.arch !== 'arm64')) throw new Error('Live Qwen requires an Apple Silicon Mac')
  const release = live ? reserveLiveCheckout(APP_ROOT) : undefined
  try {
    await develop(live, values['skip-build'])
  } finally {
    release?.()
  }
}

async function develop(live: boolean, skipBuild: boolean): Promise<void> {
  if (!skipBuild) {
    await runPackageScript('build:artifacts', REPOSITORY_ROOT)
    await runPackageScript('build', APP_ROOT)
    // Without a C++ toolchain, development uses the consumers' unavailable-addon fallbacks.
    if (process.platform === 'darwin' || process.platform === 'win32') await runPackageScript('build:native', APP_ROOT).catch((error: unknown) => {
      console.warn(`desktop development: shared-texture addons not built: ${error instanceof Error ? error.message : String(error)}`)
    })
    // On Windows the capture helper is Desktop's own child, loaded from its package directory; it builds in packaging's
    // environment, the MSVC developer environment for this architecture. Without the helper, previews report it missing.
    if (process.platform === 'win32') {
      try {
        await run(process.execPath, [join(REPOSITORY_ROOT, 'packages/computer-use/app-cast/native/build.mjs'), '--arch', process.arch],
          REPOSITORY_ROOT, nativeBuildEnvironment(process.arch))
      } catch (error) {
        console.warn(`desktop development: application capture helper not built: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }
  for (const path of [
    join(APP_ROOT, 'lib', 'main.js'),
    join(REPOSITORY_ROOT, 'apps', 'desktop-host', 'lib', 'index.js'),
  ]) {
    if (!existsSync(path)) throw new Error(`desktop development: missing built artifact ${path}`)
  }
  const prepared = live ? cachedElectron(APP_ROOT) : undefined
  const electron: unknown = prepared ?? createRequire(import.meta.url)('electron')
  if (typeof electron !== 'string') throw new Error('desktop development: electron executable is unavailable')
  const version = packageVersion(join(APP_ROOT, 'package.json'), 'desktop package')
  const pnpmVersion = packageVersion(join(APP_ROOT, 'node_modules', 'pnpm', 'package.json'), 'pnpm package')
  const release: DesktopRelease = {
    schemaVersion: 1,
    version,
    hostProtocolVersion: DESKTOP_HOST_PROTOCOL_VERSION,
    nodeVersion: execFileSync(electron, ['-p', 'process.versions.node'],
      { encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }).trim(),
    pnpmVersion,
  }
  prepareDevelopmentProject({
    projectDir: live ? join(BUILD_ROOT, 'live-project') : join(DEVELOPMENT_ROOT, 'project'),
    cliDir: join(REPOSITORY_ROOT, 'apps', 'cli'),
    hostDir: join(REPOSITORY_ROOT, 'apps', 'desktop-host'),
    dependencyDir: join(REPOSITORY_ROOT, 'node_modules', '.pnpm', 'node_modules'),
    release,
    target: resolveDesktopBuildTarget(),
  })
  if (!live || !skipBuild || !existsSync(join(developmentRuntimeDirectory(), 'runtime.json'))) {
    await preparePrimaryRuntime()
  }
  await launchElectron(electron, live)
}

await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
