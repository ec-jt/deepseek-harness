// @vitest-environment jsdom
/** Browser approval can remain pending while the user returns to the Models card. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { ClaudeSubscriptionState } from '@deepseek-ai/dsh-api-settings-controller/types'
import { ClaudeAccessCard } from '../src/client/ClaudeAccessCard.tsx'
import { createClaudeSubscription } from '../src/client/claude-subscription.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

it('offers a fresh sign-in when the official browser flow expires and keeps private details out of the UI', async () => {
  const signIn = vi.fn()
    .mockResolvedValueOnce({ ok: false, error: { code: 'claude-subscription/timeout', message: 'private detail' } })
    .mockResolvedValueOnce({ ok: true, value: { state: 'connected', inFlight: false } })
  const ctx = Object.assign(new Context(), { remote: { claudeSubscription: {
    status: async () => ({ ok: true, value: { state: 'signed-out', inFlight: false } }),
    signIn,
  } } })
  render(<ClaudeAccessCard title={en.claudeAccessTitle} subscription={createClaudeSubscription(ctx)} t={key => en[key]} />)
  fireEvent.click(await screen.findByRole('button', { name: en.connectionSignIn }))
  await screen.findByText(en.claudeSubscriptionExpired)
  expect(screen.queryByText(/private detail/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.connectionSignIn }))
  await screen.findByText(en.connectionSignedIn)
  expect(signIn).toHaveBeenCalledTimes(2)
  await ctx.fiber.dispose()
})

it('keeps Cancel available during browser authorization and ignores the previous reply after cancellation', async () => {
  const signedOut: ClaudeSubscriptionState = { state: 'signed-out', inFlight: false }
  const attempt = Promise.withResolvers<ClaudeSubscriptionState>()
  const subscription = {
    status: vi.fn(async () => signedOut),
    signIn: vi.fn(() => attempt.promise),
    cancel: vi.fn(async () => signedOut),
    signOut: vi.fn(async () => signedOut),
  }
  render(<ClaudeAccessCard title={en.claudeAccessTitle} subscription={subscription} t={key => en[key]} />)
  await screen.findByText(en.connectionSignedOut)
  fireEvent.click(screen.getByRole('button', { name: en.connectionSignIn }))
  const cancel = await screen.findByRole('button', { name: en.cancel })
  expect(cancel.hasAttribute('disabled')).toBe(false)
  fireEvent.click(cancel)
  await waitFor(() => { expect(subscription.cancel).toHaveBeenCalledOnce() })
  await screen.findByText(en.connectionSignedOut)
  await act(async () => { attempt.resolve({ state: 'unavailable', inFlight: false }) })
  expect(screen.getByText(en.connectionSignedOut)).toBeTruthy()
  expect(subscription.signOut).not.toHaveBeenCalled()
})
