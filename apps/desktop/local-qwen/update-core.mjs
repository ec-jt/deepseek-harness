/** Validate and test a private macOS bundle before handing it off for an atomic replacement. */
import { execFileSync, spawnSync } from 'node:child_process'
import { accessSync, constants, lstatSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const systemPath = '/usr/bin:/bin:/usr/sbin:/sbin'

/**
 * Check the signed local fork, including native resources that Electron spawns.
 * @param {string} bundle - Physical .app directory.
 * @param {boolean} candidate - Older installed releases can predate the Claude integration.
 * @returns {string} macOS code directory hash.
 */
export function verifyBundle(bundle, candidate) {
  if (!lstatSync(bundle).isDirectory() || realpathSync(bundle) !== bundle) throw new Error('Expected a physical application directory')
  const resources = join(bundle, 'Contents/Resources')
  const local = join(resources, 'local-qwen')
  const helper = join(local, 'DSH Computer Use Dev.app')
  for (const path of [bundle, helper]) execFileSync('/usr/bin/codesign', ['--verify', '--strict', path])
  const info = spawnSync('/usr/bin/codesign', ['-dv', '--verbose=4', bundle], { encoding: 'utf8' })
  const hash = info.stderr?.match(/^CDHash=([a-f0-9]{40})$/m)?.[1]
  if (info.status !== 0 || !hash || !/^Identifier=com\.deepseek\.harness$/m.test(info.stderr)) {
    throw new Error('Unexpected app identity')
  }
  accessSync(join(local, 'desktop.patch.yml'))
  accessSync(join(helper, 'Contents/MacOS/dsh-cua-native'), constants.X_OK)
  accessSync(join(bundle, 'Contents/MacOS/DeepSeek Harness'), constants.X_OK)
  if (candidate) {
    const cli = join(resources, 'app.asar.unpacked/dsh/node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude')
    accessSync(cli, constants.X_OK)
    execFileSync('/usr/bin/codesign', ['--verify', '--strict', '-R',
      '=anchor apple generic and identifier "com.anthropic.claude-code" and certificate leaf[subject.OU] = "Q6L2SF6YDW"', cli])
  }
  return hash
}

/**
 * Require the packaged primary window to render an editable composer and the default Qwen model.
 * @param {string} bundle - Already verified app to run with a disposable home and no credentials.
 */
export function smoke(bundle) {
  // On macOS Electron canonicalizes /private/var to /var for home but keeps the
  // literal user-data switch. A private cache directory gives both the same spelling.
  const home = mkdtempSync(join(homedir(), 'Library/Caches/harness-probe-'))
  try {
    const result = spawnSync(join(bundle, 'Contents/MacOS/DeepSeek Harness'), [
      '--user-data-dir=' + join(home, 'Probe'), '--lang=en-US', '--no-first-run',
      '--disable-background-networking', '--disable-component-update',
    ], {
      cwd: home, encoding: 'utf8', timeout: 90_000, killSignal: 'SIGKILL',
      env: {
        PATH: systemPath, HOME: home, CFFIXED_USER_HOME: home, ZDOTDIR: home, LANG: 'en_US.UTF-8',
        DSH_LOCAL_UPDATE_SMOKE: '1', DO_NOT_TRACK: '1', OTEL_SDK_DISABLED: 'true',
      },
    })
    if (result.error || result.status !== 0 || !result.stdout?.split(/\r?\n/).includes('DSH_LOCAL_UPDATE_READY')) {
      throw new Error('Packaged app failed its isolated startup test (' + (result.error?.code ?? result.signal ?? result.status) + ')')
    }
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

/**
 * Test first. After swapping, the staged location is the exact previous app.
 * @param {object} update - Native operations and the original signed app identity.
 * @param {string} update.original - Installed hash from before the build.
 * @param {string} update.target - Installed application path.
 * @param {string} update.staged - Candidate on the same filesystem.
 * @param {object} ops - Verification, startup, graceful quit, exchange and relaunch operations.
 * @returns {string} Installed code directory hash.
 */
export function install({ original, target, staged }, ops) {
  const next = ops.verify(staged, true)
  ops.test(staged)
  const check = () => {
    if (ops.verify(target, false) !== original || ops.verify(staged, true) !== next) {
      throw new Error('App changed during update. Build again.')
    }
  }
  check()
  const running = ops.quit()
  try {
    check()
    ops.exchange()
    try {
      if (ops.verify(target, true) !== next) throw new Error('Unexpected installed app')
      ops.test(target)
    } catch (failure) {
      ops.exchange()
      if (ops.verify(target, false) !== original) throw new Error('Rollback verification failed')
      throw new Error('Restored the previous app after a failed launch test.', { cause: failure })
    }
  } finally {
    if (running) ops.reopen()
  }
  return next
}
