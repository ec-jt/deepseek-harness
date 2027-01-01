/**
 * The ChatGPT subscription · Codex connection card in Settings → Models. It shows
 * the saved sign-in status, the running attempt's secret-free notice with its
 * verification page and code, and the sign-in / cancel / sign-out actions. Every
 * label is locale-owned; the notice text is Host data rendered verbatim.
 */

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { Button, Modal, StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { CodexAccount } from '@deepseek-ai/dsh-api-settings-controller/types'
import type { ProviderConnectionFace } from './provider-connection.ts'
import type { en } from './locales.ts'
import styles from './ModelsSection.module.css'

/** Props of {@link ProviderConnectionCard}. */
export interface ProviderConnectionCardProps {
  /** The connection controller face: observable state plus the three actions. */
  connection: ProviderConnectionFace
  /** An explicit key override reserves its own slot and editor. */
  primaryAvailable?: boolean
  secondaryAvailable?: boolean
  /** Localized connection title, e.g. "ChatGPT subscription · Codex". */
  title: string
  /** Section copy. */
  t: (key: keyof typeof en) => string
}

/** The localized reason a failed attempt ended, by the Host's stable code. */
function failureText(failure: string | undefined, t: ProviderConnectionCardProps['t']): string {
  return failure === 'not-committed' ? t('connectionFailedNotCommitted') : t('connectionFailed')
}

/** Keep the confirmation local to a connected card so a disconnect closes it. */
function SignOutAction({ connection, account, label, pending, t }: Pick<ProviderConnectionCardProps, 'connection' | 't'> & {
  account: CodexAccount
  label: string
  pending: boolean
}): ReactNode {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const confirm = useCallback(() => {
    close()
    void connection.signOut(account)
  }, [account, close, connection])
  return (
    <>
      <button type="button" className={styles['dangerButton']} disabled={pending} onClick={() => setOpen(true)}>
        {t('connectionSignOut')}
      </button>
      <Modal
        open={open}
        onClose={close}
        title={t('connectionConfirmSignOut')}
        closeLabel={t('close')}
        description={label + ' · ' + t('connectionSignOutDetail')}
        className={styles['deleteDialog'] as string}
        footer={(
          <>
            <Button variant="outline" data-modal-autofocus onClick={close}>{t('cancel')}</Button>
            <Button variant="outline" className={styles['deleteConfirm']} disabled={pending} onClick={confirm}>
              {t('connectionSignOut')}
            </Button>
          </>
        )}
      />
    </>
  )
}

/**
 * Edit one account's custom display label. The label overrides the account's email
 * on the card; clearing it falls back to the email. Saving writes through the
 * connection controller, which persists it on the account's profile.
 */
function LabelEditor({ connection, account, current, pending, t }: Pick<ProviderConnectionCardProps, 'connection' | 't'> & {
  account: CodexAccount
  current: string | undefined
  pending: boolean
}): ReactNode {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(current ?? '')
  const openEditor = (): void => { setDraft(current ?? ''); setOpen(true) }
  const close = useCallback(() => setOpen(false), [])
  const save = useCallback(() => {
    close()
    void connection.setLabel(account, draft)
  }, [account, close, connection, draft])
  return (
    <>
      <button type="button" className={styles['secondaryButton']} disabled={pending} onClick={openEditor}>
        {t('connectionEditLabel')}
      </button>
      <Modal
        open={open}
        onClose={close}
        title={t('connectionEditLabel')}
        closeLabel={t('close')}
        description={t('connectionLabelHint')}
        className={styles['deleteDialog'] as string}
        footer={(
          <>
            <Button variant="outline" data-modal-autofocus onClick={close}>{t('cancel')}</Button>
            <Button variant="outline" className={styles['deleteConfirm']} disabled={pending} onClick={save}>
              {t('connectionSaveLabel')}
            </Button>
          </>
        )}
      >
        <input
          className={styles['input']}
          type="text"
          value={draft}
          aria-label={t('connectionLabelInput')}
          maxLength={64}
          onChange={event => setDraft(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); save() } }}
        />
      </Modal>
    </>
  )
}

/**
 * Render the ChatGPT subscription connection card.
 * @param props - the connection face, its title and the section copy.
 * @returns the connection card.
 */
