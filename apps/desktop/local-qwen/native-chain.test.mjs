import {test} from 'node:test'
import assert from 'node:assert/strict'
import {installNativeChain} from './chain.mjs'

function setup({name='DeepSeek Harness', front='42', accessible=true, backgroundOnly=false, overlay,
  canInvoke=true, dispatch=true, platform='macos', snapshots=[]}={}) {
  const calls=[]
  const cua={getCapabilities:async()=>({
    platform,sessionLocked:false,permissions:{accessibility:accessible,screenRecording:true},
    methods:['click','drag','typeText','screenshot','pressKey','activate','scroll','getState',...(canInvoke?['invoke']:[])],
  })}
  const win={
    windowId:'42', click:async()=>calls.push('click'), drag:async()=>calls.push('drag'),
    invoke:async id=>{calls.push('invoke '+id);return {dispatched:dispatch}},
    scroll:async()=>calls.push('scroll'),getAccessibilityTree:async()=>{calls.push('snapshot');return snapshots.shift()??'test'},
    getScreenshot:async()=>{calls.push('screenshot');return {width:2000}},
  }
  const app={
    getWindows:async()=>[{windowId:'1',isOnScreen:false},
      ...(overlay?[{appName:name,windowId:'43',isOnScreen:true,bounds:overlay}]:[]),
      {appName:name,windowId:front,isOnScreen:true,bounds:{x:116,y:33,width:1280,height:820}}],
    activate:async()=>{calls.push('activate');return {dispatched:false}},
    typeText:async()=>calls.push('type'),pressKey:async()=>calls.push('press'),
  }
  installNativeChain(cua,{backgroundOnly})
  return {calls,run:actions=>cua.chain(win,actions,app)}
}
const batch=[{type:'click',x:83,y:105},{type:'type',text:'hello'},{type:'screenshot'}]
const button={type:'click',element:'12'}
test('refresh the first shell-only Mac tree once before using window observations',async()=>{
  const shell='- [0] AXWindow\n  - AXGroup\n  - [1] AXButton subrole=AXCloseButton'
  const ready=shell+'\n  - [2] AXWebArea\n    - [3] AXButton "Example"'
  for(const next of [shell,ready]){
    const {calls,run}=setup({snapshots:[shell,next]})
    const r=await run([{type:'snapshot'},batch[2]])
    assert.equal(r.state,next)
    assert.deepEqual(calls,['snapshot','snapshot','screenshot'])
  }
  const {calls,run}=setup({snapshots:[ready]})
  await run([{type:'snapshot'}])
  assert.deepEqual(calls,['snapshot'])
})
test('Mac element clicks invoke the observed control at either depth and refresh the view',async()=>{
  for(const backgroundOnly of [false,true]){
    const {calls,run}=setup({backgroundOnly})
    assert.equal((await run([button,{type:'snapshot'},batch[2]])).ok,true)
    assert.deepEqual(calls,['invoke 12','snapshot','screenshot'])
  }
})
test('no automatic pointer retry or activation if an element has no default action',async()=>{
  const {calls,run}=setup({dispatch:false})
  const result=await run([button,batch[0]])
  assert.equal(result.ok,false)
  assert.match(result.failure,/No default accessibility action/)
  assert.deepEqual(calls,['invoke 12'])
})
test('check invoke support before starting a mixed batch',async()=>{
  const {calls,run}=setup({canInvoke:false})
  assert.equal((await run([batch[0],button])).phase,'preflight')
  assert.deepEqual(calls,[])
})
test('Windows element clicks and Mac double clicks retain pointer semantics',async()=>{
  for(const platform of ['windows','macos']){
    const {calls,run}=setup({platform,canInvoke:false})
    assert.equal((await run([platform==='windows'?button:{...button,type:'double_click'}])).ok,true)
    assert.deepEqual(calls,['click'])
  }
})
test('chains use window input and observations without activating any application',async()=>{
  for (const name of ['DeepSeek Harness','Harness Dev','Other app']) {
    for (const backgroundOnly of [false,true]) {
      const {calls,run}=setup({name,backgroundOnly})
      const actions=[{type:'snapshot'},batch[0],{type:'drag',x:60,y:90,toX:20,toY:90},{type:'scroll',x:100,y:170,lines:2},batch[2]]
      assert.equal((await run(actions)).ok,true)
      assert.deepEqual(calls,['snapshot','click','drag','scroll','screenshot'])
    }
  }
})
test('background tests reject keyboard input before any pointer action',async()=>{
  for(const action of [batch[1],{type:'press',key:'Enter'}]){
    const {calls,run}=setup({name:'Harness Dev',backgroundOnly:true})
    assert.equal((await run([batch[0],action])).completed,0)
    assert.deepEqual(calls,[])
  }
})
test('ordinary keyboard batches stay app-directed without an activation request',async()=>{
  for (const name of ['DeepSeek Harness','Harness Dev','Other app']){
    const {calls,run}=setup({name})
    assert.equal((await run(batch)).ok,true)
    assert.deepEqual(calls,['click','type','screenshot'])
  }
})
test('reject missing grants, wrong windows and dialogs before app-scoped keyboard input',async()=>{
  for(const options of [{front:'3'},{accessible:false},{overlay:{x:129,y:48,width:400,height:280}}]){
    const {calls,run}=setup(options)
    assert.equal((await run(batch)).completed,0)
    assert.deepEqual(calls,[])
  }
})
