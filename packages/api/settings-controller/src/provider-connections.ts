/**
 * Host Remote owner for the ChatGPT subscription · Codex connection: the saved
 * sign-in status, the sign-in / cancel / sign-out actions, and a live view of
 * the running attempt. It is confined to the two ChatGPT credential records and
 * never returns a secret value.
 *
 * Claude Code uses its own CLI profile and ClaudeSubscriptionController.
 *
 * @module @deepseek-ai/dsh-api-settings-controller/src/provider-connections.ts
 */

import { Context } from '@deepseek-ai/cordis'
import { credentialKey } from '@deepseek-ai/dsh-credentials'
import type { CredentialKey } from '@deepseek-ai/dsh-credentials'
import { AuthorizationDeclinedError, AuthorizationError } from '@deepseek-ai/dsh-authorization'
import type { AuthorizationInteraction, AuthorizationOutcome, AuthorizationPrompt } from '@deepseek-ai/dsh-authorization'
import type { SettingsPathOp } from '@deepseek-ai/dsh-settings'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {
  CodexAccount, CodexAccountIdentity, ProviderConnectionFailure, ProviderConnectionNotice,
  ProviderConnectionOutcome, ProviderConnectionStatus, ProviderConnectionView,
} from './types.ts'

const PI_AI_NS = 'llm-pi-ai'

/** The longest custom account label the card accepts, in characters. */
const MAX_LABEL_LENGTH = 64

/** The host-side facts of one ChatGPT subscription route. */
interface ConnectionRouteSpec {
  /** The credential record this route's sign-in writes. */
  readonly key: CredentialKey
  /** The method id this surface auto-selects when the flow offers a method choice. */
  readonly preferredMethod: string
  /** The display name written to the route profile when sign-in activates it. */
  readonly activationName: string
}

const ROUTE_SPECS: Readonly<Record<CodexAccount, ConnectionRouteSpec>> = {
  'openai-codex': {
    key: credentialKey(PI_AI_NS, 'openai-codex'), preferredMethod: 'device_code',
    activationName: 'ChatGPT subscription · Codex',
  },
  'openai-codex-2': {
    key: credentialKey(PI_AI_NS, 'openai-codex-2'), preferredMethod: 'device_code',
    activationName: 'ChatGPT subscription · Codex 2',
  },
}

/** Reject arbitrary credential addresses even for untyped callers. */
function connectionKey(route: CodexAccount): CredentialKey {
  if (!Object.hasOwn(ROUTE_SPECS, route)) {
    throw new RemoteError('provider-connection/invalid-account', 'Unknown ChatGPT subscription route.', {})
  }
  return ROUTE_SPECS[route].key
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Host owner of the `providerConnections` Remote namespace. */
    providerConnectionsController: ProviderConnectionsController
  }
}

/** A running sign-in attempt and the handle that withdraws it. */
interface Attempt {
  readonly route: CodexAccount
  readonly controller: AbortController
  readonly done: Promise<AuthorizationOutcome>
}

/**
 * Host service backing the generated `ctx.remote.providerConnections` namespace.
 * It reads only credential metadata for status, drives the registered ChatGPT
 * authorization flows for sign-in, and removes a record for sign-out. Every
 * notice it forwards is secret-free.
 */
export class ProviderConnectionsController extends TypertRemoteService {
  static inject = ['credentials', 'authorization']

  private readonly listeners = new Set<() => void>()
  private readonly lifetime = new AbortController()
  private attempt: Attempt | undefined
  private notice: ProviderConnectionNotice | undefined
  private outcome: ProviderConnectionOutcome | undefined
  private failure: ProviderConnectionFailure | undefined

  /** @param ctx - Host context where the credential and authorization services are mounted. */
  constructor(ctx: Context) {
    super(ctx, 'providerConnectionsController', { namespace: 'providerConnections' })
    ctx.effect(() => () => {
      this.lifetime.abort(new Error('providerConnections: controller disposed'))
      // Withdraw a running attempt so it cannot outlive this host or commit after disposal.
      const active = this.attempt
      if (active !== undefined && !active.controller.signal.aborted) active.controller.abort()
    }, 'providerConnections: controller lifetime')
    ctx.on('authorization/settled', (key) => {
      if (Object.values(ROUTE_SPECS).some(spec => spec.key === key)) this.changed()
    })
    // A sign-in committed elsewhere — a second browser tab or the CLI — changes the saved status.
    ctx.on('credentials/record-updated', (key) => {
      if (Object.values(ROUTE_SPECS).some(spec => spec.key === key)) this.changed()
    })
  }