export function ProviderConnectionCard({
  connection, title, t, primaryAvailable = true, secondaryAvailable = true,
}: ProviderConnectionCardProps): ReactNode {
  const state = useSyncExternalStore(
    listener => connection.state.subscribe(listener),
    () => connection.state.getSnapshot(),
  )
  // Begin following the Host stream while the card is mounted; the plugin owns teardown.
  useEffect(() => { connection.observe() }, [connection])

  if (state.linked === false) {
    return (
      <div className={styles['rowHead']}>
        <span className={styles['rowName']}>{title}</span>
        <span className={styles['notice']} role="status">{t('connectionUnavailable')}</span>
      </div>
    )
  }

  const view = state.view
  const notice = view?.notice
  const accounts: CodexAccount[] = []
  let next: CodexAccount | undefined
  if (primaryAvailable && view?.configured) accounts.push('openai-codex')
  else if (primaryAvailable) next = 'openai-codex'
  if (secondaryAvailable && view?.secondaryConfigured) accounts.push('openai-codex-2')
  else if (secondaryAvailable && !next) next = 'openai-codex-2'
  const signedIn = accounts.length > 0
  const connecting = view?.inFlight === true
  const settled = view?.outcome

  let statusText: string
  if (view === undefined) statusText = t('connectionLoading')
  else if (connecting) statusText = t('connectionSigningIn')
  else if (signedIn) statusText = t('connectionSignedIn')
  else statusText = t('connectionSignedOut')

  return (
    <>
      <div className={styles['rowHead']}>
        <span className={styles['rowIdentity']}>
          <span className={styles['rowName']}>{title}</span>
          {view === undefined || connecting
            ? (
              <span className={styles['accountStatus']}>
                <StateDot state="ongoing" size={13} />
                {statusText}
              </span>
            )
            : signedIn
              ? (
                <span className={styles['accountStatus']}>
                  <span className={`${styles['credentialDot']} ${styles['credentialDotConfigured']}`} aria-hidden="true" />
                  {statusText}
                </span>
              )
              : (
                <span className={styles['credentialMissing']}>
                  <span className={`${styles['credentialDot']} ${styles['credentialDotMissing']}`} aria-hidden="true" />
                  {statusText}
                </span>
              )}
        </span>
        <span className={styles['rowActions']}>
          {connecting
            ? (
              <button
                type="button"
                className={styles['secondaryButton']}
                disabled={state.pending}
                onClick={() => { void connection.cancel() }}
              >
                {t('cancel')}
              </button>
            )
            : next !== undefined && (
              <button
                type="button"
                className={styles['secondaryButton']}
                disabled={view === undefined || state.pending}
                onClick={() => { if (next !== undefined) void connection.begin(next) }}
              >
                {signedIn ? t('connectionAdd') : t('connectionSignIn')}
              </button>
            )}
        </span>
      </div>
      {accounts.map((account) => {
        const identity = view?.identities?.[account]
        const fallback = t('connectionAccount').replace('{number}', account === 'openai-codex' ? '1' : '2')
        // The custom label overrides the email, which overrides the generic name; the route id stays the tag.
        const primary = identity?.label ?? identity?.email ?? fallback
        return (
          <div key={account} role="group" aria-label={primary} className={styles['subscriptionRow']}>
            <span className={styles['rowIdentity']}>
              <span className={styles['rowName']}>{primary}</span>
              <span className={styles['rowTag']}>{account}</span>
            </span>
            {!connecting && (
              <span className={styles['rowActions']}>
                <LabelEditor connection={connection} account={account} current={identity?.label} pending={state.pending} t={t} />
                <SignOutAction connection={connection} account={account} label={primary} pending={state.pending} t={t} />
              </span>
            )}
          </div>
        )
      })}
      {signedIn && connecting && <p className={styles['advancedHint']}>{t('connectionOtherBrowser')}</p>}
      {notice !== undefined
        ? (
          <div className={styles['notice']}>
            <p>{notice.message}</p>
            {notice.url === undefined
              ? null
              : (
                <p>
                  <a href={notice.url} target="_blank" rel="noreferrer">{t('connectionOpenPage')}</a>
                </p>
              )}
            {notice.code === undefined
              ? null
              : <p>{t('connectionEnterCode')} <code>{notice.code}</code></p>}
          </div>
        )
        : null}
      {state.failure === undefined
        ? null
        : <p className={styles['error']} role="alert">{state.failure}</p>}
      {settled === 'failed' && view !== undefined
        ? <p className={styles['error']} role="alert">{failureText(view.failure, t)}</p>
        : null}
      {settled === 'cancelled'
        ? <p className={styles['advancedHint']} role="status">{t('connectionCancelled')}</p>
        : null}
    </>
  )
}
