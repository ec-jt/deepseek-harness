/** The official Claude Code subscription sign-in Remote: status, sign-in, cancel, sign-out. */
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { remoteMethods } from '@deepseek-ai/dsh-typert-protocol'
import { ChildProcess, spawn } from 'node:child_process'
import { claudeCodeCommand, claudeCodeStatus } from '@deepseek-ai/dsh-native-command'
import ClaudeSubscriptionController from '../src/claude-subscription.ts'

// The official CLI is never spawned for real: the command seam returns a fixed
// location and the status probe a scripted account state. Both mocks keep every
// other export of their modules untouched.
vi.mock('@deepseek-ai/dsh-native-command', async importOriginal => ({
  ...(await importOriginal<typeof import('@deepseek-ai/dsh-native-command')>()),
  claudeCodeCommand: vi.fn(() => ({
    file: '/mock/bin/claude',
    cwd: '/mock/home',
    env: { CLAUDE_CONFIG_DIR: '/mock/home/.claude' },
  })),
  claudeCodeStatus: vi.fn(async () => 'signed-out' as const),
}))
vi.mock('node:child_process', async importOriginal => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  spawn: vi.fn(),
}))

/** The launch options the controller must hand the unmodified official CLI. */
const LOGIN_OPTIONS = {
  cwd: '/mock/home',
  env: { CLAUDE_CONFIG_DIR: '/mock/home/.claude' },
  shell: false,
  stdio: 'ignore',
  windowsHide: true,
}

/** A CLI child double: events are scripted per test; kill is recorded. */
function mockChild() {
  return Object.assign(new ChildProcess(), { kill: vi.fn(() => true) })
}

/** A context with the subscription controller mounted over the mocked CLI seams. */
async function boot(): Promise<Context> {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await ctx.plugin(ClaudeSubscriptionController)
  return ctx
}

