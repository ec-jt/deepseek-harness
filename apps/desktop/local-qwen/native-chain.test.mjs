import {test} from 'node:test'
import assert from 'node:assert/strict'
import {installNativeChain} from './chain.mjs'

function setup({name='DeepSeek Harness', front='42', accessible=true, focusHarness=true}={}) {
  const calls=[]
  const cua={getCapabilities:async()=>({
    platform:'macos',sessionLocked:false,permissions:{accessibility:accessible,screenRecording:true},
    methods:['click','typeText','screenshot','pressKey','activate'],
  })}
  const win={
    windowId:'42', click:async()=>calls.push('click'),
    getScreenshot:async()=>{calls.push('screenshot');return {width:2000}},
  }
  const app={
    getWindows:async()=>[{windowId:'1',isOnScreen:false},{appName:name,windowId:front,isOnScreen:true}],
    activate:async()=>{calls.push('activate');return {dispatched:false}},
    typeText:async()=>calls.push('type'),pressKey:async()=>calls.push('press'),
  }
  installNativeChain(cua,{focusHarness})
  return {calls,run:actions=>cua.chain(win,actions,app)}
}
const batch=[{type:'click',x:83,y:105},{type:'type',text:'hello'},{type:'screenshot'}]
test('activate the selected Harness window before the focus click and never replay keystrokes',async()=>{
  const {calls,run}=setup()
  assert.equal((await run(batch)).ok,true)
  assert.deepEqual(calls,['activate','click','type','screenshot'])
})
test('leave other apps, ordinary launcher sessions and captures alone',async()=>{
  for(const options of [{name:'Other app'},{focusHarness:false}]){
    const {calls,run}=setup(options)
    assert.equal((await run(batch)).ok,true)
    assert.deepEqual(calls,['click','type','screenshot'])
  }
  const {calls,run}=setup()
  await run([{type:'screenshot'}])
  assert.deepEqual(calls,['screenshot'])
})
test('reject missing grants and other windows before input',async()=>{
  for(const options of [{front:'3'},{accessible:false}]){
    const {calls,run}=setup(options)
    assert.equal((await run(batch)).completed,0)
    assert.deepEqual(calls,[])
  }
})
