/** Add ordered native actions to the existing CUA sandbox and consent flow. */
export const name = 'desktop-native-chain'
export const inject = ['cuaPrograms', 'systemPrompt', 'tools']
const guidance = [
  'For macOS computer use, follow the computer-use instructions and work in cua_run_code.',
  'The global cua also supports await cua.checkPermissions() and await cua.chain(win, actions, app).',
  'Pass the approved application and its specific window. For this app select its own process with cua.getApp(String(DESKTOP_PID)).',
  'Work at the selected window’s current depth. Do not activate or raise an app before a chain. Never request system input just because a window is covered.',
  'Begin with a snapshot and screenshot. Prefer a fresh accessibility element ID for named controls. If the window tree is still loading, wait briefly and inspect again.',
  'In a chain, a Mac click with element invokes its default accessibility action directly. Use 1–16 ordered actions. For an observed button ID held in element, use',
  'var result = await cua.chain(win, [{type:"click",element},{type:"wait",ms:500},{type:"snapshot"},{type:"screenshot"}], app)',
  'inspect({...result,image:undefined})\nif (result.image) inspect(result.image)',
  'Check the resulting state. Dispatch alone does not prove success. For pointer-only targets use x,y in the latest screenshot’s actual pixels. Verify the intended field has focus before typing.',
  'If an action specifically requires foreground focus, try a native accessibility action first. Only if that cannot work, activate the authorized app once and inspect a fresh screenshot before continuing. Do not replay a dispatched action, steal focus during user input, or activate on stale frames alone.',
  'A screenshot must be last. Stop on failure and recheck the window. Never enter secrets or grant permissions. If blocked, direct the user to Plugins → Computer use.',
].join('\n')

export function apply(ctx) {
  const live = process.env.DSH_DESKTOP_LIVE_HELPER ? [
    'Harness Dev is running from the local checkout. UI plugins in packages/client hot reload after a successful build.',
    'For requested UI work, inspect the source and current window, make a focused change, wait for the rebuild and check the new screenshot.',
    'Test the changed interaction in this same window using chained actions. Recheck the result before reporting success.',
    'If a screenshot is stale, compare with a fresh native snapshot. Stop if the target cannot be verified.',
    'The web shell in apps/web refreshes this window. Changes to the desktop main process, preload or Host need a restart.',
    'Do not start a second build, watcher, app or packaging command in the live checkout. Keep the user’s other edits intact.',
  ] : []
  const options = {backgroundOnly:!!process.env.DSH_DESKTOP_LIVE_HELPER && process.env.DSH_DESKTOP_LIVE_BACKGROUND==='1'}
  if (options.backgroundOnly) live.push('Unattended test. Never activate, raise or type into an app. Report any action that requires foreground access.')
  const help = [guidance.replace('DESKTOP_PID', String(process.ppid)), ...live].join('\n')
  const tool = {
    name: 'desktop_chain_help', description: 'Read the native macOS action batch instructions.',
    parameters: {type:'object', properties:{}, additionalProperties:false},
    output: {schema:{type:'object', additionalProperties:true}, render:(_,value)=>[{type:'text',text:value.usage}]},
    execute: async () => ({usage:help}),
  }
  const url = new URL('./chain.mjs',import.meta.url).href
  const initializer = '(await import('+JSON.stringify(url)+')).installNativeChain(globalThis.cua, '+JSON.stringify(options)+');'
  ctx.effect(() => ctx.cuaPrograms.registerExtension({tool, initializer}))
  ctx.effect(() => ctx.systemPrompt.section({
    name: 'desktop:native-chain', retirement: 'The macOS chained actions extension is no longer active.',
    order: ctx.systemPrompt.getSectionOrder('TOOL_COMPUTER_USE') + 1,
    interpolate: false,
    text: ({agent,scope}) => ctx.tools.get('cua_run_code',agent ?? scope) ? help : '',
  }))
}
