/** The ChatGPT subscription · Codex connection Remote: status, sign-in, cancel, sign-out. */
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { credentialKey } from '@deepseek-ai/dsh-credentials'
import AuthorizationService, { type AuthorizationFlow, type AuthorizationSession } from '@deepseek-ai/dsh-authorization'
import { remoteErrorOf, remoteMethods } from '@deepseek-ai/dsh-typert-protocol'
import ProviderConnectionsController from '../src/provider-connections.ts'
import type { ProviderConnectionView } from '../src/types.ts'
import { MemoryCredentials } from '../../../credentials/credentials/tests/memory.ts'

/** The one credential record this controller owns. */
const KEY = credentialKey('llm-pi-ai', 'openai-codex')

/** The Claude access record this controller must NEVER touch: Anthropic API keys are
 * configured through the Models provider row, not by a subscription connection. */
const ANTHROPIC_KEY = credentialKey('llm-pi-ai', 'anthropic')

/** What a scripted flow observed about how the controller drove it. */
interface FlowTrace {
  /** The login method the flow's `select` prompt received from the controller. */
  method?: string
}

/**
 * A context with the record store, the authorization seam, and the controller.
 * @param settings - an optional settings service so route activation can be observed.
 * @returns the booted context.
 */
async function boot(settings?: object): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(MemoryCredentials)
  await ctx.plugin(AuthorizationService)
  if (settings !== undefined) ctx.provide('settings', settings as never)
  await ctx.plugin(ProviderConnectionsController)
  return ctx
}

/**
 * A flow that mirrors the installed Codex OAuth shape: it asks the human to pick
 * a login method, reports a device code, then commits, hangs, or resolves
 * without committing per `behavior`.
 * @param trace - records the method the controller selected.
 * @param behavior - how the attempt ends.
 * @returns the authorization flow.
 */
function codexFlow(trace: FlowTrace, behavior: 'commit' | 'hang' | 'not-committed'): AuthorizationFlow {
  return {
    key: KEY,
    label: 'ChatGPT (Codex)',
    methods: [{ id: 'oauth', label: 'Sign in with ChatGPT' }],
    async run(session: AuthorizationSession): Promise<void> {
      trace.method = await session.prompt({
        kind: 'select',
        message: 'Select OpenAI Codex login method:',
        options: [
          { id: 'browser', label: 'Browser login (default)' },
          { id: 'device_code', label: 'Device code login (headless)' },
        ],
      })
      session.notify({
        message: 'Enter this code on the verification page to finish signing in.',
        url: 'https://auth.openai.com/codex/device',
        code: 'WXYZ-1234',
      })
      if (behavior === 'hang') return new Promise(() => {})
      if (behavior === 'not-committed') return
      await session.commit({ kind: 'grant', payload: { type: 'oauth', access: 'at', refresh: 'rt' } })
    },
  }
}

/** A settings service double that records route-activation writes. */
function fakeSettings(providers: Record<string, unknown> = {}): { describe: ReturnType<typeof vi.fn>; mutate: ReturnType<typeof vi.fn> } {
  return {
    describe: vi.fn(() => [{ ns: 'llm-pi-ai', value: { providers } }]),
    mutate: vi.fn(() => Promise.resolve()),
  }
}

/**
 * A settings double whose `mutate` applies its path ops to the state `describe`
 * returns, so a label write round-trips like the real settings service.
 * @param providers - initial provider profiles.
 * @returns the settings double.
 */
function persistentSettings(providers: Record<string, Record<string, unknown>> = {}): {
  describe: ReturnType<typeof vi.fn>
  mutate: ReturnType<typeof vi.fn>
} {
  const state = structuredClone(providers)
  return {
    describe: vi.fn(() => [{ ns: 'llm-pi-ai', value: { providers: state } }]),
    mutate: vi.fn((_ns: string, ops: { op: string; path: string[]; value?: unknown }[]) => {
      for (const op of ops) {
        if (op.path[0] !== 'providers') continue
        const account = op.path[1]
        const field = op.path[2]
        if (account === undefined || field === undefined) continue
        const profile = state[account] ??= {}
        if (op.op === 'set') profile[field] = op.value
        else if (op.op === 'unset') Reflect.deleteProperty(profile, field)
      }
      return Promise.resolve()
    }),
  }
}

