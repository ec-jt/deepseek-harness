/**
 * Client face for the official Claude Code subscription sign-in. It wraps the
 * `claudeSubscription` Remote: status, sign-in (with cancel), and disconnect.
 * The Host runs the unmodified official CLI and polls its status; no token,
 * URL/code, or raw output crosses this seam. Transport failures surface as
 * `unavailable`; nothing secret rides.
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ClaudeSubscriptionState } from '@deepseek-ai/dsh-api-settings-controller/types'

/** Only the timeout code needs a distinct recovery instruction on the card. */
export type ClaudeSubscriptionView = ClaudeSubscriptionState & { expired?: true }

/** The Claude subscription actions the Settings → Models card injects. */
export interface ClaudeSubscriptionFace {
  /** Redacted subscription state plus in-flight flag. */
  status(): Promise<ClaudeSubscriptionState>
  /** Start the official sign-in; resolves with the post-attempt state. */
  signIn(): Promise<ClaudeSubscriptionView>
  /** Withdraw an in-flight sign-in. */
  cancel(): Promise<ClaudeSubscriptionState>
  /** Explicit disconnect via the official CLI logout. */
  signOut(): Promise<ClaudeSubscriptionState>
}

const UNAVAILABLE: ClaudeSubscriptionState = { state: 'unavailable', inFlight: false }

/**
 * Build the subscription face over the page's Remote namespace.
 * @param ctx - the client plugin context carrying `remote:claudeSubscription`.
 * @returns the face the Claude card injects.
 */
export function createClaudeSubscription(ctx: Context): ClaudeSubscriptionFace {
  const run = async (
    fn: () => Promise<{ ok: true; value: ClaudeSubscriptionState } | { ok: false; error: { code: string } }>,
  ): Promise<ClaudeSubscriptionView> => {
    try {
      const result = await fn()
      if (result.ok) return result.value
      return result.error.code === 'claude-subscription/timeout' ? { ...UNAVAILABLE, expired: true } : UNAVAILABLE
    } catch {
      return UNAVAILABLE
    }
  }
  return {
    status: () => run(() => ctx.remote.claudeSubscription.status()),
    signIn: () => run(() => ctx.remote.claudeSubscription.signIn()),
    cancel: () => run(() => ctx.remote.claudeSubscription.cancel()),
    signOut: () => run(() => ctx.remote.claudeSubscription.signOut()),
  }
}
