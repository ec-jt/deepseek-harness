/** A short, non-retrying action batch. Validate all inputs before dispatching the first action. */
import { assessAccess } from './permissions.mjs'
const operations = ['snapshot', 'click', 'double_click', 'move', 'drag', 'type', 'press', 'scroll', 'wait', 'verify', 'screenshot']
const integer = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi
const point = (x,y) => integer(x,0,32767) && integer(y,0,32767)
export const instructions = 'Use 1–16 ordered actions. A failure stops the batch without undoing earlier input. snapshot reads state. click/double_click/move take x,y or an element string (native AX id, browser CSS selector). drag takes x,y,toX,toY. type takes text at focus. press takes key and optional modifiers array. scroll takes x,y,lines (positive down). wait takes ms (0–3000). verify takes literal text to find. screenshot must come last. Recheck state before retrying. Never type passwords or accept permission prompts.'
export const schema = {
  type: 'array', minItems: 1, maxItems: 16,
  items: { type: 'object', additionalProperties: false, required: ['type'], properties: {
    type: { type: 'string', enum: operations }, x: {type:'integer'}, y: {type:'integer'}, toX: {type:'integer'}, toY: {type:'integer'},
    text: {type:'string'}, element: {type:'string'}, key: {type:'string'}, modifiers: {type:'array',items:{type:'string'}},
    lines: {type:'integer'}, ms: {type:'integer'},
  } },
}
export function validate(actions) {
  if (!Array.isArray(actions) || !integer(actions.length,1,16)) throw Error('Expected 1–16 actions.')
  let delay = 0
  for (const [i, a] of actions.entries()) {
    const fail = () => { throw Error('Invalid action ' + (i+1) + '. ' + instructions) }
    if (!a || !operations.includes(a.type) || Object.keys(a).some(k=>!Object.hasOwn(schema.items.properties,k))) fail()
    const at = point(a.x,a.y)
    if (a.element !== undefined && (typeof a.element !== 'string' || !a.element || a.element.length > 500 || a.x !== undefined || a.y !== undefined)) fail()
    if (['move','click','double_click'].includes(a.type) && !at && !a.element) fail()
    if (a.type==='drag' && !(at && point(a.toX,a.toY))) fail()
    if (a.type==='scroll' && !(at && integer(a.lines,-10,10) && a.lines)) fail()
    if (a.type==='wait' && (!integer(a.ms,0,3000) || (delay+=a.ms)>6000)) fail()
    if (['type','verify'].includes(a.type) && (typeof a.text!=='string' || !a.text.length || a.text.length>4000)) fail()
    if (a.type==='press' && (typeof a.key!=='string' || !/^[A-Za-z0-9_]{1,24}$/.test(a.key)
      || (a.modifiers!==undefined && (!Array.isArray(a.modifiers) || a.modifiers.length>4 || !a.modifiers.every(m=>/^(Control|Ctrl|Meta|Command|Shift|Alt|Option|Win|Cmd)$/i.test(m)))))) fail()
    if (a.type==='screenshot' && i!==actions.length-1) fail()
  }
}

export async function chain(driver, actions, signal) {
  validate(actions)
  signal?.throwIfAborted()
  if (driver.validate) {
    try { await driver.validate(actions) }
    catch (error) {
      signal?.throwIfAborted()
      return {ok:false, completed:0, phase:'preflight', failure:String(error.message).slice(0,300)}
    }
  }
  const result = { ok: true, completed: 0 }
  for (const a of actions) {
    try {
      signal?.throwIfAborted()
      if (a.type === 'wait') await new Promise(resolve=>setTimeout(resolve,a.ms))
      else if (a.type === 'snapshot') result.state = (await driver.snapshot()).slice(0,12000)
      else if (a.type === 'verify') {
        if (!(await driver.snapshot()).includes(a.text)) throw Error('Expected text absent. Inspect state before continuing.')
      } else if (a.type === 'screenshot') result.image = await driver.screenshot()
      else if ((await driver.act(a))?.dispatched === false) throw Error('Input was not dispatched.')
      result.completed++
    } catch (error) {
      signal?.throwIfAborted()
      result.ok = false
      result.stoppedAt = result.completed+1
      result.failure = String(error.message).split('\n')[0].slice(0,200)
      break
    }
  }
  return result
}

