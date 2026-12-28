/** Build an ad hoc Apple Silicon DMG without reading the user's model settings. */
import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'

if (process.platform !== 'darwin' || process.arch !== 'arm64') throw new Error('Run on Apple Silicon')
const desktop = resolve(import.meta.dirname, '..')
const repo = resolve(desktop, '../..')
const build = join(desktop, '.desktop-build')
const native = join(repo, 'packages/computer-use/cua-macos/native/.build/prepared/arm64')
mkdirSync(build, { recursive: true })
const stage = mkdtempSync(join(build, 'local-qwen-'))
const env = { ...process.env, DSH_LOCAL_QWEN_RESOURCES: stage, PYTHONDONTWRITEBYTECODE: '1' }
const run = (bin, args) => execFileSync(bin, args, { cwd: repo, env, stdio: 'inherit' })
for (const file of ['chain.mjs', 'permissions.mjs', 'native-chain.mjs', 'desktop.patch.yml']) {
  copyFileSync(join(import.meta.dirname, file), join(stage, file))
}
run('pnpm', ['run', 'build:native-cua'])
const selection = JSON.parse(readFileSync(join(native, 'selection.json'), 'utf8'))
if (selection.variant !== 'dev' || !/^[a-f0-9]{64}$/u.test(selection.generation)) throw new Error('Expected the local Mac helper')
const name = 'DSH Computer Use Dev.app'
const helper = join(stage, name)
cpSync(join(native, selection.generation, name), helper, { recursive: true, verbatimSymlinks: true })
run('/usr/bin/strip', ['-S', join(helper, 'Contents/MacOS/dsh-cua-native')])
run('/usr/bin/codesign', ['--force', '--sign', '-', '--options', 'runtime', '--timestamp=none', helper])
run('/usr/bin/codesign', ['--verify', '--strict', '--deep', helper])
console.log('Desktop resources:', stage)
try {
  run('pnpm', ['--dir', 'apps/desktop', 'run', 'package:mac:arm64:dir', '--unsigned'])
} finally {
  // Desktop packaging temporarily deselects the source helper.
  run('pnpm', ['run', 'build:native-cua'])
}
const artifacts = join(build, 'targets/mac-arm64/unsigned-artifacts')
const app = join(artifacts, 'mac-arm64/DeepSeek Harness.app')
run('/usr/bin/codesign', ['--verify', '--strict', app])
const image = mkdtempSync(join(build, 'qwen-image-'))
run('/usr/bin/ditto', ['--norsrc', '--noextattr', '--noacl', app, join(image, 'DeepSeek Harness.app')])
symlinkSync('/Applications', join(image, 'Applications'))
const dmg = join(artifacts, 'DeepSeek-Harness-Qwen-arm64-adhoc.dmg')
run('/usr/bin/hdiutil', ['create', '-ov', '-format', 'UDZO', '-fs', 'HFS+', '-volname', 'DeepSeek Harness Qwen', '-srcfolder', image, dmg])
run('/usr/bin/hdiutil', ['verify', dmg])
console.log('Disk image:', dmg)
