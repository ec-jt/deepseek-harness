import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it, expect, onTestFinished, vi } from 'vitest'
import { claudeCodeStatus, claudeEnvironment, probeClaudeCode } from '../src/claude-code.ts'

it('never takes the executable or model credentials from a regular web session', async () => {
  vi.stubEnv('DSH_DESKTOP_CLAUDE_CODE', '/not-a-cli')
  vi.stubEnv('ANTHROPIC_API_KEY', 'ambient')
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'ambient')
  vi.stubEnv('ANTHROPIC_BASE_URL', 'https://invalid.example')
  vi.stubEnv('CLAUDE_CODE_USE_BEDROCK', '1')
  vi.stubEnv('ELECTRON_RUN_AS_NODE', '1')
  vi.stubEnv('NODE_OPTIONS', '--version')
  onTestFinished(() => { vi.unstubAllEnvs() })
  const env = claudeEnvironment('/profile')
  expect(env.CLAUDE_CONFIG_DIR).toBe('/profile')
  expect(env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC).toBe('1')
  expect(Object.keys(env).filter(k => /^(ANTHROPIC|CLAUDE_CODE_(USE|OAUTH)|ELECTRON|NODE_)/.test(k))).toEqual([])
  expect(await claudeCodeStatus()).toBe('unavailable')
})

it.skipIf(process.platform === 'win32').each([
  ['{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty","email":"private@example.invalid"}', '0', 'connected'],
  ['{"loggedIn":true,"authMethod":"api_key","apiProvider":"firstParty"}', '0', 'signed-out'],
  ['{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"gateway"}', '0', 'signed-out'],
  ['{"loggedIn":false}', '1', 'signed-out'],
  ['{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty"}', '1', 'unavailable'],
  ['invalid', '0', 'unavailable'],
])('checks the CLI exit status and first-party method for case %#', async (response, code, expected) => {
  const cwd = await mkdtemp(join(tmpdir(), 'dsh-claude-status-'))
  onTestFinished(() => rm(cwd, { recursive: true, force: true }))
  const file = join(cwd, 'cli')
  await writeFile(file, '#!/bin/sh\n[ "$1" = --setting-sources ] && [ "$2" = "" ] && [ "$3 $4 $5" = "auth status --json" ] || exit 2\necho "$RESULT"\nexit "$STATUS"\n', { mode: 0o700 })
  expect(await probeClaudeCode({ cwd, file, env: { RESULT: response, STATUS: code } })).toBe(expected)
})
