/**
 * The official CLI owns browser authorization and credential storage. Status
 * and model refreshes use only the account type verified after the CLI exits.
 * @module @deepseek-ai/dsh-api-settings-controller/src/claude-subscription
 */

import { spawn } from 'node:child_process'
import { Context } from '@deepseek-ai/cordis'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { claudeCodeCommand, claudeCodeStatus } from '@deepseek-ai/dsh-native-command'
import type { ClaudeSubscriptionState } from './types.ts'

/** How long a sign-in waits for the user to approve in the official browser. */
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000
const LOGOUT_TIMEOUT_MS = 15_000

function unavailable(): RemoteError<'claude-subscription/unavailable'> {
  return new RemoteError('claude-subscription/unavailable', 'Claude Code could not complete the account change.', {})
}

function cancelled(): RemoteError<'claude-subscription/cancelled'> {
  return new RemoteError('claude-subscription/cancelled', 'Sign-in cancelled.', {})
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Host owner of the `claudeSubscription` Remote namespace. */
    claudeSubscriptionController: ClaudeSubscriptionController
  }
}

type Action = 'login' | 'logout'

/** Never forward login URLs, one-time codes or the CLI's raw error output. */
function runAuth(action: Action, signal: AbortSignal): Promise<void> {
  const command = claudeCodeCommand()
  return new Promise((resolve, reject) => {
    const args = action === 'login' ? ['auth', 'login', '--claudeai'] : ['auth', 'logout']
    const child = spawn(command.file, args, {
      cwd: command.cwd, env: command.env, shell: false, stdio: 'ignore', windowsHide: true,
    })
    let expired = false
    let force: ReturnType<typeof setTimeout> | undefined
    const stop = (): void => {
      if (force !== undefined) return
      force = setTimeout(() => child.kill('SIGKILL'), 2000)
      child.kill()
    }
    const timeout = setTimeout(() => {
      expired = true
      stop()
    }, action === 'login' ? LOGIN_TIMEOUT_MS : LOGOUT_TIMEOUT_MS)
    signal.addEventListener('abort', stop, { once: true })
    // A failed spawn also emits close. Wait for it before allowing another account operation.
    let failed = false
    child.once('error', () => { failed = true })
    child.once('close', (code) => {
      clearTimeout(timeout)
      clearTimeout(force)
      signal.removeEventListener('abort', stop)
      if (signal.aborted) reject(cancelled())
      else if (expired) reject(new RemoteError('claude-subscription/timeout', 'Claude Code timed out. Please retry.', {}))
      else if (failed || code !== 0) reject(unavailable())
      else resolve()
    })
  })
}

/** Subscription actions for the local Claude Code profile in Settings → Models. */
export class ClaudeSubscriptionController extends TypertRemoteService {
  private active: { action: Action; controller: AbortController; done: Promise<ClaudeSubscriptionState> } | undefined

  constructor(ctx: Context) {
    super(ctx, 'claudeSubscriptionController', { namespace: 'claudeSubscription' })
    ctx.effect(() => async () => {
      const current = this.active
      current?.controller.abort()
      await current?.done.catch(() => undefined)
    }, 'claudeSubscription: stop the CLI on disposal')
  }

  /**
   * Check the local Claude Code profile without starting a sign-in flow.
   *
   * @returns Redacted account status and whether browser authorization is pending.
   */
  @Remote
  async status(): Promise<ClaudeSubscriptionState> {
    return { state: await claudeCodeStatus(), inFlight: this.active?.action === 'login' }
  }

  private async change(action: Action): Promise<ClaudeSubscriptionState> {
    if (this.active) throw new RemoteError('claude-subscription/already-in-flight', 'An account change is already in progress.', {})
    const controller = new AbortController()
    const done = this.perform(action, controller.signal)
    this.active = { action, controller, done }
    try {
      return await done
    } finally {
      this.active = undefined
    }
  }

  private async perform(action: Action, signal: AbortSignal): Promise<ClaudeSubscriptionState> {
    try {
      await runAuth(action, signal)
      const state = await claudeCodeStatus(signal)
      if (signal.aborted) throw cancelled()
      this.ctx.emit('llm/models-updated', 'claude-code')
      if (state !== (action === 'login' ? 'connected' : 'signed-out')) throw unavailable()
      return { state, inFlight: false }
    } catch (error) {
      if (error instanceof RemoteError) throw error
      throw unavailable()
    }
  }

  /**
   * Start browser sign-in through Claude Code and wait for approval.
   *
   * @returns Verified status after the user approves the official browser flow.
   */
  @Remote
  async signIn(): Promise<ClaudeSubscriptionState> {
    return this.change('login')
  }

  /**
   * Stop a pending sign-in and wait for the Claude Code process to exit.
   *
   * @returns Current status after the login process has stopped.
   */
  @Remote
  async cancel(): Promise<ClaudeSubscriptionState> {
    const current = this.active
    if (current?.action === 'login') {
      current.controller.abort()
      await current.done.catch(() => undefined)
      this.ctx.emit('llm/models-updated', 'claude-code')
    }
    return this.status()
  }

  /**
   * Sign out of the Claude Code profile used by Harness.
   *
   * @returns Verified status after the user explicitly disconnects this profile.
   */
  @Remote
  async signOut(): Promise<ClaudeSubscriptionState> {
    return this.change('logout')
  }
}

export default ClaudeSubscriptionController