  /**
   * Read the saved sign-in status of the ChatGPT connections and whether an
   * attempt is running. Credential metadata only: no secret value crosses this call.
   * @returns the saved and live connection state.
   */
  @Remote
  async status(): Promise<ProviderConnectionStatus> {
    const entries = Object.entries(ROUTE_SPECS) as [CodexAccount, ConnectionRouteSpec][]
    const records = await Promise.all(entries.map(([, spec]) => this.ctx.credentials.describeRecord(spec.key)))
    const configured = new Map(entries.map(([route], index) => [route, records[index]?.configured === true]))
    const identities: Partial<Record<CodexAccount, CodexAccountIdentity>> = {}
    for (const [route] of entries) {
      if (configured.get(route) === true) {
        const identity = await this.identityFor(route)
        if (identity !== undefined) identities[route] = identity
      }
    }
    return {
      configured: configured.get('openai-codex') === true,
      ...configured.get('openai-codex-2') === true ? { secondaryConfigured: true } : {},
      inFlight: this.attempt !== undefined
        || entries.some(([, spec]) => this.ctx.authorization.describe(spec.key)?.inFlight === true),
      ...Object.keys(identities).length === 0 ? {} : { identities },
    }
  }

  /**
   * Start a device sign-in for one ChatGPT route when it is not already connected.
   * The watch stream carries its progress.
   * @param route - the connection to sign in.
   * @returns the current connection status.
   * @throws RemoteError when no flow claims the route, a sign-in is already running, or it is already connected.
   */
  @Remote
  async begin(route: CodexAccount): Promise<ProviderConnectionStatus> {
    const key = connectionKey(route)
    const status = await this.status()
    const entry = this.ctx.authorization.describe(key)
    if (!entry?.methods.some(method => method.id === 'oauth')) {
      throw new RemoteError('provider-connection/no-flow', 'No ChatGPT sign-in flow is registered.', {})
    }
    if (this.attempt !== undefined || status.inFlight || entry.inFlight) {
      throw new RemoteError('provider-connection/already-in-flight', 'A ChatGPT sign-in is already running.', {})
    }
    const connected = route === 'openai-codex' ? status.configured : status.secondaryConfigured === true
    if (connected) {
      throw new RemoteError('provider-connection/already-connected', 'This ChatGPT account is already signed in.', {})
    }
    this.lifetime.signal.throwIfAborted()
    this.start(route)
    return this.status()
  }

  /**
   * Withdraw only the attempt started here. Leave saved sign-ins untouched.
   * @returns the status after cancellation.
   */
  @Remote
  async cancel(): Promise<ProviderConnectionStatus> {
    const active = this.attempt
    if (active !== undefined) {
      active.controller.abort()
      await active.done.catch(() => undefined)
    }
    return this.status()
  }

  /**
   * Remove one saved ChatGPT sign-in while preserving the other slot and route
   * settings. Confirmed removal is re-reading {@link status}. Only the ChatGPT
   * OAuth grant record is removed; an Anthropic API-key credential is never
   * touched by this controller.
   * @param route - route named in the confirmation dialog.
   * @returns the status after removal.
   */
  @Remote
  async signOut(route: CodexAccount): Promise<ProviderConnectionStatus> {
    const key = connectionKey(route)
    if (this.attempt !== undefined || this.ctx.authorization.describe(key)?.inFlight) {
      throw new RemoteError('provider-connection/already-in-flight', 'Cancel the running sign-in first.', {})
    }
    await this.ctx.credentials.deleteRecord(key)
    this.notice = undefined
    this.outcome = undefined
    this.failure = undefined
    this.changed()
    return this.status()
  }

