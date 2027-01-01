// @vitest-environment jsdom
/** The Computer Use permission shortcut surfaces only for a missing darwin permission, names the app, and never grants. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CuaSystemPermissionState } from '../src/access-types.ts'
import type { PermissionView } from '../src/client/controller.ts'
import { PermissionShortcut, type PermissionShortcutProps } from '../src/client/PermissionShortcut.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

/** A darwin permission report with the named helper app, varying the two grants. */
function darwin(accessibility: boolean, screenRecording: boolean, app?: string): CuaSystemPermissionState {
  return {
    platform: 'darwin',
    accessibility,
    screenRecording,
    helper: { pid: 9, path: '/native/helper' },
    parent: { pid: 8, path: '/host/node' },
    ...(app === undefined ? {} : { launchApplication: { name: app, path: `/Applications/${app}` } }),
  }
}

/** A full permission view with only the system grant state varied. */
function view(system: CuaSystemPermissionState | null, error: string | null = null): PermissionView {
  return {
    windowsProvider: { value: null, busy: false, error: null },
    systemInput: { value: { blocked: false, writable: true }, busy: false, error: null },
    previewAvailable: { value: false, busy: false, error: null },
    animationsAvailable: { value: false, busy: false, error: null },
    system: { value: system, busy: false, error },
    applications: { value: null, busy: false, error: null },
    icons: { value: {}, busy: false, error: null },
    busy: false, changing: false, toast: null,
  }
}

function propsFor(system: CuaSystemPermissionState | null, error: string | null = null): PermissionShortcutProps {
  const state = createSnapshotStore(view(system, error))
  return {
    useCuaPermissions: bindSnapshotSelector(state),
    t: makeTranslate(en),
    openDetails: vi.fn(),
    recheck: vi.fn(),
  }
}

describe('PermissionShortcut', () => {
  it('surfaces the banner, names the helper app, and wires the actions when a permission is missing', () => {
    const props = propsFor(darwin(false, true, 'DSH Computer Use.app'))
    render(<PermissionShortcut {...props} />)
    expect(screen.getByText(en.setupTitle)).toBeTruthy()
    expect(screen.getByText(en.shortcutBody)).toBeTruthy()
    expect(screen.getByText('DSH Computer Use.app')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.shortcutOpen }))
    expect(props.openDetails).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: en.shortcutRecheck }))
    expect(props.recheck).toHaveBeenCalledOnce()
  })

  it('stays hidden once both permissions are granted', () => {
    render(<PermissionShortcut {...propsFor(darwin(true, true, 'DSH Computer Use.app'))} />)
    expect(screen.queryByText(en.setupTitle)).toBeNull()
  })

  it('stays hidden when screen recording alone is missing', () => {
    render(<PermissionShortcut {...propsFor(darwin(true, false, 'DSH Computer Use.app'))} />)
    expect(screen.getByText(en.setupTitle)).toBeTruthy()
  })

  it('stays hidden while the permission query is uncertain, so it never false-alarms', () => {
    render(<PermissionShortcut {...propsFor(darwin(false, true, 'DSH Computer Use.app'), 'offline')} />)
    expect(screen.queryByText(en.setupTitle)).toBeNull()
    render(<PermissionShortcut {...propsFor(null, 'offline')} />)
    expect(screen.queryByText(en.setupTitle)).toBeNull()
  })

  it('stays hidden on a non-darwin Host', () => {
    const windows: CuaSystemPermissionState = {
      platform: 'windows', sessionLocked: null, captureAvailable: true, elevated: false, helper: { path: '/native/helper' },
    }
    render(<PermissionShortcut {...propsFor(windows)} />)
    expect(screen.queryByText(en.setupTitle)).toBeNull()
  })

  it('omits the app line when macOS cannot identify the responsible application', () => {
    render(<PermissionShortcut {...propsFor(darwin(false, true))} />)
    expect(screen.getByText(en.setupTitle)).toBeTruthy()
    expect(screen.queryByText(en.shortcutApp)).toBeNull()
  })

  it('dismisses locally without touching any permission', () => {
    const props = propsFor(darwin(false, true, 'DSH Computer Use.app'))
    render(<PermissionShortcut {...props} />)
    fireEvent.click(screen.getByRole('button', { name: en.close }))
    expect(screen.queryByText(en.setupTitle)).toBeNull()
    expect(props.openDetails).not.toHaveBeenCalled()
    expect(props.recheck).not.toHaveBeenCalled()
  })
})
