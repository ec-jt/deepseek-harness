/** Check a whole native batch without selecting a window or requesting a system grant. */
const nativeMethods = {
  snapshot:'getState', verify:'getState', click:'click', double_click:'click', move:'mouseMove',
  drag:'drag', type:'typeText', press:'pressKey', scroll:'scroll', screenshot:'screenshot',
}
const settings = 'Open Plugins → Computer use, choose Request for the missing permission and approve the displayed helper in System Settings → Privacy & Security. Recheck after returning.'

export function assessAccess(capabilities, actions) {
  const {platform, sessionLocked, permissions, methods} = capabilities
  if (!['macos','windows'].includes(platform) || !permissions || !Array.isArray(methods)) {
    throw Error('The desktop helper returned incomplete capabilities. Check the Computer use plugin.')
  }
  const requested = actions ? actions.filter(a=>a.type!=='wait').map(a=>
    platform==='macos' && a.type==='click' && a.element ? 'invoke' : nativeMethods[a.type]
  ) : ['getState','screenshot']
  const needsInput = requested.some(method=>method!=='screenshot')
  const needsCapture = requested.includes('screenshot')
  const missing = []
  const guidance = []
  if (sessionLocked!==false) {
    missing.push('interactiveSession')
    guidance.push(sessionLocked===true ? 'Unlock the desktop and recheck.' : 'An interactive desktop could not be verified. Return to the desktop and recheck.')
  } else {
    if (needsInput && permissions.accessibility!==true) missing.push('accessibility')
    if (needsCapture && permissions.screenRecording!==true) missing.push('screenRecording')
    if (missing.length && platform==='macos') {
      const names=missing.map(key=>key==='accessibility'?'Accessibility':'Screen & System Audio Recording')
      guidance.push('macOS has not confirmed '+names.join(' and ')+'. '+settings)
    } else if (missing.length) {
      if (missing.includes('accessibility')) guidance.push('Return to an interactive Windows session with access to the target app.')
      if (missing.includes('screenRecording')) guidance.push('Window capture is unavailable on this Windows desktop. Use an accessibility snapshot when appropriate.')
    }
    for (const method of new Set(requested)) {
      if (!methods.includes(method)) {
        missing.push(method)
        guidance.push('The desktop helper does not support '+method+'.')
      }
    }
  }
  return {platform, ready:missing.length===0, sessionLocked:sessionLocked??null,
    accessibility:permissions.accessibility===true, screenRecording:permissions.screenRecording===true,
    missing, guidance:guidance.join(' ')}
}