  /**
   * Set or clear the user-set custom label for one ChatGPT account, stored on its
   * pi-ai profile so it survives sign-out, restarts, and token refreshes. An empty
   * or whitespace-only label clears the override.
   * @param route - the route to label.
   * @param label - the custom label; empty clears it.
   * @returns the status after the change.
   * @throws RemoteError when the label is too long, no settings provider is mounted, or the write is refused.
   */
  @Remote
  async setLabel(route: CodexAccount, label: string): Promise<ProviderConnectionStatus> {
    const settings = this.ctx.get('settings')
    if (settings === undefined) {
      throw new RemoteError(
        'gateway/internal',
        'settings service is absent: mount @deepseek-ai/dsh-settings with a config editor in the profile composition',
        {},
      )
    }
    const trimmed = label.trim()
    if (trimmed.length > MAX_LABEL_LENGTH) {
      throw new RemoteError(
        'provider-connection/invalid-label',
        `the account label must be at most ${String(MAX_LABEL_LENGTH)} characters`,
        { length: trimmed.length },
      )
    }
    const ops: SettingsPathOp[] = trimmed.length === 0
      ? [{ op: 'unset', path: ['providers', route, 'accountLabel'] }]
      : [{ op: 'set', path: ['providers', route, 'accountLabel'], value: trimmed }]
    try {
      await settings.mutate(PI_AI_NS, ops, undefined)
    } catch (error: unknown) {
      throw new RemoteError(
        'settings/rejected',
        error instanceof Error ? error.message : String(error),
        { ns: PI_AI_NS },
        { cause: error },
      )
    }
    this.changed()
    return this.status()
  }

  /**
   * Stream the connection view: the current state first, then every change. Each
   * subscriber owns its own signal; disposal also ends the stream.
   * @param signal - the Client's observation lifetime.
   * @returns the current view, then each changed view until the signal or host ends it.
   */
  @Remote({ mode: 'stream' })
  async *watch(signal: AbortSignal): AsyncIterable<ProviderConnectionView> {
    const combined = AbortSignal.any([signal, this.lifetime.signal])
    let wake = Promise.withResolvers<void>()
    let changed = true
    const notify = (): void => { changed = true; wake.resolve() }
    this.listeners.add(notify)
    combined.addEventListener('abort', notify, { once: true })
    try {
      for (;;) {
        if (!changed) await wake.promise
        if (combined.aborted) break
        wake = Promise.withResolvers<void>()
        changed = false
        yield await this.view()
      }
    } finally {
      this.listeners.delete(notify)
      combined.removeEventListener('abort', notify)
    }
  }

  /** Fire the authorization flow without awaiting its completion, and track the attempt. */
  private start(route: CodexAccount): void {
    const controller = new AbortController()
    const done = this.ctx.authorization.begin({
      key: connectionKey(route),
      method: 'oauth',
      signal: controller.signal,
      interaction: this.interaction(route, controller.signal),
    })
    this.attempt = { route, controller, done }
    this.notice = undefined
    this.outcome = undefined
    this.failure = undefined
    this.changed()
    void done.then(
      (outcome) => {
        this.settle(outcome.status)
        if (outcome.status === 'authorized') void this.activateRoute(route)
      },
      (error: unknown) => {
        this.settle('failed', failureOf(error))
        this.ctx.logger.warn(
          'providerConnections: the ChatGPT sign-in failed with code %s',
          error instanceof AuthorizationError ? error.code : 'unknown',
        )
      },
    )
  }

  /** Record how the tracked attempt ended and publish the settled view. */
  private settle(outcome: ProviderConnectionOutcome, failure?: ProviderConnectionFailure): void {
    this.attempt = undefined
    this.notice = undefined
    this.outcome = outcome
    this.failure = failure
    this.changed()
  }

  /** The interaction the running flow talks to: forward notices, answer prompts headlessly. */
  private interaction(route: CodexAccount, signal: AbortSignal): AuthorizationInteraction {
    return {
      notify: (notice) => {
        if (signal.aborted) return
        this.notice = {
          message: notice.message,
          ...notice.url === undefined ? {} : { url: notice.url },
          ...notice.code === undefined ? {} : { code: notice.code },
        }
        this.changed()
      },
      prompt: prompt => this.answer(route, prompt),
    }
  }

