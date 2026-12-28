/** Create the drag-to-Applications disk image from the verified Qwen app. */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, symlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'

const build = resolve(import.meta.dirname, '../.desktop-build')
const run = (bin, args) => execFileSync(bin, args, { stdio: 'inherit' })
const artifacts = join(build, 'targets/mac-arm64/unsigned-artifacts')
const app = join(artifacts, 'mac-arm64/DeepSeek Harness.app')
if (!existsSync(join(app, 'Contents/Resources/local-qwen/desktop.patch.yml'))) throw new Error('Local Qwen app missing')
run('/usr/bin/codesign', ['--verify', '--strict', app])
const image = mkdtempSync(join(build, 'qwen-image-'))
run('/usr/bin/ditto', ['--norsrc', '--noextattr', '--noacl', app, join(image, 'DeepSeek Harness.app')])
symlinkSync('/Applications', join(image, 'Applications'))
const dmg = join(artifacts, 'DeepSeek-Harness-Qwen-arm64-adhoc.dmg')
run('/usr/bin/hdiutil', ['create', '-ov', '-format', 'UDZO', '-fs', 'HFS+', '-volname', 'DeepSeek Harness Qwen', '-srcfolder', image, dmg])
run('/usr/bin/hdiutil', ['verify', dmg])
console.log('Disk image:', dmg)
