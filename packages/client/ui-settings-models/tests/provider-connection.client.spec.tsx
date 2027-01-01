// @vitest-environment jsdom
/** The subscription connection cards (ChatGPT · Codex and Claude Code) and their client controller. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ProviderConnectionView } from '@deepseek-ai/dsh-api-settings-controller/types'
import { ProviderConnectionCard } from '../src/client/ProviderConnectionCard.tsx'
import { createProviderConnection, type ProviderConnectionFace, type ProviderConnectionState } from '../src/client/provider-connection.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const t = (key: keyof typeof en): string => en[key]

/** A connection face over a real snapshot store with scripted actions. */
function faceWith(view: ProviderConnectionView | undefined, state: Partial<ProviderConnectionState> = {}): ProviderConnectionFace & {
  state: ReturnType<typeof createSnapshotStore<ProviderConnectionState>>
} {
  const store = createSnapshotStore<ProviderConnectionState>({
    view, linked: true, failure: undefined, pending: false, ...state,
  })
  return {
    state: store,
    observe: vi.fn(),
    begin: vi.fn(() => Promise.resolve()),
    cancel: vi.fn(() => Promise.resolve()),
    signOut: vi.fn(() => Promise.resolve()),
    setLabel: vi.fn(() => Promise.resolve()),
    dispose: vi.fn(),
  }
}

function renderCard(face: ProviderConnectionFace): void {
  render(<ProviderConnectionCard connection={face} title={en.connectionTitle} t={t} />)
}

