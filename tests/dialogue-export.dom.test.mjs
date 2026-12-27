import test from 'node:test';
import assert from 'node:assert/strict';
import { assignVoice, readStoredZip } from '../js/production-core.mjs';
import { createProject } from '../js/dialogue-core.mjs';
import { IDBFactory, webcrypto, setup, tick, createProduction, fixtureWav, until, singleProject, submitCast, importWav } from './_dialogue_dom_helpers.mjs';


test('DOM v2: workspace ZIP restores reviewed audio in a fresh browser store',async()=>{
  const first=setup(JSON.stringify(singleProject()));await importWav(first);first.$('take-list').querySelector('button').click();first.click('draft-export-btn');await until(()=>first.downloads.length===1);const buffer=await first.downloads[0].blob.arrayBuffer();
  const second=setup();second.click('import-btn');Object.defineProperty(second.$('import-file'),'files',{value:[{name:'workspace.zip',size:buffer.byteLength,arrayBuffer:async()=>buffer}]});second.$('import-file').dispatchEvent(new second.window.Event('change'));await until(()=>!second.$('apply-import').disabled);second.click('apply-import');await until(()=>second.$('count-approved').textContent==='1');await tick();assert.equal(second.$('take-list').querySelectorAll('audio').length,1);assert.equal(second.productionState().takes[0].review,'approved');first.dom.window.close();second.dom.window.close();
});

test('DOM v2: review and rejection keep delivery filename and explanation consistent',async()=>{
  const app=setup(JSON.stringify(singleProject()));
  try {
    await importWav(app);
    app.$('take-list').querySelectorAll('button')[0].click();
    assert.equal(app.$('filename').textContent,app.productionState().takes[0].filename);
    assert.equal(app.$('filename-note').textContent,'真实音频 · 已审核');
    app.$('take-list').querySelectorAll('button')[1].click();
    assert.equal(app.$('filename').textContent,'尚无可交付音频');
    assert.equal(app.$('filename-note').textContent,'须有当前版本已通过审核的音频');
  } finally { app.dom.window.close(); }
});
test('DOM v2: asynchronously restored approved audio updates delivery labels without discarding edits',async()=>{
  const idb=new IDBFactory(),first=setup(JSON.stringify(singleProject()),{indexedDB:idb});
  await importWav(first);first.$('take-list').querySelector('button').click();
  const saved=JSON.stringify(first.productionState()),filename=first.productionState().takes[0].filename;
  first.dom.window.close();
  const restored=setup(saved,{indexedDB:idb});
  try {
    restored.input('text','尚未保存的改写，恢复录音不应清除此处');
    await until(()=>restored.$('count-approved').textContent==='1');
    assert.equal(restored.$('filename').textContent,filename);
    assert.equal(restored.$('filename-note').textContent,'真实音频 · 已审核');
    assert.equal(restored.$('text').value,'尚未保存的改写，恢复录音不应清除此处');
    assert.equal(restored.$('save-btn').disabled,false);
  } finally { restored.dom.window.close(); }
});

test('DOM v2: restored audio counts against an import still hashing', async t => {
  const idb = new IDBFactory(), original = fixtureWav();
  const first = setup(JSON.stringify(singleProject()), { indexedDB: idb });
  t.after(() => first.dom.window.close());
  await importWav(first, original);
  const saved = first.productionState(), incoming = original.slice();
  incoming[44] ^= 1;
  let allowOld, allowNew;
  const oldGate = new Promise(resolve => { allowOld = resolve; });
  const newGate = new Promise(resolve => { allowNew = resolve; });
  let hashingNew = false;
  const crypto = { subtle: { async digest(algorithm, bytes) {
    if (bytes[44] === incoming[44]) {
      hashingNew = true;
      await newGate;
    } else {
      await oldGate;
    }
    return webcrypto.subtle.digest(algorithm, bytes);
  } } };
  const app = setup(JSON.stringify(saved), { indexedDB: idb, audioLimit: original.length, crypto });
  t.after(() => { allowOld(); allowNew(); app.dom.window.close(); });
  Object.defineProperty(app.$('audio-file'), 'files', {
    value: [{ size: incoming.length, arrayBuffer: async () => incoming.buffer }],
  });
  app.$('audio-file').dispatchEvent(new app.window.Event('change'));
  await until(() => hashingNew);
  allowOld();
  await until(() => app.$('take-list').querySelectorAll('audio').length === 1);
  allowNew();
  await until(() => app.$('notice').textContent.includes('100 MiB') || app.productionState().takes.length === 2);
  assert.match(app.$('notice').textContent, /100 MiB/);
  assert.deepEqual(app.productionState().takes, saved.takes);
});

