/** On-demand personal Mac update. No publishing, privileged installer or renderer IPC. */
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readlinkSync, renameSync,
  realpathSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { install, smoke, verifyBundle } from './update-core.mjs'

const { values } = parseArgs({ options: {
  install: { type: 'boolean' }, status: { type: 'boolean' }, background: { type: 'boolean' },
} })
const repo = resolve(import.meta.dirname, '../../..')
const name = 'DeepSeek Harness.app'
const target = join('/Applications', name)
const bundle = join(repo, 'apps/desktop/.desktop-build/targets/mac-arm64/unsigned-artifacts/mac-arm64', name)
const state = join(homedir(), 'Library/Application Support/EC-JT Dev Agents/updates')
const lock = join(state, 'owner')
const receipt = join(state, 'latest.json')
const env = {
  HOME: homedir(), PATH: [dirname(process.execPath), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':'),
  LANG: 'en_US.UTF-8', DSH_BUILD_CLIENT_PROFILE: 'local', DSH_TELEMETRY_DISABLED: '1', DSH_TELEMETRY_MODE: 'DISABLED',
  OTEL_SDK_DISABLED: 'true', DO_NOT_TRACK: '1', PYTHONDONTWRITEBYTECODE: '1',
}
for (const key of ['USER', 'TMPDIR', 'LOGNAME', '__CF_USER_TEXT_ENCODING']) {
  if (process.env[key]) env[key] = process.env[key]
}
function capture(command, args) {
  return execFileSync(command, args, { cwd: repo, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
}
function run(command, args) {
  execFileSync(command, args, { cwd: repo, env, stdio: 'inherit' })
}
function fingerprint() {
  const sum = createHash('sha256').update(capture('git', ['rev-parse', 'HEAD']))
  sum.update(capture('git', ['diff', '--binary', '--no-ext-diff', 'HEAD', '--']))
  for (const path of capture('git', ['ls-files', '-z', '--others', '--exclude-standard']).split('\0')) {
    if (path) sum.update(path + '\0').update(readFileSync(join(repo, path)))
  }
  return sum.digest('hex')
}
function acquire() {
  try {
    symlinkSync(String(process.pid), lock)
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    throw new Error('Update lock held by PID ' + readlinkSync(lock) + '. Check update:local --status.')
  }
}
function update(log) {
  const job = mkdtempSync(join(state, 'run-'))
  const staged = join(job, name)
  const helper = join(job, 'exchange')
  const report = { job, log, pid: process.pid, install: !!values.install, started: new Date().toISOString() }
  function progress(phase) {
    console.log('Harness update — ' + phase)
    const path = join(job, 'status.tmp')
    writeFileSync(path, JSON.stringify({ ...report, phase, time: new Date().toISOString() }, null, 2) + '\n', { mode: 0o600 })
    renameSync(path, receipt)
  }
  try {
    progress('Checking checkout')
    process.send?.({ started: true })
    process.disconnect?.()
    const original = values.install ? verifyBundle(target, false) : undefined
    report.source = fingerprint()
    progress('Running tests')
    run(process.execPath, ['--test', 'apps/desktop/local-qwen/native-chain.test.mjs', 'apps/desktop/local-qwen/update-core.test.mjs'])
    run('pnpm', ['exec', 'vitest', 'run', 'apps/desktop/tests/local-qwen.spec.ts', 'apps/desktop/tests/live-development.spec.ts',
      'apps/desktop/tests/host-process.spec.ts', 'apps/desktop-host/tests/claude-code.spec.ts',
      'packages/client/ui-model-selection/tests/model-select.client.spec.tsx',
      'packages/api/settings-controller/tests/claude-subscription.host.spec.ts',
      'packages/client/ui-settings-models/tests/claude-waiting.client.spec.tsx', '--maxWorkers=2'])
    progress('Building Apple Silicon application')
    run(process.execPath, ['apps/desktop/local-qwen/build.mjs', '--app-only'])
    if (fingerprint() !== report.source) throw new Error('Checkout changed during build. Test and build again.')
    progress('Verifying packaged application')
    report.candidate = verifyBundle(bundle, true)
    if (!values.install) {
      smoke(bundle)
      progress('Tested without installing')
      return
    }
    run('/usr/bin/xcrun', ['swiftc', join(import.meta.dirname, 'exchange.swift'), '-o', helper])
    run('/usr/bin/ditto', ['--norsrc', '--noextattr', '--noacl', bundle, staged])
    if (verifyBundle(staged, true) !== report.candidate) throw new Error('Copy differs from the tested build')
    report.original = original
    report.installed = install({ original, target, staged }, {
      verify: verifyBundle,
      test: path => {
        progress(path === staged ? 'Testing isolated copy' : 'Checking installed copy before reopening')
        smoke(path)
      },
      quit: () => {
        if (fingerprint() !== report.source) throw new Error('Checkout changed during validation')
        progress('Requesting normal quit')
        return capture(helper, ['quit', target, staged]).trim() === 'quit'
      },
      exchange: () => run(helper, ['exchange', target, staged]),
      reopen: () => run('/usr/bin/open', [target]),
    })
    report.backup = staged
    progress('Installed')
  } catch (error) {
    report.error = error.message.split('\n')[0].slice(0, 300)
    progress('Failed')
    throw error
  }
}

if (process.platform !== 'darwin' || process.arch !== 'arm64') throw new Error('Requires an Apple Silicon Mac')
if (values.status) {
  console.log(existsSync(receipt) ? readFileSync(receipt, 'utf8') : 'No updates started.')
} else {
  mkdirSync(state, { recursive: true, mode: 0o700 })
  if (realpathSync(state) !== state) throw new Error('Expected a physical update directory')
  if (values.background) {
    const log = join(state, 'build-' + Date.now() + '.log')
    const file = openSync(log, 'wx', 0o600)
    const child = spawn(process.execPath, [import.meta.filename, ...(values.install ? ['--install'] : [])], {
      cwd: repo, env: { ...env, DSH_UPDATE_LOG: log }, stdio: ['ignore', file, file, 'ipc'], detached: true,
    })
    closeSync(file)
    await new Promise((resolveStart, reject) => {
      child.once('error', reject)
      child.once('exit', () => reject(new Error('Worker could not start. Check ' + log)))
      child.once('message', () => {
        child.unref()
        console.log('Started update worker ' + child.pid + '. Log: ' + log)
        resolveStart()
      })
    })
  } else {
    acquire()
    try { update(process.env.DSH_UPDATE_LOG) } finally { unlinkSync(lock) }
  }
}
