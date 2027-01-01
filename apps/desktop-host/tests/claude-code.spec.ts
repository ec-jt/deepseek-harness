import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { AttachmentId, type AttachmentStore } from '@deepseek-ai/dsh-attachment'
import LlmRuntime, { createAssistantMessage, createToolResultMessage, ReasoningEffortId, ToolCallId } from '@deepseek-ai/dsh-llm'
import { claudeCodeCommand, claudeCodeStatus } from '@deepseek-ai/dsh-native-command'
import { it, expect, vi, onTestFinished } from 'vitest'
import { startMessagesFixture } from '../../../packages/subagent/subagent-claude-code/tests/messages-fixture.ts'
import * as provider from '../src/claude-code.ts'

vi.mock('@deepseek-ai/dsh-native-command', () => ({
  claudeCodeStatus: vi.fn(),
  claudeCodeCommand: vi.fn(),
}))

async function collect<T>(stream: AsyncIterable<T>): Promise<T[]> {
  const chunks: T[] = []
  for await (const chunk of stream) chunks.push(chunk)
  return chunks
}

async function boot() {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await ctx.plugin(LlmRuntime)
  const plugin = ctx.plugin(provider)
  await plugin.await()
  return { ctx, plugin }
}

it('refreshes both primary choices and rejects direct use of an old selection on logout', async () => {
  const { ctx, plugin } = await boot()
  const status = vi.mocked(claudeCodeStatus)
  status.mockResolvedValue('signed-out')
  expect(await ctx.llm.listModels('claude-code')).toEqual([])
  status.mockResolvedValue('connected')
  expect((await ctx.llm.listModels('claude-code')).map(m => m.id)).toEqual(['opus', 'sonnet'])
  const call = await ctx.llm.prepareCall({ provider: 'claude-code', model: 'opus' })
  expect(call.config.model).toBe('opus')
  status.mockResolvedValue('signed-out')
  await expect(collect(call.stream({ ...call.config, messages: [] })))
    .resolves.toMatchObject([{ type: 'finish', reason: { kind: 'error', failure: { code: 'MISSING_CREDENTIAL' } } }])
  status.mockResolvedValue('unavailable')
  expect(await ctx.llm.listModels('claude-code')).toEqual([])
  await plugin.dispose()
  expect(ctx.llm.listProviders().some(p => p.id === 'claude-code')).toBe(false)
})

it('rejects unknown models before starting a CLI request', async () => {
  const { ctx } = await boot()
  vi.mocked(claudeCodeCommand).mockClear()
  await expect(ctx.llm.prepareCall({ provider: 'claude-code', model: 'invalid' }))
    .rejects.toMatchObject({ code: 'INVALID_REQUEST' })
  expect(claudeCodeCommand).not.toHaveBeenCalled()
})

