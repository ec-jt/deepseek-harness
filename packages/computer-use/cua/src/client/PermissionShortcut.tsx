/**
 * The Computer Use permission shortcut: a frame-wide banner surfaced when the
 * helper reports missing Accessibility or Screen Recording permission. It names
 * the app macOS asks you to approve, opens the existing Computer Use permission
 * page (which guides the grant and polls), and offers a Recheck that re-reads
 * permissions. Harness never grants a permission itself; every grant stays with
 * the human. Reuses the permission page's guidance rather than reinventing it.
 */
import { useCallback, useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { PermissionFace, PermissionView } from './controller.ts'
import type { NS } from './locales.ts'
import css from './PermissionPanel.module.css'

/** The injected face: the permission projection plus the open and recheck actions. */
export interface PermissionShortcutFace {
  readonly hooks: PermissionFace['hooks']
  /** Open the Computer Use permission page (the plugin details). */
  readonly openDetails: () => void
  /** Re-read the current permission state. */
  readonly recheck: () => void
}

/** Component props: the bound permission projection, the actions, and localized copy. */
export type PermissionShortcutProps = InjectFace<PermissionShortcutFace> & PropsLocale<typeof NS>

/** Whether the helper observed a missing macOS permission for a darwin Host. */
function missingPermission(view: PermissionView): boolean {
  const system = view.system
  return system.value !== null && system.value.platform === 'darwin' && system.error === null
    && (system.value.accessibility === false || system.value.screenRecording === false)
}

/**
 * Render the permission shortcut banner, or nothing when permissions are present,
 * uncertain, not macOS, or dismissed.
 * @param props - the bound permission projection, copy, and open/recheck actions.
 * @returns the banner when a darwin permission is missing, else null.
 */
export function PermissionShortcut(props: PermissionShortcutProps): ReactNode {
  const view = props.useCuaPermissions(value => value)
  const [dismissed, setDismissed] = useState(false)
  const dismiss = useCallback(() => setDismissed(true), [])
  if (dismissed || !missingPermission(view)) return null
  const system = view.system.value
  const application = system !== null && system.platform === 'darwin' ? system.launchApplication?.name : undefined
  return (
    <div className={css['notice']} role="status" data-cua-permission-shortcut>
      <div className={css['noticeMain']}>
        <strong>{props.t('setupTitle')}</strong>
        <p>{props.t('shortcutBody')}</p>
        {application !== undefined ? <p>{props.t('shortcutApp')} <strong data-cua-app-name>{application}</strong></p> : null}
      </div>
      <div className={css['permissionAction']}>
        <Button size="sm" variant="outline" onClick={props.recheck}>{props.t('shortcutRecheck')}</Button>
        <Button size="sm" variant="primary" onClick={props.openDetails}>{props.t('shortcutOpen')}</Button>
        <Button size="sm" variant="ghost" onClick={dismiss}>{props.t('close')}</Button>
      </div>
    </div>
  )
}