test('DOM v2: backing up during audio restoration cannot silently omit a saved WAV', async t => {
  const idb = new IDBFactory(), original = fixtureWav();
  const first = setup(JSON.stringify(singleProject()), { indexedDB: idb });
  t.after(() => first.dom.window.close());
  await importWav(first, original);
  const saved = first.productionState();
  const takePath = `takes/${saved.takes[0].take_id}.wav`;

  let release, validating = false;
  const gate = new Promise(resolve => { release = resolve; });
  const crypto = { subtle: { async digest(algorithm, bytes) {
    validating = true;
    await gate;
    return webcrypto.subtle.digest(algorithm, bytes);
  } } };
  const reopened = setup(JSON.stringify(saved), { indexedDB: idb, crypto });
  t.after(() => { release(); reopened.dom.window.close(); });
  await until(() => validating);
  reopened.click('draft-export-btn');
  await tick();
  const premature = reopened.downloads[0];
  if (premature) {
    const files = readStoredZip(new Uint8Array(await premature.blob.arrayBuffer()));
    assert.ok(files[takePath], 'earlier backup silently omits the WAV already stored in IndexedDB');
  }
  assert.equal(reopened.downloads.length, 0);
  assert.match(reopened.$('notice').textContent, /正在恢复浏览器录音/);

  release();
  await until(() => reopened.$('take-list').querySelector('audio'));
  reopened.click('draft-export-btn');
  await until(() => reopened.downloads.length === 1);
  const archive = readStoredZip(new Uint8Array(await reopened.downloads[0].blob.arrayBuffer()));
  assert.deepEqual(archive[takePath], original);
});

for (const replacement of ['cancel and requeue', 'replace project']) {
  test('DOM v2: delayed start cannot dispatch a new queue after ' + replacement, async t => {
    let hold = false, release;
    const dispatched = [];
    const status = {ok:true, json:async()=>({enabled:true, session_id:'queue-start-test'})};
    const app = setup(JSON.stringify(singleProject()), {service:true, fetch:async (url, options) => {
      if (url === '/api/dialogue/status') {
        if (hold) return new Promise(resolve => { release = resolve; });
        return status;
      }
      assert.equal(url, '/api/dialogue/generate');
      dispatched.push(JSON.parse(options.body));
      return {ok:false, status:400, json:async()=>({error:{message:'offline fixture'}})};
    }});
    t.after(() => app.dom.window.close());
    await tick(); submitCast(app);
    app.click('queue-missing-btn');
    assert.equal(app.$('queue-start-btn').disabled, false);
    const pending = () => JSON.parse(app.window.localStorage.getItem('minimax_dialogue_queue_v2')).filter(job=>job.status==='queued');
    const [original] = pending();

    hold = true;
    app.click('queue-start-btn');
    await until(() => typeof release === 'function');
    if (replacement === 'replace project') {
      app.click('import-btn');
      const other = singleProject();
      other.title = '另一份项目'; other.lines[0].text = '另一份项目的全新台词';
      app.input('import-text', JSON.stringify(other));
      app.click('preview-btn'); app.click('apply-import');
      await until(() => app.state()?.title === other.title);
      submitCast(app);
    } else app.click('queue-cancel-btn');
    app.click('queue-missing-btn');
    const [newJob] = pending();
    assert.ok(newJob && newJob.operation_id !== original.operation_id);
    hold = false; release(status);
    await until(() => dispatched.length > 0 || app.$('notice').textContent.includes('请重新点击开始'));
    assert.equal(dispatched.length, 0, 'The earlier start did not authorize the new queue');
    assert.equal(pending()[0].operation_id, newJob.operation_id);

    app.click('queue-start-btn');
    await until(() => dispatched.length === 1);
    assert.equal(dispatched[0].operation_id, newJob.operation_id);
  });
}

test('DOM: revisions queued during an active batch wait for a new Start', async t => {
  const bytes = fixtureWav(), digest = Buffer.from(await webcrypto.subtle.digest('SHA-256', bytes)).toString('hex');
  const calls = [];
  let release;
  const app = setup(JSON.stringify(singleProject()), {service:true, fetch:async (url, options) => {
    if (url === '/api/dialogue/status') return {ok:true,json:async()=>({enabled:true,session_id:'fixture'})};
    assert.equal(url, '/api/dialogue/generate');
    const payload = JSON.parse(options.body);
    calls.push(payload.text);
    if (calls.length === 1) await new Promise(resolve=>{ release = resolve; });
    return {ok:true,json:async()=>({operation_id:payload.operation_id,audio:{
      format:'wav',base64:Buffer.from(bytes).toString('base64'),sha256:digest
    }})};
  }});
  t.after(()=>app.dom.window.close());
  await tick(); submitCast(app);
  app.click('queue-missing-btn'); app.click('queue-start-btn');
  await until(()=>typeof release === 'function');
  app.input('text', '第二版未开始'); app.click('save-btn'); app.click('queue-missing-btn');
  const records = () => JSON.parse(app.window.localStorage.getItem('minimax_dialogue_queue_v2'));
  assert.deepEqual(records().map(j=>j.status), ['running','queued']);
  release();
  await until(()=>records()[0].status === 'done');
  assert.deepEqual(calls,[singleProject().lines[0].text]);
  assert.equal(records()[1].status,'queued');
  assert.equal(app.$('queue-start-btn').disabled,false);
  app.click('queue-start-btn');
  await until(()=>records()[1].status === 'done');
  assert.deepEqual(calls,[singleProject().lines[0].text,'第二版未开始']);
});