// Install inside the program runtime. Ask the real provider again for every call, including retries.
export function installNativeChain(cua, {backgroundOnly = false} = {}) {
  cua.checkPermissions = async actions => {
    if (actions !== undefined) validate(actions)
    return assessAccess(await cua.getCapabilities(), actions)
  }
  cua.chain = async (win, actions, keyboard = win) => {
    if (!win?.windowId) throw Error('Select an explicit cua window first.')
    validate(actions)
    // Do not dispatch an array mutated by the caller while the permission query is pending.
    const batch = structuredClone(actions)
    let access
    try { access = await cua.checkPermissions(batch) }
    catch (error) {
      if (error.name==='AbortError') throw error
      return {ok:false, completed:0, phase:'preflight', failure:'Cannot verify desktop access. Check Plugins → Computer use. '+String(error.message).split('\n')[0].slice(0,170)}
    }
    if (!access.ready) return {ok:false, completed:0, phase:'preflight', failure:access.guidance, access}
    const keyboardTarget = keyboard===win ? 'windows' : 'macos'
    const keys = batch.some(a=>a.type==='type'||a.type==='press')
    if (access.platform!==keyboardTarget && keys) {
      return {ok:false, completed:0, phase:'preflight', failure:access.platform==='macos'
        ? 'Pass the approved Mac application as the third argument to cua.chain for keyboard input.'
        : 'Use the selected Windows window for keyboard input. Omit the third argument to cua.chain.'}
    }
    if (access.platform==='macos' && keys) {
      if (backgroundOnly) return {ok:false, completed:0, phase:'preflight',
        failure:'Keyboard input is disabled for unattended background tests. Use window actions or accessibility.'}
      try {
        // macOS keyboard input is addressed to the app. Never activate it to resolve
        // ambiguity: reject the entire batch before sending even its first click.
        const visible = (await keyboard.getWindows()).filter(w=>w.isOnScreen)
        const target = visible.find(w=>w.windowId===win.windowId)
        if (!target) throw Error('The app does not own the selected visible window.')
        if (target.appName==='Harness Dev' || target.appName==='DeepSeek Harness') {
          const front = visible.find(w=>w===target || !isTitleBarAccessory(w.bounds,target.bounds))
          if (front!==target) throw Error('Another Harness window is in front. Recheck the target.')
        }
      } catch (error) {
        if (error.name==='AbortError') throw error
        return {ok:false,completed:0,phase:'preflight',failure:String(error.message).split('\n')[0].slice(0,240)}
      }
    }
    return nativeChain(win, batch, keyboard, access.platform)
  }
}

function isTitleBarAccessory(child, parent) {
  if (!child || !parent) return false
  const x = child.x-parent.x, y = child.y-parent.y
  return x>=0 && y>=0 && x+child.width<=100 && y+child.height<=44
}

// Electron can expose just the Mac window buttons while the first AX query
// enables its content tree. Refresh that observation once, never an input.
async function nativeSnapshot(win, platform) {
  const state = await win.getAccessibilityTree()
  if (platform!=='macos' || !state.includes('subrole=AXCloseButton') || state.includes('AXWebArea')) return state
  const rows = state.split('\n').filter(line=>line.trimStart().startsWith('- '))
  if (rows.some(row=>!/^\s*- (?:\[\d+\] )?(?:AXWindow\b|AXGroup\b|AXButton subrole=AX(?:Close|FullScreen|Minimize|Zoom)Button\b)/.test(row))) return state
  await new Promise(resolve=>setTimeout(resolve,350))
  return win.getAccessibilityTree()
}

// Every native action still travels through the original app consent, input and logging services.
function nativeChain(win, actions, keyboard, platform) {
  return chain({
    snapshot: () => nativeSnapshot(win, platform),
    screenshot: () => win.getScreenshot(),
    async act(a) {
      const target = a.element ?? [a.x,a.y]
      // A Mac element click should press the control itself. Its geometric center
      // can be clipped or covered by a draggable title bar, even in the foreground.
      if (platform==='macos' && a.type==='click' && a.element) {
        const result = await win.invoke(a.element)
        if (!result.dispatched) throw Error('No default accessibility action. Inspect the window before choosing a pointer target.')
        return result
      }
      switch (a.type) {
        case 'click': case 'double_click': return win.click(target, {clickCount:a.type==='click'?1:2})
        case 'move': return win.mouseMove(target)
        case 'drag': return win.drag(target,[a.toX,a.toY])
        case 'type': return keyboard.typeText(a.text)
        case 'press': return keyboard.pressKey(a.key,(a.modifiers||[]).map(key=>{
          const value=key.toLowerCase()
          return ({control:'ctrl',command:'cmd',meta:keyboard===win?'win':'cmd',option:'alt'})[value]??value
        }))
        case 'scroll': return win.scroll({x:a.x,y:a.y,deltaLinesX:0,deltaLinesY:-a.lines})
        default: throw Error('Unsupported native operation')
      }
    },
  }, actions)
}