  /**
   * Answer the flow's prompts without handling pasted credentials: choose the
   * headless device-code method, and decline anything that would ask the human to
   * type a secret. A decline settles the attempt as cancelled, a refusal rather
   * than a breakage.
   * @param route - the connection being signed in.
   * @param prompt - the question the flow asked.
   * @returns the chosen method's id, or a rejection the seam reads as a decline.
   */
  private answer(route: CodexAccount, prompt: AuthorizationPrompt): Promise<string> {
    if (prompt.kind === 'select') {
      const preferred = ROUTE_SPECS[route].preferredMethod
      const choice = prompt.options.find(option => option.id === preferred)
      if (choice === undefined) {
        return Promise.reject(new AuthorizationDeclinedError('the ChatGPT sign-in offers no headless device-code method'))
      }
      return Promise.resolve(choice.id)
    }
    return Promise.reject(new AuthorizationDeclinedError('the ChatGPT sign-in surface does not accept a pasted credential'))
  }

  /**
   * Activate the ChatGPT route after a successful sign-in so its subscription
   * models become routable and selectable. OAuth writes a credential record, not a
   * settings profile, and the route registers only once a profile names it. An
   * existing profile is left untouched; the credential stays stored even if this
   * write is refused.
   * @param route - the route that just signed in.
   */
  private async activateRoute(route: CodexAccount): Promise<void> {
    const settings = this.ctx.get('settings')
    if (settings === undefined) return
    try {
      // Desktop may already have a standalone provider row with its own model list.
      if (this.ctx.get('llm')?.listProviders().some(provider => provider.id === route)) return
      const descriptor = settings.describe({ redactSecrets: true }).find(row => row.ns === PI_AI_NS)
      const providers = (descriptor?.value as { providers?: Record<string, unknown> } | undefined)?.providers
      if (providers !== undefined && route in providers) return
      await settings.mutate(PI_AI_NS, [{
        op: 'set', path: ['providers', route], value: { displayName: ROUTE_SPECS[route].activationName },
      }], undefined)
    } catch {
      // The credential is already stored; a refused route activation only delays the models.
      this.ctx.logger.warn('providerConnections: activating the ChatGPT route after sign-in failed')
    }
  }

  /**
   * Read one ChatGPT account's secret-free display identity: the email and account
   * id from its credential record (when the provider's token carries them) and the
   * custom label from its profile. Only these fields are projected; the access and
   * refresh tokens stay in the record.
   * @param route - the route whose identity to read.
   * @returns the identity, or undefined when the account has nothing to show.
   */
  private async identityFor(route: CodexAccount): Promise<CodexAccountIdentity | undefined> {
    const record = await this.ctx.credentials.readRecord(connectionKey(route))
    const payload = record?.kind === 'grant' ? record.payload as { email?: unknown; accountId?: unknown } : undefined
    const email = typeof payload?.email === 'string' && payload.email.length > 0 ? payload.email : undefined
    const accountId = typeof payload?.accountId === 'string' && payload.accountId.length > 0 ? payload.accountId : undefined
    const label = await this.readLabel(route)
    if (email === undefined && accountId === undefined && label === undefined) return undefined
    return {
      ...email === undefined ? {} : { email },
      ...accountId === undefined ? {} : { accountId },
      ...label === undefined ? {} : { label },
    }
  }

  /**
   * Read the user-set custom label for one ChatGPT account from its pi-ai profile.
   * @param route - the route whose label to read.
   * @returns the trimmed label, or undefined when none is set.
   */
  private async readLabel(route: CodexAccount): Promise<string | undefined> {
    const settings = this.ctx.get('settings')
    if (settings === undefined) return undefined
    const descriptor = settings.describe({ redactSecrets: true }).find(row => row.ns === PI_AI_NS)
    const profile = (descriptor?.value as { providers?: Record<string, { accountLabel?: unknown }> } | undefined)?.providers?.[route]
    const label = profile?.accountLabel
    return typeof label === 'string' && label.trim().length > 0 ? label.trim() : undefined
  }

  /** Assemble the current wire-safe view from credential metadata and attempt state. */
  private async view(): Promise<ProviderConnectionView> {
    return {
      ...await this.status(),
      ...this.notice === undefined ? {} : { notice: this.notice },
      ...this.outcome === undefined ? {} : {
        outcome: this.outcome,
        ...this.failure === undefined ? {} : { failure: this.failure },
      },
    }
  }

  private changed(): void {
    for (const notify of this.listeners) notify()
  }
}

/** Classify a failed attempt into a stable, secret-free reason for the client. */
function failureOf(error: unknown): ProviderConnectionFailure {
  return error instanceof AuthorizationError && error.code === 'NOT_COMMITTED' ? 'not-committed' : 'failed'
}

export default ProviderConnectionsController