/** Collect the watch stream's views until the collector is stopped. */
function collect(controller: ProviderConnectionsController): { frames: ProviderConnectionView[]; stop(): void } {
  const frames: ProviderConnectionView[] = []
  const lifetime = new AbortController()
  const running = (async () => {
    for await (const view of controller.watch(lifetime.signal)) frames.push(view)
  })()
  // Stopping aborts the collector's signal, which ends the stream; swallow any rejection.
  void running.catch(() => undefined)
  return { frames, stop: () => { lifetime.abort() } }
}

describe('the providerConnections Remote namespace', () => {
  it('adds a separate account, rejects overwrites and removes only the confirmed login', async () => {
    const settings = fakeSettings({ 'openai-codex': { displayName: 'Keep this name' } })
    const ctx = await boot(settings)
    const secondary = credentialKey('llm-pi-ai', 'openai-codex-2')
    ctx.authorization.registerFlow(codexFlow({}, 'commit'))
    ctx.authorization.registerFlow({ ...codexFlow({}, 'commit'), key: secondary })
    const controller = ctx.providerConnectionsController
    await controller.begin('openai-codex')
    await vi.waitFor(async () => { expect(await controller.status()).toEqual({ configured: true, inFlight: false }) })
    await expect(controller.begin('openai-codex')).rejects.toMatchObject({ code: 'provider-connection/already-connected' })
    await controller.begin('openai-codex-2')
    await vi.waitFor(async () => {
      expect(await controller.status()).toEqual({ configured: true, secondaryConfigured: true, inFlight: false })
    })
    expect(settings.mutate).toHaveBeenCalledWith('llm-pi-ai', [{
      op: 'set', path: ['providers', 'openai-codex-2'], value: { displayName: 'ChatGPT subscription · Codex 2' },
    }], undefined)
    expect(await controller.signOut('openai-codex')).toEqual({ configured: false, secondaryConfigured: true, inFlight: false })
    expect((await ctx.credentials.describeRecord(secondary)).configured).toBe(true)
    expect(await controller.signOut('openai-codex-2')).toEqual({ configured: false, inFlight: false })
  })

  it('preserves the original account when a second login is cancelled', async () => {
    const ctx = await boot()
    await ctx.credentials.modifyRecord(KEY, async () => ({ kind: 'grant', payload: { test: true } }))
    ctx.authorization.registerFlow({ ...codexFlow({}, 'hang'), key: credentialKey('llm-pi-ai', 'openai-codex-2') })
    const controller = ctx.providerConnectionsController
    await controller.begin('openai-codex-2')
    expect(await controller.cancel()).toEqual({ configured: true, inFlight: false })
  })

  it('publishes the connection methods with a stream watch', async () => {
    const ctx = await boot()
    const controller = ctx.providerConnectionsController
    expect(controller.typertRemote.namespace).toBe('providerConnections')
    expect(remoteMethods(controller).map(method => method.method).sort())
      .toEqual(['begin', 'cancel', 'setLabel', 'signOut', 'status', 'watch'])
  })

  it('reports signed-out status from credential metadata only', async () => {
    const ctx = await boot()
    const status = await ctx.providerConnectionsController.status()
    expect(status).toEqual({ configured: false, inFlight: false })
    expect(JSON.stringify(status)).not.toMatch(/token|access|refresh|grant|payload/)
  })

  it('refuses to begin when no flow claims the key', async () => {
    const ctx = await boot()
    const failure = await ctx.providerConnectionsController.begin('openai-codex').catch((error: unknown) => error)
    expect(remoteErrorOf(failure)).toMatchObject({ code: 'provider-connection/no-flow' })
  })

  it('refuses a non-Codex account before any credential can be affected', async () => {
    const ctx = await boot()
    const controller = ctx.providerConnectionsController
    await expect(controller.signOut('openai' as never)).rejects.toMatchObject({ code: 'provider-connection/invalid-account' })
    await expect(controller.begin('openai' as never)).rejects.toMatchObject({ code: 'provider-connection/invalid-account' })
  })

  it('auto-selects the headless device-code method and reports signed-in', async () => {
    const ctx = await boot()
    const trace: FlowTrace = {}
    ctx.authorization.registerFlow(codexFlow(trace, 'commit'))
    const controller = ctx.providerConnectionsController
    await controller.begin('openai-codex')
    await vi.waitFor(() => { expect(trace.method).toBe('device_code') })
    await vi.waitFor(async () => { expect(await controller.status()).toMatchObject({ configured: true }) })
    expect(JSON.stringify(await controller.status())).not.toContain('granted')
  })

  it('activates the openai-codex route after a successful sign-in', async () => {
    const settings = fakeSettings({})
    const ctx = await boot(settings)
    ctx.authorization.registerFlow(codexFlow({}, 'commit'))
    await ctx.providerConnectionsController.begin('openai-codex')
    await vi.waitFor(() => {
      expect(settings.mutate).toHaveBeenCalledWith(
        'llm-pi-ai',
        [{ op: 'set', path: ['providers', 'openai-codex'], value: { displayName: 'ChatGPT subscription · Codex' } }],
        undefined,
      )
    })
  })

  it('leaves an existing standalone desktop route in charge of the model list', async () => {
    const settings = fakeSettings()
    const ctx = await boot(settings)
    ctx.provide('llm', { listProviders: () => [{ id: 'openai-codex', name: 'Desktop models' }] } as never)
    ctx.authorization.registerFlow(codexFlow({}, 'commit'))
    const controller = ctx.providerConnectionsController
    await controller.begin('openai-codex')
    await vi.waitFor(async () => { expect(await controller.status()).toEqual({ configured: true, inFlight: false }) })
    expect(settings.mutate).not.toHaveBeenCalled()
  })

  it('preserves an existing openai-codex profile instead of overwriting it', async () => {
    const settings = fakeSettings({ 'openai-codex': { models: [{ id: 'kept' }] } })
    const ctx = await boot(settings)
    ctx.authorization.registerFlow(codexFlow({}, 'commit'))
    const controller = ctx.providerConnectionsController
    await controller.begin('openai-codex')
    await vi.waitFor(async () => { expect(await controller.status()).toMatchObject({ configured: true }) })
    expect(settings.mutate).not.toHaveBeenCalled()
  })

  it('refuses a concurrent attempt while one runs and cancels cleanly', async () => {
    const ctx = await boot()
    ctx.authorization.registerFlow(codexFlow({}, 'hang'))
    const controller = ctx.providerConnectionsController
    await controller.begin('openai-codex')
    const failure = await controller.begin('openai-codex').catch((error: unknown) => error)
    expect(remoteErrorOf(failure)).toMatchObject({ code: 'provider-connection/already-in-flight' })
    await controller.cancel()
    expect(await controller.status()).toMatchObject({ inFlight: false, configured: false })
  })

  it('forwards the secret-free device-code notice through the watch stream, then cancels', async () => {
    const ctx = await boot()
    ctx.authorization.registerFlow(codexFlow({}, 'hang'))
    const controller = ctx.providerConnectionsController
    const collector = collect(controller)
    try {
      await controller.begin('openai-codex')
      await vi.waitFor(() => {
        expect(collector.frames.some(view => view.inFlight === true
          && view.notice?.url === 'https://auth.openai.com/codex/device'
          && view.notice?.code === 'WXYZ-1234')).toBe(true)
      })
      const notice = collector.frames.find(view => view.notice !== undefined)?.notice
      expect(notice).toEqual({
        message: 'Enter this code on the verification page to finish signing in.',
        url: 'https://auth.openai.com/codex/device',
        code: 'WXYZ-1234',
      })
      await controller.cancel()
      expect(await controller.status()).toMatchObject({ inFlight: false })
    } finally {
      collector.stop()
    }
  })

  it('reports a sign-in that committed no record as a failed attempt', async () => {
    const ctx = await boot()
    ctx.authorization.registerFlow(codexFlow({}, 'not-committed'))
    const controller = ctx.providerConnectionsController
    const collector = collect(controller)
    try {
      await controller.begin('openai-codex')
      await vi.waitFor(() => {
        expect(collector.frames.some(view => view.outcome === 'failed' && view.failure === 'not-committed')).toBe(true)
      })
    } finally {
      collector.stop()
    }
  })

  it('removes the saved credential on confirmed sign-out', async () => {
    const ctx = await boot()
    ctx.authorization.registerFlow(codexFlow({}, 'commit'))
    const controller = ctx.providerConnectionsController
    await controller.begin('openai-codex')
    await vi.waitFor(async () => { expect(await controller.status()).toEqual({ configured: true, inFlight: false }) })
    await controller.signOut('openai-codex')
    expect(await controller.status()).toEqual({ configured: false, inFlight: false })
  })

  it('never deletes the Anthropic API-key credential when signing out ChatGPT', async () => {
    const ctx = await boot()
    // The Anthropic API key lives in its own record, configured through the Models
    // provider row — a ChatGPT sign-out must leave it exactly as it was.
    await ctx.credentials.modifyRecord(ANTHROPIC_KEY, async () => ({ kind: 'api-key', key: 'sk-ant-mock-key' }))
    const deleted = vi.spyOn(ctx.credentials, 'deleteRecord')
    ctx.authorization.registerFlow(codexFlow({}, 'commit'))
    const controller = ctx.providerConnectionsController
    await controller.begin('openai-codex')
    await vi.waitFor(async () => { expect(await controller.status()).toEqual({ configured: true, inFlight: false }) })
    await controller.signOut('openai-codex')
    expect(deleted.mock.calls.map(call => call[0])).toEqual([KEY])
    expect((await ctx.credentials.describeRecord(ANTHROPIC_KEY)).configured).toBe(true)
    expect(await ctx.credentials.readRecord(ANTHROPIC_KEY)).toMatchObject({ kind: 'api-key', key: 'sk-ant-mock-key' })
  })

  it('projects the account email and id from the credential without exposing the tokens', async () => {
    const ctx = await boot()
    await ctx.credentials.modifyRecord(KEY, async () => ({
      kind: 'grant',
      payload: {
        type: 'oauth', access: 'secret-access-token', refresh: 'secret-refresh-token',
        expires: Date.now() + 60_000, accountId: 'acct-123', email: 'user@example.com',
      },
    }))
    const status = await ctx.providerConnectionsController.status()
    expect(status.configured).toBe(true)
    expect(status.identities?.['openai-codex']).toEqual({ email: 'user@example.com', accountId: 'acct-123' })
    const json = JSON.stringify(status)
    expect(json).not.toContain('secret-access-token')
    expect(json).not.toContain('secret-refresh-token')
  })

  it('persists a custom label that overrides the email and clears on empty', async () => {
    const settings = persistentSettings({ 'openai-codex': {} })
    const ctx = await boot(settings)
    await ctx.credentials.modifyRecord(KEY, async () => ({
      kind: 'grant', payload: { type: 'oauth', access: 'at', refresh: 'rt', email: 'user@example.com' },
    }))
    const controller = ctx.providerConnectionsController
    // Without a label the email is the identity.
    expect((await controller.status()).identities?.['openai-codex']?.email).toBe('user@example.com')
    await controller.setLabel('openai-codex', 'Work account')
    expect(settings.mutate).toHaveBeenCalledWith('llm-pi-ai', [{
      op: 'set', path: ['providers', 'openai-codex', 'accountLabel'], value: 'Work account',
    }], undefined)
    const labelled = (await controller.status()).identities?.['openai-codex']
    expect(labelled?.label).toBe('Work account')
    expect(labelled?.email).toBe('user@example.com')
    // Clearing the label falls back to the email.
    await controller.setLabel('openai-codex', '   ')
    expect(settings.mutate).toHaveBeenLastCalledWith('llm-pi-ai', [{
      op: 'unset', path: ['providers', 'openai-codex', 'accountLabel'],
    }], undefined)
    expect((await controller.status()).identities?.['openai-codex']?.label).toBeUndefined()
  })

  it('refuses a label longer than the accepted limit', async () => {
    const ctx = await boot(persistentSettings())
    const failure = await ctx.providerConnectionsController.setLabel('openai-codex', 'x'.repeat(65)).catch((error: unknown) => error)
    expect(remoteErrorOf(failure)).toMatchObject({ code: 'provider-connection/invalid-label' })
  })

  it('keeps each account identity independent', async () => {
    const ctx = await boot(persistentSettings())
    const secondary = credentialKey('llm-pi-ai', 'openai-codex-2')
    await ctx.credentials.modifyRecord(KEY, async () => ({
      kind: 'grant', payload: { type: 'oauth', access: 'at', refresh: 'rt', email: 'one@example.com' },
    }))
    await ctx.credentials.modifyRecord(secondary, async () => ({
      kind: 'grant', payload: { type: 'oauth', access: 'at', refresh: 'rt', email: 'two@example.com' },
    }))
    const controller = ctx.providerConnectionsController
    await controller.setLabel('openai-codex-2', 'Second')
    const identities = (await controller.status()).identities
    expect(identities?.['openai-codex']?.email).toBe('one@example.com')
    expect(identities?.['openai-codex']?.label).toBeUndefined()
    expect(identities?.['openai-codex-2']?.email).toBe('two@example.com')
    expect(identities?.['openai-codex-2']?.label).toBe('Second')
  })
})
