/** Private desktop integration with the official Claude Code executable. */
import { execFile } from 'node:child_process'
import { accessSync, constants, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'

type Status = 'connected' | 'signed-out' | 'unavailable'

/**
 * Use one dedicated CLI profile for sign-in, status, logout and model calls.
 * Only the local Electron host resolves the bundled binary, before loading any project.
 * No workspace, API provider, proxy, Electron or Node settings are inherited.
 * @returns The exact shell-free executable, working directory and environment.
 */
export function claudeCodeCommand(): { file: string; cwd: string; env: NodeJS.ProcessEnv } {
  const file = process.env.DSH_DESKTOP_CLAUDE_CODE
  if (!file || !isAbsolute(file) || !process.argv.includes('--local-qwen') || !process.versions.electron) {
    throw /* plain-error: This private launcher is only present in local Desktop. */ new Error('Claude Code is unavailable in this host.')
  }
  accessSync(file, constants.X_OK)
  const root = join(homedir(), 'Library', 'Application Support', 'EC-JT Dev Agents')
  const config = join(root, 'claude-code')
  const cwd = join(root, 'claude-runner')
  for (const dir of [config, cwd]) mkdirSync(dir, { recursive: true, mode: 0o700 })
  return { file, cwd, env: claudeEnvironment(config) }
}

/**
 * Construct a fresh environment. The official CLI owns the profile and macOS Keychain entries.
 * @param config - Dedicated Claude Code configuration directory.
 * @returns Only the host settings required by the native client.
 */
export function claudeEnvironment(config: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    HOME: homedir(), PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
    CLAUDE_CONFIG_DIR: config,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL: '1',
    DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', DISABLE_AUTOUPDATER: '1',
    DO_NOT_TRACK: '1', OTEL_SDK_DISABLED: 'true', ENABLE_TOOL_SEARCH: 'false',
  }
  for (const key of ['USER', 'LOGNAME', 'TMPDIR', 'LANG', 'LC_ALL', '__CF_USER_TEXT_ENCODING']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  return env
}

/**
 * Read only first-party login metadata. CLI errors, API keys and other providers never authorize a turn.
 * @param command - Trusted binary and dedicated account profile.
 * @param signal - Cancels the probe when its caller leaves.
 * @returns A secret-free indication of subscription readiness.
 */
export function probeClaudeCode(command: ReturnType<typeof claudeCodeCommand>, signal?: AbortSignal): Promise<Status> {
  return new Promise((resolve) => {
    execFile(command.file, ['--setting-sources', '', 'auth', 'status', '--json'], {
      cwd: command.cwd, env: command.env, signal, timeout: 10_000, maxBuffer: 32_768, windowsHide: true,
    }, (error, output) => {
      if (error && error.code !== 1) { resolve('unavailable'); return }
      let info: unknown
      try {
        info = JSON.parse(output)
      } catch (_invalidStatus) {
        resolve('unavailable')
        return
      }
      if (!info || typeof info !== 'object' || !('loggedIn' in info)) { resolve('unavailable'); return }
      if (info.loggedIn === false) { resolve('signed-out'); return }
      if (error || info.loggedIn !== true) { resolve('unavailable'); return }
      resolve('authMethod' in info && info.authMethod === 'claude.ai' &&
        'apiProvider' in info && info.apiProvider === 'firstParty' ? 'connected' : 'signed-out')
    })
  })
}

/**
 * Check the active CLI account without exposing any credential or identifying account data.
 * @param signal - Optional lifetime of this status request.
 * @returns Whether the subscription route can be used.
 */
export async function claudeCodeStatus(signal?: AbortSignal): Promise<Status> {
  try {
    return await probeClaudeCode(claudeCodeCommand(), signal)
  } catch (_unavailable) {
    return 'unavailable'
  }
}
