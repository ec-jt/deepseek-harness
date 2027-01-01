/** Simulate isolated-boot failures and a concurrent replacement without touching Applications. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { install } from './update-core.mjs'

function fixture(overrides = {}) {
  const files = { installed: 'old', pending: 'new' }
  const calls = []
  const ops = {
    verify: path => files[path],
    test: path => calls.push('test ' + path),
    quit: () => { calls.push('quit'); return true },
    exchange: () => {
      calls.push('exchange')
      const previous = files.installed
      files.installed = files.pending
      files.pending = previous
    },
    reopen: () => calls.push('reopen ' + files.installed),
    ...overrides,
  }
  const run = () => install({ target: 'installed', staged: 'pending', original: 'old' }, ops)
  return { run, files, calls }
}

test('test before quitting, retest before reopening, retain previous version', () => {
  const { run, files, calls } = fixture()
  assert.equal(run(), 'new')
  assert.deepEqual(calls, ['test pending', 'quit', 'exchange', 'test installed', 'reopen new'])
  assert.deepEqual(files, { installed: 'new', pending: 'old' })
})

test('a broken staged app cannot trigger quit or installation', () => {
  const { run, files, calls } = fixture({ test: () => { throw new Error('renderer failed') } })
  assert.throws(run, /renderer failed/)
  assert.equal(files.installed, 'old')
  assert.deepEqual(calls, [])
})

test('reject a concurrent update during preflight', () => {
  const { run, files, calls } = fixture({ test: () => { files.installed = 'another version' } })
  assert.throws(run, /changed/)
  assert.deepEqual(calls, [])
})

test('refuse to install after a cancelled quit or a changed candidate', () => {
  const cancelled = fixture({ quit: () => { throw new Error('quit declined') } })
  assert.throws(cancelled.run, /declined/)
  assert.equal(cancelled.files.installed, 'old')
  const changed = fixture({ quit: () => { changed.files.pending = 'other'; return true } })
  assert.throws(changed.run, /changed/)
  assert.equal(changed.files.installed, 'old')
  assert.equal(changed.calls.at(-1), 'reopen old')
})

test('failed post-install boot restores old bytes before reopening', () => {
  const { run, files, calls } = fixture({
    test: path => { if (path === 'installed') throw new Error('broken bundle') },
  })
  assert.throws(run, /Restored the previous app/)
  assert.equal(files.installed, 'old')
  assert.deepEqual(calls, ['quit', 'exchange', 'exchange', 'reopen old'])
})

test('a closed app stays closed and failed exchange leaves old app intact', () => {
  const app = fixture({ quit: () => false })
  assert.equal(app.run(), 'new')
  assert.ok(!app.calls.some(call => call.startsWith('reopen')))
  const failure = fixture({ exchange: () => { throw new Error('wrong volume') } })
  assert.throws(failure.run, /wrong volume/)
  assert.equal(failure.files.installed, 'old')
  assert.equal(failure.calls.at(-1), 'reopen old')
})

test('native swap and rollback preserve both app trees', { skip: process.platform !== 'darwin' }, t => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'harness-update-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const tool = join(root, 'exchange')
  execFileSync('/usr/bin/xcrun', ['swiftc', join(import.meta.dirname, 'exchange.swift'), '-o', tool])
  const paths = ['Current.app', 'Candidate.app'].map(name => {
    const dir = join(root, name)
    mkdirSync(join(dir, 'Contents'), { recursive: true })
    writeFileSync(join(dir, 'Contents/Info.plist'),
      '<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.deepseek.harness</string></dict></plist>')
    writeFileSync(join(dir, 'marker'), name)
    return dir
  })
  const names = () => paths.map(path => readFileSync(join(path, 'marker'), 'utf8'))
  assert.equal(execFileSync(tool, ['quit', ...paths], { encoding: 'utf8' }).trim(), 'closed')
  execFileSync(tool, ['exchange', ...paths])
  assert.deepEqual(names(), ['Candidate.app', 'Current.app'])
  execFileSync(tool, ['exchange', ...paths])
  assert.deepEqual(names(), ['Current.app', 'Candidate.app'])
})