test('DOM: imported fractional cast speed survives other edits; out-of-range values cannot replace it', t => {
  const base = createProduction(createProject([{line_id:'VOICE_1', character:'旁白', text:'开场。'}]));
  const prior = assignVoice(base, '旁白', {voice_id:'male-qn-jingying', speed:1.23});
  const app = setup();
  t.after(() => app.dom.window.close());
  app.click('import-btn');
  app.input('import-text', JSON.stringify(prior));
  app.click('preview-btn');
  app.click('apply-import');
  assert.deepEqual(app.productionState(), prior);
  app.click('cast-btn');
  const form = app.$('cast-form'), speed = app.$('cast-speed');
  assert.equal(speed.value, '1.23');
  form.requestSubmit();
  assert.equal(app.$('cast-dialog').open, false, 'unchanged imported settings can be saved');
  assert.deepEqual(app.productionState(), prior);
  app.click('cast-btn');
  app.$('cast-pitch').value = '-2';
  form.requestSubmit();
  assert.equal(app.$('cast-dialog').open, false, 'a valid existing speed must not block a pitch edit');
  const edited = assignVoice(prior, '旁白', {pitch:-2});
  assert.deepEqual(app.productionState(), edited);

  app.click('cast-btn');
  for (const bad of ['0.49', '2.01', 'not-a-number', '']) {
    speed.value = bad;
    form.requestSubmit();
    assert.equal(app.$('cast-dialog').open, true);
    assert.deepEqual(app.productionState(), edited);
  }
  speed.value = '1.333';
  form.requestSubmit();
  assert.equal(app.$('cast-dialog').open, false);
  assert.deepEqual(app.productionState(), assignVoice(edited, '旁白', {speed:1.333}));
});

test('DOM: ZIP export waits for an in-flight WAV import instead of backing up the previous state', async t => {
  const app = setup(JSON.stringify(singleProject()));
  t.after(() => app.dom.window.close());
  const bytes = fixtureWav();
  let finishRead;
  Object.defineProperty(app.$('audio-file'), 'files', {value: [{
    size: bytes.length, arrayBuffer: () => new Promise(resolve => { finishRead = resolve; }),
  }]});
  app.$('audio-file').dispatchEvent(new app.window.Event('change'));
  app.click('draft-export-btn');
  await tick();
  assert.equal(app.downloads.length, 0);
  assert.match(app.$('notice').textContent, /录音操作/);
  finishRead(bytes.buffer);
  await until(() => app.$('audio-storage-status').textContent.includes('录音已保存'));
  app.click('draft-export-btn');
  await until(() => app.downloads.length === 1);
  const members = readStoredZip(new Uint8Array(await app.downloads[0].blob.arrayBuffer()));
  const historyPath = 'takes/' + app.productionState().takes[0].take_id + '.wav';
  assert.deepEqual(members[historyPath], bytes);
});

test('DOM: ZIP export is blocked while a fixture queue job is awaiting its result', async t => {
  let finish, posts = 0;
  const app = setup(JSON.stringify(singleProject()), {service: true, fetch: async (url) => {
    if (url === '/api/dialogue/status') return {ok:true, json:async () => ({enabled:true,session_id:'test'})};
    posts++;
    return new Promise(resolve => { finish = () => resolve({ok:false,status:503,json:async () => ({error:{message:'fixture'}})}); });
  }});
  t.after(() => app.dom.window.close());
  await tick(); submitCast(app); app.click('generate-line-btn');
  await until(() => posts === 1);
  app.click('draft-export-btn'); app.click('export-btn');
  await tick();
  assert.equal(app.downloads.length, 0);
  assert.match(app.$('notice').textContent, /录音操作/);
  finish();
  await until(() => app.$('queue-list').textContent.includes('fixture'));
  app.click('draft-export-btn');
  await until(() => app.downloads.length === 1);
});

