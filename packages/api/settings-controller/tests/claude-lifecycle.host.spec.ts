/** A command must exit before the controller can publish status or accept another attempt. */
import { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it, vi } from 'vitest'
import { claudeCodeStatus } from '@deepseek-ai/dsh-native-command'
import { ChildProcess, spawn } from 'node:child_process'
import { ClaudeSubscriptionController } from '../src/claude-subscription.ts'

vi.mock('@deepseek-ai/dsh-native-command', () => ({
  claudeCodeStatus: vi.fn(),
  claudeCodeCommand: () => ({ file: '/fixture/claude', cwd: '/fixture', env: {} }),
}))
vi.mock('node:child_process', async original => ({
  ...(await original<typeof import('node:child_process')>()),
  spawn: vi.fn(),
}))

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

function setup() {
  const ctx = new Context()
  const controller = new ClaudeSubscriptionController(ctx)
  const child = Object.assign(new ChildProcess(), {
    kill: vi.fn(() => { child.emit('close', null, 'SIGTERM'); return true }),
  })
  vi.mocked(spawn).mockReturnValue(child)
  vi.mocked(claudeCodeStatus).mockResolvedValue('signed-out')
  return { ctx, controller, child }
}

it('handles a failed browser launch promptly without leaking the CLI message', async () => {
  vi.useFakeTimers()
  const { ctx, controller, child } = setup()
  try {
    let failed = false
    const attempt = controller.signIn().catch((error: unknown) => {
      expect(error).toMatchObject({ code: 'claude-subscription/unavailable' })
      expect(String(error)).not.toContain('private-login-detail')
      failed = true
    })
    await vi.advanceTimersByTimeAsync(1)
    child.emit('error', new Error('private-login-detail'))
    child.emit('close', 1, null)
    await vi.advanceTimersByTimeAsync(100)
    expect(failed).toBe(true)
    expect((await controller.status()).inFlight).toBe(false)
    await attempt
  } finally {
    await ctx.fiber.dispose()
  }
})

it('publishes the new model list only after the account change is verified', async () => {
  const { ctx, controller, child } = setup()
  try {
    const refresh = vi.fn()
    ctx.on('llm/models-updated', refresh)
    const login = controller.signIn()
    expect((await controller.status()).inFlight).toBe(true)
    expect(refresh).not.toHaveBeenCalled()
    await expect(controller.signIn()).rejects.toMatchObject({ code: 'claude-subscription/already-in-flight' })
    vi.mocked(claudeCodeStatus).mockResolvedValue('connected')
    child.emit('close', 0, null)
    expect(await login).toEqual({ state: 'connected', inFlight: false })
    expect(refresh).toHaveBeenCalledWith('claude-code')
    const logout = controller.signOut()
    vi.mocked(claudeCodeStatus).mockResolvedValue('signed-out')
    child.emit('close', 0, null)
    expect(await logout).toEqual({ state: 'signed-out', inFlight: false })
    expect(refresh).toHaveBeenCalledTimes(2)
  } finally {
    await ctx.fiber.dispose()
  }
})

it('cancels an approval without leaving an unhandled child error or a busy controller', async () => {
  const { ctx, controller, child } = setup()
  try {
    const login = controller.signIn()
    const cancelled = controller.cancel()
    await expect(login).rejects.toMatchObject({ code: 'claude-subscription/cancelled' })
    expect(await cancelled).toEqual({ state: 'signed-out', inFlight: false })
    expect(child.kill).toHaveBeenCalledOnce()
    expect(child.listenerCount('close')).toBe(0)
  } finally {
    await ctx.fiber.dispose()
  }
})

it('stops the login child when the approval window expires', async () => {
  vi.useFakeTimers()
  const { ctx, controller, child } = setup()
  try {
    const result = expect(controller.signIn()).rejects.toMatchObject({ code: 'claude-subscription/timeout' })
    await vi.advanceTimersByTimeAsync(310_000)
    await result
    expect(child.kill).toHaveBeenCalled()
    expect((await controller.status()).inFlight).toBe(false)
  } finally {
    await ctx.fiber.dispose()
  }
})
