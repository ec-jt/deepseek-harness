/** Settings for the opt-in Mac desktop build. */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isIPv4 } from 'node:net'

interface LocalEndpoint {
  baseURL: string
  model: string
}

function allowedHost(host: string): boolean {
  if (host === 'localhost' || host === '[::1]') return true
  if (!isIPv4(host)) return false
  const [first, second] = host.split('.').map(Number)
  return first === 127 || (first === 100 && second !== undefined && second >= 64 && second <= 127)
}

/**
 * Read local settings once per launch. A malformed file stops startup.
 * @param directory - Isolated Desktop profile home.
 * @returns The loopback default or the configured local or tailnet endpoint.
 */
export async function readLocalEndpoint(directory: string): Promise<LocalEndpoint> {
  const path = join(directory, 'endpoint.json')
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return { baseURL: 'http://127.0.0.1:8000/v1', model: 'qwen4' }
    }
    throw error
  }
  const invalid = new Error('Check endpoint.json. Set baseURL to an HTTP(S) loopback or tailnet IP ending in /v1 and model to a model ID.')
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch (error) {
    if (error instanceof SyntaxError) throw invalid
    throw error
  }
  if (!value || typeof value !== 'object' || !('baseURL' in value) || typeof value.baseURL !== 'string'
    || !('model' in value) || typeof value.model !== 'string' || !/^[a-zA-Z0-9_.:/-]{1,200}$/u.test(value.model)) throw invalid
  const url = URL.parse(value.baseURL)
  if (!url || !['http:', 'https:'].includes(url.protocol) || !allowedHost(url.hostname)
    || url.username || url.password || url.search || url.hash || !/^\/v1\/?$/u.test(url.pathname)) throw invalid
  return { baseURL: url.origin + '/v1', model: value.model }
}

/**
 * Apply the local desktop defaults after reading the login shell.
 * @param inherited - Shell environment with the launcher's isolated DSH_HOME.
 * @param resources - Current app's Contents/Resources directory, including after a move.
 * @param endpoint - Validated model configuration for this user.
 * @returns Host environment with telemetry disabled and the bundled helper selected.
 */
export function localQwenEnvironment(inherited: NodeJS.ProcessEnv, resources: string, endpoint: LocalEndpoint): NodeJS.ProcessEnv {
  const bypass = ['localhost', '127.0.0.1', '::1', new URL(endpoint.baseURL).hostname,
    inherited.NO_PROXY, inherited.no_proxy].filter(Boolean).join(',')
  const env: NodeJS.ProcessEnv = {
    ...inherited,
    DSH_TELEMETRY_DISABLED: '1', DSH_TELEMETRY_MODE: 'DISABLED', OTEL_SDK_DISABLED: 'true', DO_NOT_TRACK: '1',
    DSH_LOCAL_QWEN_URL: endpoint.baseURL, DSH_LOCAL_QWEN_MODEL: endpoint.model,
    QWEN_LOCAL_API_KEY: 'local', NO_PROXY: bypass, no_proxy: bypass,
    DSH_LOCAL_MAC_HELPER: join(resources, 'local-qwen', 'DSH Computer Use Dev.app', 'Contents', 'MacOS', 'dsh-cua-native'),
  }
  for (const name of ['DEEPSEEK_API_KEY', 'DEEPSEEK_BASE_URL', 'DSH_TELEMETRY_OTLP_URL', 'DSH_PRODUCT_ANALYTICS_OTLP_URL',
    'DSH_SESSION_LOG_ALLOW_CUSTOM_ENDPOINTS']) delete env[name]
  return env
}
