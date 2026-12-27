import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleProject } from '../js/dialogue-core.mjs';
import { readStoredZip } from '../js/production-core.mjs';
import { IDBFactory, webcrypto, setup, tick } from './_dialogue_dom_helpers.mjs';

export function fixtureWav(){const bytes=new Uint8Array(6444),view=new DataView(bytes.buffer),tag=(at,s)=>[...s].forEach((c,i)=>bytes[at+i]=c.charCodeAt(0));tag(0,'RIFF');view.setUint32(4,bytes.length-8,true);tag(8,'WAVE');tag(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,32000,true);view.setUint32(28,64000,true);view.setUint16(32,2,true);view.setUint16(34,16,true);tag(36,'data');view.setUint32(40,6400,true);for(let i=44;i<bytes.length;i+=2)view.setInt16(i,i%4?500:-500,true);return bytes;}
async function until(check){for(let i=0;i<60;i++){if(check())return;await tick();}assert.fail('Expected DOM state did not arrive');}
export function singleProject(count=1){const source=sampleProject();source.lines=source.lines.slice(0,count);return source;}
export function submitCast(app){app.click('cast-btn');app.$('cast-voice').value='male-qn-qingse';app.$('cast-form').dispatchEvent(new app.window.Event('submit',{cancelable:true,bubbles:true}));}
async function importWav(app,bytes=fixtureWav()){
  Object.defineProperty(app.$('audio-file'),'files',{configurable:true,value:[{size:bytes.length,arrayBuffer:async()=>bytes.buffer}]});
  app.$('audio-file').dispatchEvent(new app.window.Event('change'));await until(()=>app.productionState()?.takes?.length>0);await tick();
}
test('DOM v2: cast role, import actual WAV bytes, play/review/export, then restore browser audio',async()=>{
  const idb=new IDBFactory(),app=setup(JSON.stringify(singleProject()),{indexedDB:idb});
  submitCast(app);assert.equal(app.productionState().cast[0].voice_id,'male-qn-qingse');assert.equal(app.$('cast-dialog').open,false);
  await importWav(app);assert.equal(app.$('take-list').querySelectorAll('audio').length,1);assert.equal(app.$('count-approved').textContent,'0');
  app.$('take-list').querySelector('button').click();assert.equal(app.$('count-approved').textContent,'1');
  app.click('export-btn');await until(()=>app.downloads.length===1);assert.equal(app.downloads[0].filename,'minimax-dialogue-approved.zip');
  const restored=setup(JSON.stringify(app.productionState()),{indexedDB:idb});await until(()=>restored.$('take-list').querySelectorAll('audio').length===1);assert.equal(restored.$('count-approved').textContent,'1');
  app.dom.window.close();restored.dom.window.close();
});
test('DOM v2: edited text makes reviewed audio stale and blocks final export without deleting it',async()=>{
  const app=setup(JSON.stringify(singleProject()));await importWav(app);app.$('take-list').querySelector('button').click();
  app.input('text','这是一条新台词');app.click('save-btn');assert.equal(app.$('count-approved').textContent,'0');assert.match(app.$('take-list').textContent,/已过期/);assert.equal(app.productionState().takes.length,1);
  app.click('export-btn');await tick();assert.equal(app.downloads.length,0);assert.match(app.$('notice').textContent,/无法最终交付/);app.dom.window.close();
});
test('DOM v2: a late take updates only the selected old revision and preserves the editor draft', async () => {
  const app = setup(JSON.stringify(singleProject(2)));
  try {
    const bytes = fixtureWav();
    let finish;
    Object.defineProperty(app.$('audio-file'), 'files', { value: [{
      size: bytes.length, arrayBuffer: () => new Promise(resolve => { finish = resolve; })
    }] });
    app.$('audio-file').dispatchEvent(new app.window.Event('change'));
    app.input('text', '保存为第二版'); app.click('save-btn');
    app.$('history-panel').open = true;
    assert.match(app.$('history-list').textContent, /v1 · 0 个保留试音版本/);
    app.input('text', '尚未保存的第三版');
    app.$('text').setSelectionRange(1, 3);
    finish(bytes.buffer);
    await until(() => app.productionState()?.takes.length === 1 && app.$('notice').textContent.includes('已加入真实录音'));
    assert.equal(app.productionState().takes[0].revision, 1);
    assert.match(app.$('take-list').textContent, /已过期/);
    assert.match(app.$('history-list').textContent, /v1 · 1 个保留试音版本/);
    assert.equal(app.$('history-panel').open, true);
    assert.equal(app.$('text').value, '尚未保存的第三版');
    assert.equal(app.$('text').selectionStart, 1); assert.equal(app.$('text').selectionEnd, 3);
    assert.equal(app.$('save-btn').disabled, false);
  } finally { app.dom.window.close(); }
});
test('DOM v2: corrupted WAV is rejected and creates no player or take',async()=>{
  const app=setup(JSON.stringify(singleProject()));Object.defineProperty(app.$('audio-file'),'files',{value:[{size:60,arrayBuffer:async()=>new Uint8Array(60).buffer}]});
  app.$('audio-file').dispatchEvent(new app.window.Event('change'));await tick();assert.equal(app.$('take-list').querySelectorAll('audio').length,0);assert.match(app.$('notice').textContent,/WAV/);app.dom.window.close();
});
test('DOM v2: native player errors are visible, repeatable and clear after media recovery',async()=>{
  const app=setup(JSON.stringify(singleProject()));await importWav(app);
  const player=app.$('take-list').querySelector('audio'),before=JSON.stringify(app.productionState());
  player.dispatchEvent(new app.window.Event('error'));
  assert.match(app.$('take-list').textContent,/无法播放/);
  assert.match(app.$('notice').textContent,/无法播放/);
  assert.match(app.$('take-list').textContent,/工作包/);
  player.dispatchEvent(new app.window.Event('error'));
  assert.equal(app.$('take-list').querySelectorAll('[role="alert"]').length,1);
  assert.equal(JSON.stringify(app.productionState()),before);
  player.dispatchEvent(new app.window.Event('canplay'));
  assert.equal(app.$('take-list').querySelector('[role="alert"]').textContent,'');
  assert.match(app.$('notice').textContent,/已可播放/);
  assert.equal(JSON.stringify(app.productionState()),before);app.dom.window.close();
});
test('DOM v2: media recovery does not overwrite a later unrelated user notice',async()=>{
  const app=setup(JSON.stringify(singleProject()));await importWav(app);
  const player=app.$('take-list').querySelector('audio');player.dispatchEvent(new app.window.Event('error'));
  app.click('project-btn');const message=app.$('notice').textContent;
  player.dispatchEvent(new app.window.Event('canplay'));
  assert.equal(app.$('notice').textContent,message);app.dom.window.close();
});
test('DOM v2: detached players cannot overwrite feedback after line change or project reset',async()=>{
  for(const replacement of ['line','project']){
    const app=setup();await importWav(app);
    const player=app.$('take-list').querySelector('audio');
    player.dispatchEvent(new app.window.Event('error'));
    assert.match(app.$('notice').textContent,/无法播放/);
    if(replacement==='line')app.window.document.querySelector('[data-line-id="SC01_L002"]').click();
    else{app.window.confirm=()=>true;app.click('sample-btn');}
    assert.equal(player.isConnected,false);
    const message=app.$('notice').textContent,before=JSON.stringify(app.productionState());
    player.dispatchEvent(new app.window.Event('error'));player.dispatchEvent(new app.window.Event('canplay'));
    assert.equal(app.$('notice').textContent,message);
    assert.equal(JSON.stringify(app.productionState()),before);app.dom.window.close();
  }
});
test('DOM v2: failed service status never claims connection; reload recovers without generation',async()=>{
  for(const mode of ['network','http','json']){
    let requests=0;const app=setup(undefined,{service:true,fetch:async(url)=>{
      assert.equal(url,'/api/dialogue/status');requests++;
      if(mode==='network')throw new Error('offline');
      return mode==='http'?{ok:false}:{ok:true,json:async()=>{throw new Error('truncated');}};
    }});await tick();
    assert.match(app.$('provider-title').textContent,/连接失败/);
    assert.doesNotMatch(app.$('provider-title').textContent,/已连接/);
    assert.equal(app.$('provider-badge').textContent,'服务未连接');
    assert.equal(app.$('generate-line-btn').disabled,true);assert.equal(app.$('queue-start-btn').disabled,true);
    assert.equal(requests,1);app.dom.window.close();
  }
  let requests=0;const recovered=setup(undefined,{service:true,fetch:async(url)=>{
    assert.equal(url,'/api/dialogue/status');requests++;
    return{ok:true,json:async()=>({enabled:false,reason:'generation_disabled'})};
  }});await tick();assert.match(recovered.$('provider-title').textContent,/已连接/);
  assert.equal(recovered.$('provider-badge').textContent,'未授权生成');
  assert.equal(recovered.$('generate-line-btn').disabled,true);assert.equal(requests,1);recovered.dom.window.close();
});
test('DOM v2: single-line generation cannot start previously queued batch; no key enters requests',async()=>{
  const requests=[],bytes=fixtureWav(),sha=[...new Uint8Array(await webcrypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
  const fetch=async(url,options)=>{if(url==='/api/dialogue/status')return{ok:true,json:async()=>({enabled:true,session_id:'test-session',budget:{max_requests:3,used_requests:requests.length,max_characters:600,used_characters:0}})};
    const body=JSON.parse(options.body);requests.push(body);return{ok:true,json:async()=>({operation_id:body.operation_id,audio:{base64:Buffer.from(bytes).toString('base64'),format:'wav',sha256:sha}})};};
  const app=setup(JSON.stringify(singleProject(2)),{service:true,fetch});await tick();submitCast(app);
  app.click('queue-missing-btn');assert.equal(requests.length,0);app.click('generate-line-btn');await until(()=>app.productionState()?.takes?.length===1);await tick();
  assert.equal(requests.length,1);assert.equal(requests[0].text,singleProject(2).lines[0].text);assert.ok(!JSON.stringify(requests).includes('api_key'));assert.match(app.$('queue-summary').textContent,/1 等待/);
  app.dom.window.close();
});
test('DOM v2: truncated response recovers cached audio with GET and same operation ID, no second generation',async()=>{
  const bytes=fixtureWav(),sha=[...new Uint8Array(await webcrypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');let posts=0,gets=0,operation;
  const fetch=async(url,options)=>{
    if(url==='/api/dialogue/status')return{ok:true,json:async()=>({enabled:true,session_id:'same-session',budget:{max_requests:3,used_requests:posts,max_characters:600,used_characters:0}})};
    if(url.startsWith('/api/dialogue/result?')){gets++;assert.equal(new URL(url,'http://local').searchParams.get('operation_id'),operation);return{ok:true,json:async()=>({operation_id:operation,audio:{base64:Buffer.from(bytes).toString('base64'),format:'wav',sha256:sha}})};}
    posts++;operation=JSON.parse(options.body).operation_id;return{ok:true,json:async()=>{throw new Error('truncated json');}};
  };
  const app=setup(JSON.stringify(singleProject()),{service:true,fetch});await tick();submitCast(app);app.click('generate-line-btn');await until(()=>app.$('queue-list').textContent.includes('恢复上次结果'));
  [...app.$('queue-list').querySelectorAll('button')].find(button=>button.textContent==='恢复上次结果').click();await until(()=>app.productionState()?.takes?.length===1);await tick();assert.equal(posts,1);assert.equal(gets,1);app.dom.window.close();
});
test('DOM v2: first uncertain operation stays recoverable across a 101-line batch and reload',async()=>{
  const project=singleProject(),seed=project.lines[0];project.lines=Array.from({length:101},(_,index)=>({...seed,line_id:`LONG_${String(index+1).padStart(3,'0')}`,history:[]}));
  const bytes=fixtureWav(),sha=[...new Uint8Array(await webcrypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');let posts=0,gets=0,operation;
  const fetch=async(url,options)=>{
    if(url==='/api/dialogue/status')return{ok:true,json:async()=>({enabled:true,session_id:'long-session',budget:{max_requests:100,used_requests:posts,max_characters:10000,used_characters:0}})};
    if(url.startsWith('/api/dialogue/result?')){gets++;assert.equal(new URL(url,'http://local').searchParams.get('operation_id'),operation);return{ok:true,json:async()=>({operation_id:operation,audio:{base64:Buffer.from(bytes).toString('base64'),format:'wav',sha256:sha}})};}
    posts++;operation=JSON.parse(options.body).operation_id;return{ok:true,json:async()=>{throw new Error('truncated');}};
  };
  const first=setup(JSON.stringify(project),{service:true,fetch});await tick();submitCast(first);first.click('queue-missing-btn');first.click('queue-start-btn');
  await until(()=>first.$('queue-list').textContent.includes('恢复上次结果'));assert.equal(posts,1);assert.match(first.$('queue-summary').textContent,/1 失败/);
  const savedQueue=JSON.parse(first.window.localStorage.getItem('minimax_dialogue_queue_v2'));assert.equal(savedQueue.length,101);assert.equal(savedQueue[0].operation_id,operation);
  const savedState=JSON.stringify(first.productionState());first.dom.window.close();
  const second=setup(savedState,{service:true,fetch,queue:savedQueue});await tick();
  const restoredQueue=JSON.parse(second.window.localStorage.getItem('minimax_dialogue_queue_v2'));assert.equal(restoredQueue.length,101);assert.equal(restoredQueue[0].operation_id,operation);assert.equal(restoredQueue[0].uncertain,true);assert.equal(posts,1);
  [...second.$('queue-list').querySelectorAll('button')].find(button=>button.textContent==='恢复上次结果').click();await until(()=>second.productionState()?.takes?.length===1);await tick();
  assert.equal(posts,1);assert.equal(gets,1);assert.match(second.$('queue-summary').textContent,/1 已完成/);assert.ok(!second.$('queue-list').textContent.includes('恢复上次结果'));second.dom.window.close();
});
test('DOM v2: uncertain records survive replacement projects and queue storage failures warn before exit',async()=>{
  const saved=[{job_id:1,line_id:'OLD_LINE',revision:1,fingerprint:'{}',operation_id:'op-old',session_id:'old-session',status:'running'}];
  const app=setup(JSON.stringify(singleProject()),{queue:saved});
  assert.equal(JSON.parse(app.window.localStorage.getItem('minimax_dialogue_queue_v2'))[0].line_id,'OLD_LINE');assert.match(app.$('queue-list').textContent,/OLD_LINE/);
  app.window.Storage.prototype.setItem=()=>{throw new Error('quota');};app.click('queue-missing-btn');assert.match(app.$('queue-summary').textContent,/队列保存失败/);
  const event=new app.window.Event('beforeunload',{cancelable:true});app.window.dispatchEvent(event);assert.equal(event.defaultPrevented,true);app.dom.window.close();
});
test('DOM v2: a late status refresh cannot erase another tab\'s uncertain operation',async()=>{
  let finishStatus;
  const app=setup(JSON.stringify(singleProject()),{service:true,fetch:()=>new Promise(resolve=>{finishStatus=resolve;})});
  try{
    const external=JSON.stringify([{job_id:1,line_id:'SC01_L001',revision:1,fingerprint:'{}',operation_id:'op-other-tab',session_id:'shared-session',status:'uncertain',uncertain:true}]);
    app.window.localStorage.setItem('minimax_dialogue_queue_v2',external);
    finishStatus({ok:true,json:async()=>({enabled:true,session_id:'shared-session'})});await tick();
    assert.equal(app.window.localStorage.getItem('minimax_dialogue_queue_v2'),external);
    assert.match(app.$('queue-summary').textContent,/其他标签页/);
    const event=new app.window.Event('beforeunload',{cancelable:true});app.window.dispatchEvent(event);assert.equal(event.defaultPrevented,true);
  }finally{app.dom.window.close();}
});
test('DOM v2: conflicting or failed queue persistence blocks a new provider dispatch',async()=>{
  for(const mode of ['conflict','write-failure']){
    let posts=0;const app=setup(JSON.stringify(singleProject()),{service:true,fetch:async(url)=>{
      if(url==='/api/dialogue/status')return{ok:true,json:async()=>({enabled:true,session_id:'shared-session'})};
      posts++;throw new Error('Provider dispatch must be blocked');
    }});
    try{
      await tick();submitCast(app);
      const external=JSON.stringify([{job_id:9,line_id:'SC01_L001',revision:1,fingerprint:'{}',operation_id:'op-keep-original',status:'uncertain',uncertain:true}]);
      if(mode==='conflict')app.window.localStorage.setItem('minimax_dialogue_queue_v2',external);
      else app.window.Storage.prototype.setItem=()=>{throw new Error('quota');};
      app.click('generate-line-btn');await tick();
      assert.equal(posts,0);
      assert.equal(app.$('generate-line-btn').disabled,true);
      assert.equal(app.$('queue-start-btn').disabled,true);
      if(mode==='conflict')assert.equal(app.window.localStorage.getItem('minimax_dialogue_queue_v2'),external);
      assert.match(app.$('queue-summary').textContent,/未覆盖|保存失败/);
    }finally{app.dom.window.close();}
  }
});
test('DOM v2: malformed stored queue is preserved and never authorizes a new request',async()=>{
  const invalidStates = [
    '', '{"incomplete":', '{"operation_id":"keep-for-inspection"}',
    JSON.stringify([{job_id:1,line_id:'SC01_L001',revision:1,fingerprint:'old',operation_id:'op-pending-review',status:'waiting_review'}]),
    JSON.stringify([{job_id:9,line_id:'SC01_L001',revision:1,operation_id:'op-keep-for-inspection',status:'uncertain'}])
  ];
  for(const queueRaw of invalidStates){
    let posts=0;const app=setup(JSON.stringify(singleProject()),{queueRaw,service:true,fetch:async(url)=>{
      if(url==='/api/dialogue/status')return{ok:true,json:async()=>({enabled:true,session_id:'same-session'})};
      posts++;throw new Error('must not dispatch');
    }});
    try{
      await tick();submitCast(app);app.click('queue-missing-btn');app.click('generate-line-btn');app.click('queue-start-btn');await tick();
      assert.equal(app.window.localStorage.getItem('minimax_dialogue_queue_v2'),queueRaw);
      assert.match(app.$('queue-summary').textContent,/读取失败.*未覆盖/);
      assert.equal(app.$('generate-line-btn').disabled,true);assert.equal(posts,0);
    }finally{app.dom.window.close();}
  }
});
test('DOM v2: an uncertain saved status still offers recovery, not a silent retry, without its redundant flag', async () => {
  const operation = 'op_uncertain_reload';
  const queue = [{job_id: 1, line_id: 'SC01_L001', revision: 1, fingerprint: 'old', operation_id: operation, status: 'uncertain'}];
  const calls = [];
  const app = setup(JSON.stringify(singleProject()), {queue, service: true, fetch: async (url, options = {}) => {
    if (url === '/api/dialogue/status') return {ok: true, json: async () => ({enabled: true})};
    calls.push([url, options.method ?? 'GET']);
    return {ok: false, status: 404, json: async () => ({error: {message: 'no cached result'}})};
  }});
  try {
    await tick();
    const button = label => [...app.$('queue-list').querySelectorAll('button')].find(b => b.textContent === label);
    assert.ok(button('恢复上次结果'));
    let confirmed = 0;
    app.window.confirm = () => { confirmed++; return false; };
    button('另发新请求').click();
    assert.equal(confirmed, 1);
    assert.equal(JSON.parse(app.window.localStorage.getItem('minimax_dialogue_queue_v2')).length, 1);
    assert.deepEqual(calls, []);
    button('恢复上次结果').click();
    await until(() => calls.length === 1);
    assert.deepEqual(calls, [['/api/dialogue/result?operation_id=' + operation, 'GET']]);
  } finally { app.dom.window.close(); }
});
test('DOM v2: mixed-validity queue keeps raw records while valid original recovery stays visible',async()=>{
  const queueRaw=JSON.stringify([
    {job_id:1,line_id:'SC01_L001',revision:1,fingerprint:'{}',operation_id:'op-valid-recovery',status:'running'},
    {job_id:2,line_id:'SC01_L002',revision:1,operation_id:'op-incomplete-recovery',status:'uncertain'}
  ]);
  const app=setup(JSON.stringify(singleProject(2)),{queueRaw});
  try{
    assert.equal(app.window.localStorage.getItem('minimax_dialogue_queue_v2'),queueRaw);
    assert.match(app.$('queue-list').textContent,/恢复上次结果/);
    app.click('queue-missing-btn');app.click('queue-cancel-btn');
    assert.equal(app.window.localStorage.getItem('minimax_dialogue_queue_v2'),queueRaw);
    assert.match(app.$('queue-summary').textContent,/部分队列记录读取失败/);
    assert.equal(app.$('generate-line-btn').disabled,true);
  }finally{app.dom.window.close();}
});
test('DOM v2: conflicting queue storage still permits GET-only recovery of an original result',async()=>{
  const bytes=fixtureWav(),sha=[...new Uint8Array(await webcrypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
  let posts=0,gets=0,operation;const app=setup(JSON.stringify(singleProject()),{service:true,fetch:async(url,options)=>{
    if(url==='/api/dialogue/status')return{ok:true,json:async()=>({enabled:true,session_id:'same-session'})};
    if(url.startsWith('/api/dialogue/result?')){gets++;assert.equal(new URL(url,'http://local').searchParams.get('operation_id'),operation);return{ok:true,json:async()=>({operation_id:operation,audio:{base64:Buffer.from(bytes).toString('base64'),format:'wav',sha256:sha}})};}
    posts++;operation=JSON.parse(options.body).operation_id;return{ok:true,json:async()=>{throw new Error('truncated');}};
  }});
  try{
    await tick();submitCast(app);app.click('generate-line-btn');await until(()=>app.$('queue-list').textContent.includes('恢复上次结果'));
    const external=JSON.stringify([{job_id:9,line_id:'SC01_L001',revision:1,fingerprint:'{}',operation_id:'op-other-tab',status:'uncertain',uncertain:true}]);
    app.window.localStorage.setItem('minimax_dialogue_queue_v2',external);
    [...app.$('queue-list').querySelectorAll('button')].find(button=>button.textContent==='恢复上次结果').click();
    await until(()=>app.productionState()?.takes?.length===1);await tick();
    assert.equal(posts,1);assert.equal(gets,1);
    assert.equal(app.window.localStorage.getItem('minimax_dialogue_queue_v2'),external);
    assert.equal(app.$('generate-line-btn').disabled,true);
    app.click('draft-export-btn');await until(()=>app.downloads.length===1);
  }finally{app.dom.window.close();}
});
test('DOM v2: failure to persist the final session stamp blocks dispatch',async()=>{
  let posts=0;const app=setup(JSON.stringify(singleProject()),{service:true,fetch:async(url)=>{
    if(url==='/api/dialogue/status')return{ok:true,json:async()=>({enabled:true,session_id:'same-session'})};
    posts++;throw new Error('must not dispatch');
  }});
  try{
    await tick();submitCast(app);const originalSet=app.window.Storage.prototype.setItem;let runningWrites=0;
    app.window.Storage.prototype.setItem=function(key,value){
      if(key==='minimax_dialogue_queue_v2'&&JSON.parse(value).some(job=>job.status==='running')&&++runningWrites>=2)throw new Error('quota');
      return originalSet.call(this,key,value);
    };
    app.click('generate-line-btn');await tick();assert.equal(posts,0);
    assert.match(app.$('queue-list').textContent,/请求记录未可靠保存/);
  }finally{app.dom.window.close();}
});
test('DOM v2: pending manual audio import blocks new model dispatch',async()=>{
  let finish,posts=0;const fetch=async(url)=>{if(url==='/api/dialogue/status')return{ok:true,json:async()=>({enabled:true,budget:{max_requests:2,max_characters:100}})};posts++;throw new Error('must not dispatch');};
  const app=setup(JSON.stringify(singleProject()),{service:true,fetch});await tick();submitCast(app);
  Object.defineProperty(app.$('audio-file'),'files',{value:[{size:6444,arrayBuffer:()=>new Promise(resolve=>finish=resolve)}]});app.$('audio-file').dispatchEvent(new app.window.Event('change'));
  app.click('generate-line-btn');await tick();assert.equal(posts,0);assert.match(app.$('notice').textContent,/已有录音操作/);finish(fixtureWav().buffer);await until(()=>app.productionState()?.takes?.length===1);await tick();app.dom.window.close();
});
