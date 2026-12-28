import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { localQwenEnvironment, readLocalEndpoint } from '../src/local-qwen.ts'

describe('bundled Qwen environment', () => {
  it('defaults to loopback, accepts a local override and rejects malformed or external endpoints', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'desktop-local-'))
    const file = join(directory, 'endpoint.json')
    try {
      expect(await readLocalEndpoint(directory)).toEqual({ baseURL: 'http://127.0.0.1:8000/v1', model: 'qwen4' })
      const model = 'test-model'
      const baseURL = 'http://100.127.255.254:8080/v1'
      await writeFile(file, JSON.stringify({ baseURL, model }))
      expect(await readLocalEndpoint(directory)).toEqual({ baseURL, model })
      for (const url of ['https://example.com/v1', 'file:///v1', 'http://localhost/v2', 'http://100.128.0.1/v1',
        'http://test@localhost/v1', 'http://localhost/v1?x=1', 'http://127.0.0.1.evil.test/v1']) {
        await writeFile(file, JSON.stringify({ baseURL: url, model }))
        await expect(readLocalEndpoint(directory)).rejects.toThrow('endpoint.json')
      }
      for (const content of ['{', '{}', JSON.stringify({ baseURL, model: '' })]) {
        await writeFile(file, content)
        await expect(readLocalEndpoint(directory)).rejects.toThrow('endpoint.json')
      }
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
  it('uses the relocated helper and protects model and telemetry defaults from login shell settings', () => {
    const inherited = {
      DSH_HOME: '/local-profile', NO_PROXY: 'internal.test', no_proxy: 'second.test',
      DEEPSEEK_API_KEY: 'unused', DEEPSEEK_BASE_URL: 'https://invalid.example',
      DSH_TELEMETRY_OTLP_URL: 'https://invalid.example', DSH_TELEMETRY_MODE: 'PRODUCT',
      QWEN_LOCAL_API_KEY: 'unrelated',
    }
    const env = localQwenEnvironment(inherited, '/Moved App/Contents/Resources',
      { baseURL: 'http://100.127.255.254:8080/v1', model: 'test-model' })
    expect(env).toMatchObject({
      DSH_LOCAL_QWEN_MODEL: 'test-model', DSH_LOCAL_QWEN_URL: 'http://100.127.255.254:8080/v1',
      DSH_HOME: '/local-profile', DSH_TELEMETRY_MODE: 'DISABLED', OTEL_SDK_DISABLED: 'true',
      DSH_TELEMETRY_DISABLED: '1', DO_NOT_TRACK: '1', QWEN_LOCAL_API_KEY: 'local',
    })
    expect(env.DSH_LOCAL_MAC_HELPER?.replaceAll('\\', '/')).toBe(
      '/Moved App/Contents/Resources/local-qwen/DSH Computer Use Dev.app/Contents/MacOS/dsh-cua-native',
    )
    expect(env.NO_PROXY?.split(',')).toEqual(expect.arrayContaining(['internal.test', 'second.test', '100.127.255.254']))
    expect(env.no_proxy).toBe(env.NO_PROXY)
    expect(env.DEEPSEEK_API_KEY).toBeUndefined()
    expect(env.DEEPSEEK_BASE_URL).toBeUndefined()
    expect(env.DSH_TELEMETRY_OTLP_URL).toBeUndefined()
    expect(inherited.QWEN_LOCAL_API_KEY).toBe('unrelated')
  })
})
