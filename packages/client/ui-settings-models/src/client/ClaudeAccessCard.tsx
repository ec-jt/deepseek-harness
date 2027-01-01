/**
 * The Claude subscription card in Settings → Models. It shows the redacted
 * official Claude Code subscription state and drives sign-in (the Host runs the
 * unmodified official CLI, which opens the browser for the user to approve),
 * cancel, and explicit disconnect. Credentials stay with the official CLI.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ClaudeSubscriptionFace, ClaudeSubscriptionView } from './claude-subscription.ts'
import type { en } from './locales.ts'
import styles from './ModelsSection.module.css'

/** Props of {@link ClaudeAccessCard}. */
export interface ClaudeAccessCardProps {
  /** Localized card title, e.g. "Claude". */
  title: string
  /** Section copy. */
  t: (key: keyof typeof en) => string
  /** The subscription face; absent disables the actions. */
  subscription?: ClaudeSubscriptionFace
}

/**
 * Render the Claude subscription card.
 * @param props - card title, copy, and the optional subscription face.
 * @returns the card; status refreshes on mount and after each action.
 */
export function ClaudeAccessCard(props: ClaudeAccessCardProps): ReactNode {
  const [state, setState] = useState<ClaudeSubscriptionView | undefined>()
  const [pending, setPending] = useState<'signIn' | 'signOut' | 'cancel'>()
  const request = useRef(0)

  useEffect(() => {
    const id = ++request.current
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = async (): Promise<void> => {
      if (id !== request.current || !props.subscription) return
      const next = await props.subscription.status()
      if (id !== request.current) return
      setState(next)
      // A user can reopen Settings while the original browser flow is still waiting.
      if (next.inFlight) timer = setTimeout(() => void refresh(), 2000)
    }
    void refresh()
    return () => { ++request.current; clearTimeout(timer) }
  }, [props.subscription])

  const act = useCallback(async (action: 'signIn' | 'cancel' | 'signOut'): Promise<void> => {
    if (!props.subscription || !state || (pending && action !== 'cancel')) return
    const id = ++request.current
    setPending(action)
    try {
      const next = await props.subscription[action]()
      if (request.current === id) setState(next)
    } finally {
      if (request.current === id) setPending(undefined)
    }
  }, [pending, props.subscription, state])

  const signIn = useCallback(() => { void act('signIn') }, [act])
  const signOut = useCallback(() => { void act('signOut') }, [act])
  const cancel = useCallback(() => { void act('cancel') }, [act])
  const signingIn = state?.inFlight === true || pending === 'signIn' || pending === 'cancel'
  const connected = state?.state === 'connected'
  const busy = signingIn || !state
  const statusClass = busy ? styles['subscriptionPending'] : connected ? styles['accountStatus'] : styles['credentialMissing']
  let statusText: string
  if (props.subscription === undefined || state === undefined) statusText = props.t('claudeSubscriptionLoading')
  else if (signingIn) statusText = props.t('claudeSubscriptionSigningIn')
  else if (connected) statusText = props.t('connectionSignedIn')
  else if (state.expired) statusText = props.t('claudeSubscriptionExpired')
  else if (state.state === 'unavailable') statusText = props.t('claudeSubscriptionUnavailable')
  else statusText = props.t('connectionSignedOut')

  return (
    <div className={styles['subscriptionDetails']} role="group" aria-label={props.title}>
      <div className={styles['rowHead']}>
        <span className={styles['rowIdentity']}>
          <span className={styles['rowName']}>{props.title}</span>
          <span className={statusClass} role="status">
            {busy ? <StateDot state="ongoing" size={13} /> : (
              <span
                className={`${styles['credentialDot']} ${connected ? styles['credentialDotConfigured'] : styles['credentialDotMissing']}`}
                aria-hidden="true"
              />
            )}
            {statusText}
          </span>
        </span>
        {props.subscription !== undefined && state !== undefined ? (
          <span className={styles['rowActions']}>
            <button
              type="button"
              className={styles['secondaryButton']}
              disabled={pending === 'cancel' || pending === 'signOut'}
              onClick={signingIn ? cancel : connected ? signOut : signIn}
            >
              {props.t(signingIn ? 'cancel' : connected ? 'claudeSubscriptionDisconnect' : 'connectionSignIn')}
            </button>
          </span>
        ) : null}
      </div>
      <p className={styles['advancedHint']}>{props.t('claudeAccessBody')}</p>
    </div>
  )
}
