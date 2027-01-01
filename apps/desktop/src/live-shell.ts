/** Reload only when a complete Vite shell with new content has settled on disk. */
import { readFileSync, watchFile, unwatchFile } from 'node:fs'

/**
 * Read a complete index, tolerating Vite removing and replacing it during a rebuild.
 * @param path - Generated HTML file.
 * @returns Complete shell content if available.
 */
export function readLiveShell(path: string): string | undefined {
  let content: string
  try {
    content = readFileSync(path, 'utf8')
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
    throw error
  }
  return content.includes('</html>') ? content : undefined
}

/**
 * Vite writes content-hashed assets into the HTML. Dynamic UI plugins use their own hot reload channel.
 * @param path - Built index.html used by the desktop protocol.
 * @param reload - Refresh the current workspace window after a successful rebuild.
 * @returns Unsubscribe and cancel any pending refresh.
 */
export function watchLiveShell(path: string, reload: () => void): () => void {
  let previous = readLiveShell(path)
  let pending: NodeJS.Timeout | undefined
  const change = (): void => {
    clearTimeout(pending)
    pending = setTimeout(() => {
      const next = readLiveShell(path)
      if (next === undefined || next === previous) return
      previous = next
      reload()
    }, 300)
  }
  watchFile(path, { interval: 300, persistent: false }, change)
  return () => {
    unwatchFile(path, change)
    clearTimeout(pending)
  }
}
