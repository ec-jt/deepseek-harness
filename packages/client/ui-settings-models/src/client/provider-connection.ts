/**
 * Client controller for the ChatGPT subscription · Codex connection. It wraps
 * the `providerConnections` Remote: a watch stream feeds the observable status
 * and the running attempt's secret-free notice, and the actions drive sign-in,
 * cancellation and sign-out. The stream is opened only when a surface observes
 * it, so building the controller never touches the wire.
 */

import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ClientRemote, RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type { CodexAccount, ProviderConnectionStatus, ProviderConnectionView } from '@deepseek-ai/dsh-api-settings-controller/types'

/** What this browser shows about the connection. */
export interface ProviderConnectionState {
  /** The latest Host view, or undefined before the first frame arrives. */
  view: ProviderConnectionView | undefined
  /** Undefined until the first status or a transport failure. */
  linked: boolean | undefined
  /** The latest action failure message, or undefined. */
  failure: string | undefined
  /** Whether an action (begin, cancel, sign-out) is awaiting the Host. */
  pending: boolean
}

/** The face the Models section injects for the connection card. */
export interface ProviderConnectionFace {
  /** The observable connection state. */
  readonly state: SnapshotStore<ProviderConnectionState>
  /** Begin following the Host watch stream; idempotent while already following. */
  observe(): void
  /** Start the ChatGPT sign-in; resolves once the Host reports the outcome. */
  begin(account: CodexAccount): Promise<void>
  /** Cancel the running sign-in. */
  cancel(): Promise<void>
  /** Remove the saved ChatGPT credential. */
  signOut(account: CodexAccount): Promise<void>
  /** Set or clear the user-set custom label for one account; empty clears it. */
  setLabel(account: CodexAccount, label: string): Promise<void>
  /** Stop the watch stream and release the controller. */
  dispose(): void
}

/** The disposable face of the reconnecting watch stream. */
interface DisposableStream {
  dispose(): Promise<void>
}

/**
 * Build the connection controller over the page's Remote namespaces.
 * @param ctx - the client plugin context carrying `remote` and `remote:providerConnections`.
 * @returns the face the connection card injects.
 */
export function createProviderConnection(ctx: Context): ProviderConnectionFace {
  const state = createSnapshotStore<ProviderConnectionState>({
    view: undefined, linked: undefined, failure: undefined, pending: false,
  })
  const namespace = (): ClientRemote['providerConnections'] => ctx.remote.providerConnections
  let stream: DisposableStream | undefined
  let disposed = false

  const observe = (): void => {
    if (disposed || stream !== undefined) return
    const remote = namespace()
    if (typeof remote?.watch !== 'function') {
      state.update((draft) => { draft.linked = false })
      return
    }
    const opened = ctx.remote.$stream<ProviderConnectionView>({
      name: 'Provider connection',
      open: signal => remote.watch(signal),
      ended: () => new Error('Provider connection stream ended'),
      carrierFailed: () => { state.update((draft) => { draft.linked = false }) },
    })
    stream = opened
    void (async () => {
      try {
        for await (const item of opened) {
          if (disposed) return
          state.update((draft) => { draft.view = item.value; draft.linked = true })
          item.accept()
        }
      } catch {
        if (!disposed) state.update((draft) => { draft.linked = false })
      }
    })()
  }

  const run = async (
    action: (remote: ClientRemote['providerConnections']) => Promise<RemoteResult<ProviderConnectionStatus>>,
  ): Promise<void> => {
    if (state.getSnapshot().pending) return
    state.update((draft) => { draft.pending = true; draft.failure = undefined })
    try {
      const result = await action(namespace())
      state.update((draft) => {
        draft.pending = false
        if (!result.ok) draft.failure = result.error.message
      })
    } catch (error: unknown) {
      state.update((draft) => {
        draft.pending = false
        draft.failure = error instanceof Error ? error.message : String(error)
      })
    }
  }

  return {
    state,
    observe,
    begin: account => run(remote => remote.begin(account)),
    cancel: () => run(remote => remote.cancel()),
    signOut: account => run(remote => remote.signOut(account)),
    setLabel: (account, label) => run(remote => remote.setLabel(account, label)),
    dispose: () => {
      disposed = true
      void stream?.dispose()
    },
  }
}
