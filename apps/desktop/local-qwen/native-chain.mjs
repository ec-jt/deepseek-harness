/** Add ordered native actions to the existing CUA sandbox and consent flow. */
export const name = 'desktop-native-chain'
export const inject = ['cuaPrograms', 'systemPrompt', 'tools']
const guidance = [
  'For macOS computer use, follow the computer-use instructions and work in cua_run_code.',
  'The global cua also supports await cua.checkPermissions() and await cua.chain(win, actions, app).',
  'Pass the approved application and its specific window. For this app select its own process with cua.getApp(String(DESKTOP_PID)).',
  'Batches with typing or key presses bring the selected Harness window forward. Keep the click, wait and typing in the same batch.',
  'Inspect a window screenshot before choosing coordinates. Use 1–16 ordered actions. Use the observed x and y values in a batch like this.',
  'var result = await cua.chain(win, [{type:"click",x,y},{type:"wait",ms:500},{type:"screenshot"}], app)',
  'inspect({...result,image:undefined})\nif (result.image) inspect(result.image)',
  'Choose actual coordinates from the current screenshot. For text fields click inside the placeholder away from icons, wait for focus, then use {type:"type",text:"..."} and check the next screenshot.',
  'A screenshot must be last. Stop on failure and recheck the window. Never enter secrets or grant permissions. If blocked, direct the user to Plugins → Computer use.',
].join('\n')

export function apply(ctx) {
  const help = guidance.replace('DESKTOP_PID', String(process.ppid))
  const tool = {
    name: 'desktop_chain_help', description: 'Read the native macOS action batch instructions.',
    parameters: {type:'object', properties:{}, additionalProperties:false},
    output: {schema:{type:'object', additionalProperties:true}, render:(_,value)=>[{type:'text',text:value.usage}]},
    execute: async () => ({usage:help}),
  }
  const url = new URL('./chain.mjs',import.meta.url).href
  const initializer = '(await import('+JSON.stringify(url)+')).installNativeChain(globalThis.cua, {focusHarness:true});'
  ctx.effect(() => ctx.cuaPrograms.registerExtension({tool, initializer}))
  ctx.effect(() => ctx.systemPrompt.section({
    name: 'desktop:native-chain', retirement: 'The macOS chained actions extension is no longer active.',
    order: ctx.systemPrompt.getSectionOrder('TOOL_COMPUTER_USE') + 1,
    interpolate: false,
    text: ({agent,scope}) => ctx.tools.get('cua_run_code',agent ?? scope) ? help : '',
  }))
}