async function withFixture(behavior: Parameters<typeof startMessagesFixture>[0]) {
  const cwd = await mkdtemp(join(tmpdir(), 'dsh-local-cli-'))
  onTestFinished(() => rm(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  const sdk = createRequire(createRequire(import.meta.url).resolve('@anthropic-ai/claude-agent-sdk'))
  const file = sdk.resolve(`@anthropic-ai/claude-agent-sdk-darwin-${process.arch}/claude`)
  const fixture = await startMessagesFixture(behavior)
  onTestFinished(() => fixture.close())
  vi.mocked(claudeCodeStatus).mockResolvedValue('connected')
  vi.mocked(claudeCodeCommand).mockReturnValue({
    file, cwd, env: {
      HOME: cwd, CLAUDE_CONFIG_DIR: join(cwd, 'test'), PATH: '/usr/bin:/bin',
      ANTHROPIC_API_KEY: 'fake-key-test-not-real', ANTHROPIC_BASE_URL: fixture.baseUrl,
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', ENABLE_TOOL_SEARCH: 'false',
      CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL: '1', DISABLE_AUTOUPDATER: '1',
    },
  })
  return fixture
}

it.skipIf(process.platform !== 'darwin')('discovers the available levels without sending a prompt and preserves provider default', async () => {
  const { ctx } = await boot()
  const fixture = await withFixture({ kind: 'complete', text: 'OK' })
  vi.mocked(claudeCodeCommand).mockClear()
  const models = await Promise.all(['opus', 'sonnet'].map(model => ctx.llm.resolveModelInfo('claude-code', model)))
  for (const model of models) {
    expect(model.reasoning?.efforts.map(level => level.id)).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
    const config = await ctx.llm.resolveCallConfig({ provider: 'claude-code', model: model.id })
    expect(config.reasoningEffort).toBeUndefined()
  }
  await expect(ctx.llm.prepareCall({ provider: 'claude-code', model: 'sonnet', reasoningEffort: ReasoningEffortId('off') }))
    .rejects.toMatchObject({ code: 'UNSUPPORTED_REASONING_EFFORT' })
  expect(claudeCodeCommand).toHaveBeenCalledOnce()
  expect(fixture.requests).toHaveLength(0)
}, 20_000)

it.skipIf(process.platform !== 'darwin').each(['opus', 'sonnet'])('uses the pinned CLI to route %s through a loopback fixture', async (model) => {
  const { ctx } = await boot()
  const toolName = 'mcp__harness__read'
  const fixture = await withFixture(model === 'opus' ? { kind: 'complete', text: 'TEST_OK' } :
    { kind: 'tool-use', toolName, input: { path: 'demo.txt' } })
  const previous = ToolCallId('previous-call')
  const effort = model === 'opus' ? 'max' : 'xhigh'
  const events = await collect(ctx.llm.stream({
    provider: 'claude-code', model, signal: AbortSignal.timeout(25_000),
    reasoningEffort: ReasoningEffortId(effort),
    messages: [
      createAssistantMessage({ source: { provider: 'qwen-local', model: 'qwen4' }, content: [
        { type: 'reasoning', text: 'private-reasoning' },
        { type: 'tool-call', id: previous, name: 'read', arguments: '{}' },
      ] }),
      createToolResultMessage({ callId: previous, isError: false, content: [{ type: 'text', text: 'previous-result' }] }),
      { role: 'user', content: [{ type: 'text', text: 'Reply to the current message' }] },
    ],
    tools: [{ name: 'read', description: 'Read a file', parameters: {
      type: 'object', properties: { path: { type: 'string' } }, required: ['path'],
    } }],
  }))
  expect(fixture.requests).toHaveLength(1)
  expect(fixture.requests[0]?.body.model).toContain(model)
  expect(fixture.requests[0]?.body.output_config).toMatchObject({ effort })
  expect(fixture.requests[0]?.body.thinking).toMatchObject({ type: 'adaptive' })
  const history = JSON.stringify(fixture.requests[0]?.body.messages)
  expect(history).toContain('previous-call')
  expect(history).toContain('previous-result')
  expect(history).not.toContain('private-reasoning')
  expect(fixture.requests[0]?.body.tools).toEqual([expect.objectContaining({ name: toolName })])
  expect(events.at(-1)).toMatchObject({ type: 'finish', reason: { kind: model === 'opus' ? 'stop' : 'tool-calls' } })
  expect(events.find(e => e.type === 'block-end')).toMatchObject({ block: model === 'opus'
    ? { type: 'text', text: 'TEST_OK' }
    : { type: 'tool-call', name: 'read', arguments: JSON.stringify({ path: 'demo.txt' }) } })
}, 30_000)

it.skipIf(process.platform !== 'darwin')('sends the actual screenshot preview and its native coordinate mapping through Claude Code', async () => {
  const { ctx } = await boot()
  const fixture = await withFixture({ kind: 'complete', text: 'IMAGE_OK' })
  // A synthetic 1px PNG stands in for a scaled preview. No user screenshot leaves the computer.
  const data = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
  const attachment = {
    attachmentId: AttachmentId(`sha256:${'a'.repeat(64)}`), mediaType: 'image/png' as const,
    bytes: data.length, width: 1, height: 1, coordinateSpace: { width: 2, height: 2 },
  }
  const readImageRequest = vi.fn(async () => ({ ...attachment, data }))
  ctx.provide('attachments', { readImageRequest } as unknown as AttachmentStore)
  const events = await collect(ctx.llm.stream({
    provider: 'claude-code', model: 'sonnet', signal: AbortSignal.timeout(25_000),
    messages: [{ role: 'user', content: [{ type: 'text', text: 'Inspect the preview' }, { type: 'image', attachment }] }],
  }))
  expect(events.at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'stop' } })
  expect(readImageRequest).toHaveBeenCalledOnce()
  const history = JSON.stringify(fixture.requests[0]?.body.messages)
  expect(history).toContain('image_resize_notice')
  expect(history).toContain(data.toString('base64'))
}, 30_000)

it.skipIf(process.platform !== 'darwin')('cancels an in-flight model call without retrying or switching providers', async () => {
  const { ctx } = await boot()
  const fixture = await withFixture({ kind: 'hold' })
  const controller = new AbortController()
  const request = collect(ctx.llm.stream({
    provider: 'claude-code', model: 'sonnet', signal: controller.signal,
    messages: [{ role: 'user', content: [{ type: 'text', text: 'test cancellation' }] }],
  }))
  await fixture.requestStarted
  controller.abort()
  expect((await request).at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'aborted' } })
  expect(fixture.requests).toHaveLength(1)
}, 20_000)
