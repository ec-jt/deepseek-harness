/** Live development only refreshes complete shells and uses the selected Mac development helper. */
import { mkdirSync, mkdtempSync, rmSync, unwatchFile, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { liveHelper } from '../scripts/live-development.ts'
import { watchLiveShell } from '../src/live-shell.ts'

const watch = vi.hoisted(() => vi.fn<(path: string, options: object, notify: () => void) => void>())
vi.mock('node:fs', async original => ({
  ...await original<typeof import('node:fs')>(),
  watchFile: watch, unwatchFile: vi.fn(),
}))

function directory(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-live-dev-'))
  onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  return root
}

it('ignores transient writes and unchanged output, coalesces refreshes and cancels on quit', () => {
  vi.useFakeTimers()
  onTestFinished(() => { vi.useRealTimers() })
  const path = join(directory(), 'index.html')
  const write = (html: string): void => { writeFileSync(path, html) }
  write('<html>first</html>')
  const refresh = vi.fn()
  const dispose = watchLiveShell(path, refresh)
  const notify = watch.mock.calls[0]?.[2]
  if (!notify) throw new Error('Missing shell watcher')
  for (const content of [undefined, '<html>', '<html>first</html>']) {
    if (content === undefined) rmSync(path)
    else write(content)
    notify()
    vi.runAllTimers()
  }
  expect(refresh).not.toHaveBeenCalled()
  write('<html>second</html>')
  notify()
  notify()
  vi.runAllTimers()
  notify()
  vi.runAllTimers()
  expect(refresh).toHaveBeenCalledTimes(1)
  write('<html>third</html>')
  notify()
  dispose()
  vi.runAllTimers()
  expect(unwatchFile).toHaveBeenCalledWith(path, notify)
  expect(refresh).toHaveBeenCalledTimes(1)
})

it('requires the development variant and an existing executable in the selected generation', () => {
  const root = directory()
  const select = (variant: string, generation: string): void => {
    writeFileSync(join(root, 'selection.json'), JSON.stringify({ variant, generation }))
  }
  const generation = 'a'.repeat(64)
  select('release', generation)
  expect(() => liveHelper(root)).toThrow('No Mac development helper')
  select('dev', '../outside')
  expect(() => liveHelper(root)).toThrow('No Mac development helper')
  select('dev', generation)
  expect(() => liveHelper(root)).toThrow('helper missing')
  const dir = join(root, generation, 'DSH Computer Use Dev.app', 'Contents', 'MacOS')
  mkdirSync(dir, { recursive: true })
  const binary = join(dir, 'dsh-cua-native')
  writeFileSync(binary, '')
  expect(liveHelper(root)).toBe(binary)
})
