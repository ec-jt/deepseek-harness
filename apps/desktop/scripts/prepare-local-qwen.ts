/** Remove build paths from the staged desktop dependencies before Electron computes ASAR hashes. */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Remove local paths from staged files before computing runtime integrity hashes.
 * @param root - Prepared desktop profile directory.
 */
export function prepareLocalDependencies(root: string): void {
  const modules = join(root, 'node_modules', '@deepseek-ai')
  const chunks = join(modules, 'dsh-experimental-inspector/lib/devtools/chunks')
  for (const name of readdirSync(chunks)) {
    if (!name.endsWith('.js')) continue
    const path = join(chunks, name)
    const code = readFileSync(path, 'utf8')
    const clean = code.replace(/^\/\/#region .*dsh-devtools:css:.*$/gmu, '//#region devtools CSS')
    if (clean !== code) {
      writeFileSync(path + '.clean', clean, { flag: 'wx' })
      renameSync(path + '.clean', path)
    }
  }
  const animator = join(modules, 'dsh-cua-animations/native/bin/darwin-arm64/dsh-cua-animator')
  execFileSync('/usr/bin/strip', ['-S', '-o', animator + '.clean', animator])
  execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', '--identifier', 'dsh-cua-animator', animator + '.clean'])
  renameSync(animator + '.clean', animator)
  const manifest = animator + '.json'
  const sha256 = createHash('sha256').update(readFileSync(animator)).digest('hex')
  writeFileSync(manifest + '.clean', JSON.stringify({ platform: 'darwin-arm64', sha256 }) + '\n', { flag: 'wx' })
  renameSync(manifest + '.clean', manifest)
}