describe('ProviderConnectionCard', () => {
  it('adds a second account without signing out the first', () => {
    const face = faceWith({ configured: true, inFlight: false })
    renderCard(face)
    fireEvent.click(screen.getByRole('button', { name: en.connectionAdd }))
    expect(face.begin).toHaveBeenCalledWith('openai-codex-2')
    expect(face.signOut).not.toHaveBeenCalled()
  })

  it('identifies the second account in the confirmation and removes only that account', () => {
    const face = faceWith({ configured: true, secondaryConfigured: true, inFlight: false })
    renderCard(face)
    expect(screen.queryByRole('button', { name: en.connectionAdd })).toBeNull()
    const second = screen.getByRole('group', { name: 'Account 2' })
    fireEvent.click(within(second).getByRole('button', { name: en.connectionSignOut }))
    const confirm = screen.getByRole('dialog', { name: en.connectionConfirmSignOut })
    expect(confirm.textContent).toContain('Account 2')
    expect(face.signOut).not.toHaveBeenCalled()
    fireEvent.click(within(confirm).getByRole('button', { name: en.connectionSignOut }))
    expect(face.signOut).toHaveBeenCalledWith('openai-codex-2')
  })

  it('reuses the first empty slot without renumbering the remaining account', () => {
    const face = faceWith({ configured: false, secondaryConfigured: true, inFlight: false })
    renderCard(face)
    expect(screen.getByRole('group', { name: 'Account 2' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.connectionAdd }))
    expect(face.begin).toHaveBeenCalledWith('openai-codex')
  })

  it('observes the connection stream once mounted', () => {
    const face = faceWith(undefined)
    renderCard(face)
    expect(face.observe).toHaveBeenCalledOnce()
  })

  it('shows a loading state with the sign-in action disabled before the first frame', () => {
    renderCard(faceWith(undefined))
    expect(screen.getByText(en.connectionLoading)).toBeTruthy()
    expect((screen.getByRole('button', { name: en.connectionSignIn }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('offers sign-in when signed out and starts it on click', async () => {
    const face = faceWith({ configured: false, inFlight: false })
    renderCard(face)
    expect(screen.getByText(en.connectionSignedOut)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.connectionSignIn }))
    await waitFor(() => { expect(face.begin).toHaveBeenCalledOnce() })
  })

  it('offers cancel while connecting and stops it on click', async () => {
    const face = faceWith({ configured: false, inFlight: true })
    renderCard(face)
    expect(screen.getByText(en.connectionSigningIn)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.cancel }))
    await waitFor(() => { expect(face.cancel).toHaveBeenCalledOnce() })
  })

  it('preserves sign-in on cancellation and removes it only after confirmation', async () => {
    const face = faceWith({ configured: true, inFlight: false })
    renderCard(face)
    expect(screen.getByText(en.connectionSignedIn)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.connectionSignOut }))
    const dialog = screen.getByRole('dialog', { name: en.connectionConfirmSignOut })
    fireEvent.click(within(dialog).getByRole('button', { name: en.cancel }))
    expect(face.signOut).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: en.connectionSignOut }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: en.connectionSignOut }))
    await waitFor(() => { expect(face.signOut).toHaveBeenCalledOnce() })
  })

  it('hides stale account actions and notices when the connection drops', () => {
    renderCard(faceWith({ configured: true, inFlight: false, notice: { message: 'Stale notice' } }, { linked: false }))
    expect(screen.getByRole('status').textContent).toBe(en.connectionUnavailable)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByText('Stale notice')).toBeNull()
  })

  it('renders the secret-free device-code notice with its page and code', () => {
    renderCard(faceWith({
      configured: false,
      inFlight: true,
      notice: {
        message: 'Enter this code on the verification page to finish signing in.',
        url: 'https://auth.openai.com/codex/device',
        code: 'WXYZ-1234',
      },
    }))
    expect(screen.getByText('Enter this code on the verification page to finish signing in.')).toBeTruthy()
    const link = screen.getByRole('link', { name: en.connectionOpenPage }) as HTMLAnchorElement
    expect(link.getAttribute('href')).toBe('https://auth.openai.com/codex/device')
    expect(screen.getByText('WXYZ-1234')).toBeTruthy()
  })

  it('reports a failed attempt with the not-committed reason', () => {
    renderCard(faceWith({ configured: false, inFlight: false, outcome: 'failed', failure: 'not-committed' }))
    expect(screen.getByText(en.connectionFailedNotCommitted)).toBeTruthy()
  })

  it('reports a failed attempt generically without a reason', () => {
    renderCard(faceWith({ configured: false, inFlight: false, outcome: 'failed' }))
    expect(screen.getByText(en.connectionFailed)).toBeTruthy()
  })

  it('reports a cancelled attempt', () => {
    renderCard(faceWith({ configured: false, inFlight: false, outcome: 'cancelled' }))
    expect(screen.getByText(en.connectionCancelled)).toBeTruthy()
  })

  it('shows an action failure message', () => {
    renderCard(faceWith({ configured: false, inFlight: false }, { failure: 'a ChatGPT sign-in is already running' }))
    expect(screen.getByText('a ChatGPT sign-in is already running')).toBeTruthy()
  })

  it('disables actions while one is pending', () => {
    renderCard(faceWith({ configured: false, inFlight: false }, { pending: true }))
    expect((screen.getByRole('button', { name: en.connectionSignIn }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('shows the account email as its name when no custom label is set', () => {
    renderCard(faceWith({ configured: true, inFlight: false, identities: { 'openai-codex': { email: 'user@example.com' } } }))
    expect(screen.getByRole('group', { name: 'user@example.com' })).toBeTruthy()
  })

  it('shows the custom label over the email when a label is set', () => {
    renderCard(faceWith({ configured: true, inFlight: false, identities: { 'openai-codex': { email: 'user@example.com', label: 'Work' } } }))
    expect(screen.getByRole('group', { name: 'Work' })).toBeTruthy()
    expect(screen.queryByText('user@example.com')).toBeNull()
  })

  it('falls back to the generic account name without an email or label', () => {
    renderCard(faceWith({ configured: true, inFlight: false }))
    expect(screen.getByRole('group', { name: 'Account 1' })).toBeTruthy()
  })

  it('shows each account its own identity independently', () => {
    renderCard(faceWith({
      configured: true,
      secondaryConfigured: true,
      inFlight: false,
      identities: {
        'openai-codex': { email: 'one@example.com', label: 'First' },
        'openai-codex-2': { email: 'two@example.com' },
      },
    }))
    expect(screen.getByRole('group', { name: 'First' })).toBeTruthy()
    expect(screen.queryByText('one@example.com')).toBeNull()
    expect(screen.getByRole('group', { name: 'two@example.com' })).toBeTruthy()
  })

  it('edits a custom label through the card and saves it', async () => {
    const face = faceWith({ configured: true, inFlight: false, identities: { 'openai-codex': { email: 'user@example.com' } } })
    renderCard(face)
    fireEvent.click(screen.getByRole('button', { name: en.connectionEditLabel }))
    const dialog = screen.getByRole('dialog', { name: en.connectionEditLabel })
    fireEvent.change(within(dialog).getByLabelText(en.connectionLabelInput), { target: { value: 'Work' } })
    fireEvent.click(within(dialog).getByRole('button', { name: en.connectionSaveLabel }))
    await waitFor(() => { expect(face.setLabel).toHaveBeenCalledWith('openai-codex', 'Work') })
  })
})

/** A controllable stand-in for the reconnecting watch stream. */
function mockStream(items: readonly ProviderConnectionView[], onDispose?: () => void): {
  dispose(): Promise<void>
  [Symbol.asyncIterator]: () => AsyncIterator<{ value: ProviderConnectionView; accept(): void }>
} {
  let stopped = false
  return {
    dispose: () => { stopped = true; onDispose?.(); return Promise.resolve() },
    [Symbol.asyncIterator]: () => {
      let index = 0
      return {
        next(): Promise<{ done: false; value: { value: ProviderConnectionView; accept(): void } } | { done: true; value: undefined }> {
          if (stopped || index >= items.length) return Promise.resolve({ done: true, value: undefined })
          const value = items[index++] as ProviderConnectionView
          return Promise.resolve({ done: false, value: { value, accept: () => {} } })
        },
      }
    },
  }
}

/** A client context whose `remote` face scripts the providerConnections namespace. */
function remoteContext(stream: ReturnType<typeof mockStream> | undefined, results: {
  begin?: { ok: boolean; message?: string }
  cancel?: { ok: boolean; message?: string }
  signOut?: { ok: boolean; message?: string }
  setLabel?: { ok: boolean; message?: string }
}): Context {
  const call = <T,>(
    result: { ok: boolean; message?: string } | undefined,
    value: T,
  ): Promise<{ ok: boolean; value?: T; error?: { message: string } }> =>
    result === undefined
      ? Promise.resolve({ ok: true, value })
      : result.ok
        ? Promise.resolve({ ok: true, value })
        : Promise.resolve({ ok: false, error: { message: result.message ?? 'failed' } })
  const ctx = Object.assign(new Context(), {
    remote: {
      $stream: vi.fn(() => stream),
      providerConnections: {
        watch: vi.fn(() => stream),
        begin: vi.fn(() => call(results.begin, { configured: false, inFlight: true })),
        cancel: vi.fn(() => call(results.cancel, { configured: false, inFlight: false })),
        signOut: vi.fn(() => call(results.signOut, { configured: false, inFlight: false })),
        setLabel: vi.fn(() => call(results.setLabel, { configured: false, inFlight: false })),
        status: vi.fn(() => Promise.resolve({ ok: true, value: { configured: false, inFlight: false } })),
      },
    },
  })
  return ctx
}

describe('createProviderConnection', () => {
  it('marks the connection unlinked when no watch stream is available', () => {
    const ctx = remoteContext(undefined, {})
    const face = createProviderConnection(ctx)
    face.observe()
    expect(face.state.getSnapshot().linked).toBe(false)
  })

  it('follows the watch stream into the observable view', async () => {
    const view: ProviderConnectionView = { configured: true, inFlight: false }
    const ctx = remoteContext(mockStream([view]), {})
    const face = createProviderConnection(ctx)
    face.observe()
    await waitFor(() => { expect(face.state.getSnapshot().view).toEqual(view) })
    expect(face.state.getSnapshot().linked).toBe(true)
  })

  it('starts a sign-in through the remote and clears pending on success', async () => {
    const ctx = remoteContext(mockStream([]), { begin: { ok: true } })
    const face = createProviderConnection(ctx)
    await act(async () => { await face.begin('openai-codex') })
    expect(ctx.remote.providerConnections.begin).toHaveBeenCalledWith('openai-codex')
    expect(face.state.getSnapshot().pending).toBe(false)
    expect(face.state.getSnapshot().failure).toBeUndefined()
  })

  it('records a refused sign-in as a failure message', async () => {
    const ctx = remoteContext(mockStream([]), { begin: { ok: false, message: 'a ChatGPT sign-in is already running' } })
    const face = createProviderConnection(ctx)
    await act(async () => { await face.begin('openai-codex') })
    expect(face.state.getSnapshot().failure).toBe('a ChatGPT sign-in is already running')
    expect(face.state.getSnapshot().pending).toBe(false)
  })

  it('cancels and signs out through the remote', async () => {
    const ctx = remoteContext(mockStream([]), {})
    const face = createProviderConnection(ctx)
    await act(async () => { await face.cancel() })
    await act(async () => { await face.signOut('openai-codex') })
    expect(ctx.remote.providerConnections.cancel).toHaveBeenCalledOnce()
    expect(ctx.remote.providerConnections.signOut).toHaveBeenCalledOnce()
  })

  it('releases the watch stream on dispose', () => {
    const onDispose = vi.fn()
    const ctx = remoteContext(mockStream([], onDispose), {})
    const face = createProviderConnection(ctx)
    face.observe()
    face.dispose()
    expect(onDispose).toHaveBeenCalledOnce()
  })

  it('sets a custom label through the remote and clears pending on success', async () => {
    const ctx = remoteContext(mockStream([]), { setLabel: { ok: true } })
    const face = createProviderConnection(ctx)
    await act(async () => { await face.setLabel('openai-codex', 'Work') })
    expect(ctx.remote.providerConnections.setLabel).toHaveBeenCalledWith('openai-codex', 'Work')
    expect(face.state.getSnapshot().pending).toBe(false)
    expect(face.state.getSnapshot().failure).toBeUndefined()
  })
})