describe('the claudeSubscription Remote namespace', () => {
  beforeEach(() => {
    // Each test scripts its own CLI seam; call history must not leak between them.
    vi.resetAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('publishes the subscription methods', async () => {
    const ctx = await boot()
    const controller = ctx.claudeSubscriptionController
    expect(controller.typertRemote.namespace).toBe('claudeSubscription')
    expect(remoteMethods(controller).map(method => method.method).sort())
      .toEqual(['cancel', 'signIn', 'signOut', 'status'])
  })

  it('reports the official account status redacted, with no in-flight attempt', async () => {
    const ctx = await boot()
    vi.mocked(claudeCodeStatus).mockResolvedValue('connected')
    expect(await ctx.claudeSubscriptionController.status()).toEqual({ state: 'connected', inFlight: false })
    vi.mocked(claudeCodeStatus).mockResolvedValue('signed-out')
    expect(await ctx.claudeSubscriptionController.status()).toEqual({ state: 'signed-out', inFlight: false })
    vi.mocked(claudeCodeStatus).mockResolvedValue('unavailable')
    const view = await ctx.claudeSubscriptionController.status()
    expect(view).toEqual({ state: 'unavailable', inFlight: false })
    expect(JSON.stringify(view)).not.toMatch(/token|access|refresh|grant|payload|url|code/i)
  })

  it('runs the unmodified official CLI login, verifies the account, and refreshes the picker', async () => {
    const ctx = await boot()
    const child = mockChild()
    vi.mocked(spawn).mockReturnValue(child)
    vi.mocked(claudeCodeStatus).mockResolvedValue('connected')
    const emit = vi.spyOn(ctx, 'emit')
    const pending = ctx.claudeSubscriptionController.signIn()
    expect(spawn).toHaveBeenCalledWith('/mock/bin/claude', ['auth', 'login', '--claudeai'], LOGIN_OPTIONS)
    child.emit('close', 0)
    expect(await pending).toEqual({ state: 'connected', inFlight: false })
    expect(claudeCodeStatus).toHaveBeenCalled()
    expect(emit).toHaveBeenCalledWith('llm/models-updated', 'claude-code')
    // The finished attempt released the overlap lock; status reflects the probe again.
    vi.mocked(claudeCodeStatus).mockResolvedValue('signed-out')
    expect(await ctx.claudeSubscriptionController.status()).toEqual({ state: 'signed-out', inFlight: false })
  })

  it('allows exactly one account change at a time', async () => {
    const ctx = await boot()
    const child = mockChild()
    vi.mocked(spawn).mockReturnValue(child)
    vi.mocked(claudeCodeStatus).mockResolvedValue('connected')
    const pending = ctx.claudeSubscriptionController.signIn()
    await expect(ctx.claudeSubscriptionController.signOut())
      .rejects.toMatchObject({ code: 'claude-subscription/already-in-flight' })
    expect(spawn).toHaveBeenCalledTimes(1)
    child.emit('close', 0)
    expect(await pending).toEqual({ state: 'connected', inFlight: false })
  })

  it('cancels an in-flight sign-in and returns to the signed-out status', async () => {
    const ctx = await boot()
    const child = mockChild()
    vi.mocked(spawn).mockReturnValue(child)
    vi.mocked(claudeCodeStatus).mockResolvedValue('signed-out')
    const pending = ctx.claudeSubscriptionController.signIn()
    const cancelled = ctx.claudeSubscriptionController.cancel()
    child.emit('close', 1)
    expect(await cancelled).toEqual({ state: 'signed-out', inFlight: false })
    await expect(pending).rejects.toMatchObject({ code: 'claude-subscription/cancelled' })
    expect(child.kill).toHaveBeenCalled()
  })

  it('times out a sign-in whose browser approval never completes', async () => {
    vi.useFakeTimers()
    const ctx = await boot()
    const child = mockChild()
    vi.mocked(spawn).mockReturnValue(child)
    vi.mocked(claudeCodeStatus).mockResolvedValue('signed-out')
    const pending = ctx.claudeSubscriptionController.signIn()
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000 + 10)
    child.emit('close', null)
    await expect(pending).rejects.toMatchObject({ code: 'claude-subscription/timeout' })
    expect(child.kill).toHaveBeenCalled()
  })

  it('maps a failed official CLI spawn to the unavailable subscription error', async () => {
    const ctx = await boot()
    vi.mocked(spawn).mockImplementation(() => { throw new Error('ENOENT') })
    await expect(ctx.claudeSubscriptionController.signIn())
      .rejects.toMatchObject({ code: 'claude-subscription/unavailable' })
  })

  it('maps a non-zero official CLI exit to the unavailable subscription error', async () => {
    const ctx = await boot()
    const child = mockChild()
    vi.mocked(spawn).mockReturnValue(child)
    vi.mocked(claudeCodeStatus).mockResolvedValue('signed-out')
    const pending = ctx.claudeSubscriptionController.signIn()
    child.emit('close', 1)
    await expect(pending).rejects.toMatchObject({ code: 'claude-subscription/unavailable' })
  })

  it('reports unavailable when the CLI exits cleanly but the account is not connected', async () => {
    const ctx = await boot()
    const child = mockChild()
    vi.mocked(spawn).mockReturnValue(child)
    vi.mocked(claudeCodeStatus).mockResolvedValue('signed-out')
    const pending = ctx.claudeSubscriptionController.signIn()
    child.emit('close', 0)
    await expect(pending).rejects.toMatchObject({ code: 'claude-subscription/unavailable' })
  })

  it('disconnects through the official CLI logout and refreshes the picker', async () => {
    const ctx = await boot()
    const child = mockChild()
    vi.mocked(spawn).mockReturnValue(child)
    vi.mocked(claudeCodeStatus).mockResolvedValue('signed-out')
    const emit = vi.spyOn(ctx, 'emit')
    const pending = ctx.claudeSubscriptionController.signOut()
    expect(spawn).toHaveBeenCalledWith('/mock/bin/claude', ['auth', 'logout'], LOGIN_OPTIONS)
    child.emit('close', 0)
    expect(await pending).toEqual({ state: 'signed-out', inFlight: false })
    expect(emit).toHaveBeenCalledWith('llm/models-updated', 'claude-code')
  })

  it('surfaces the CLI resolution failure as unavailable on sign-in', async () => {
    const ctx = await boot()
    vi.mocked(claudeCodeCommand).mockImplementation(() => { throw new Error('claude not installed') })
    await expect(ctx.claudeSubscriptionController.signIn())
      .rejects.toMatchObject({ code: 'claude-subscription/unavailable' })
    await expect(ctx.claudeSubscriptionController.signOut())
      .rejects.toMatchObject({ code: 'claude-subscription/unavailable' })
    expect(spawn).not.toHaveBeenCalled()
  })
})
