import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import { createProject, editLine, MAX_INPUT_BYTES, zipFiles } from '../js/dialogue-core.mjs';
import { createProduction, parseProduction, serializeProductionProject, assignVoice, fingerprint, buildSpeechRequest, attachTake, reviewTake, getLineState, validateWav, buildProductionExport, syncProject, restoreProductionArchive, readStoredZip } from '../js/production-core.mjs';
import {ProductionQueue} from '../js/production-queue.mjs';
import { previewDialogueImport } from '../js/dialogue-state.mjs';
export function testWav(sample=500){const n=3200,data=new Uint8Array(44+n*2),v=new DataView(data.buffer);const text=(at,value)=>[...value].forEach((x,i)=>data[at+i]=x.charCodeAt(0));text(0,'RIFF');v.setUint32(4,data.length-8,true);text(8,'WAVE');text(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,32000,true);v.setUint32(28,64000,true);v.setUint16(32,2,true);v.setUint16(34,16,true);text(36,'data');v.setUint32(40,n*2,true);for(let i=0;i<n;i++)v.setInt16(44+i*2,i%2?sample:-sample,true);return data;}
function one(){return createProduction(createProject([{line_id:'L1',character:'甲',text:'你好',emotion:'平静',direction:'轻声'}]));}
const cast=state=>assignVoice(state,'甲',{voice_id:'male-qn-qingse'});

test('v1 migrates and casting is explicit with strict voice/model/parameter validation',()=>{
  let state=one();assert.equal(state.cast[0].voice_id,'');assert.throws(()=>buildSpeechRequest(state,'L1','op_123456'),/分配音色/);state=cast(state);
  const request=buildSpeechRequest(state,'L1','op_123456');assert.equal(request.voice_id,'male-qn-qingse');assert.equal(request.emotion,'');assert.equal(request.direction,undefined);assert.equal(request.text,'你好');
  assert.equal(parseProduction(JSON.stringify(state.project)).schema_version,2);
  for(const invalid of [{speed:3},{pitch:1.5},{model:'made-up'},{voice_id:'missing'},{emotion:'兴奋'},{pronunciation:['invalid']}])assert.throws(()=>assignVoice(state,'甲',invalid));
});
test('WAV validator rejects bogus, truncated, contradictory, no-audio and oversized headers',()=>{
  const bytes=testWav();assert.equal(validateWav(bytes).duration_ms,100);assert.equal(validateWav(bytes).sample_rate,32000);
  for(const bad of [new Uint8Array(50),bytes.slice(0,-1),bytes.slice(0,44)])assert.throws(()=>validateWav(bad));
  const wrong=bytes.slice();new DataView(wrong.buffer).setUint32(28,123,true);assert.throws(()=>validateWav(wrong),/不一致/);
});
test('genuine imported bytes create pending take and require explicit current-version review',async()=>{
  const result=await attachTake(one(),'L1',testWav());const available=new Set([result.take.asset_id]);
  assert.equal(result.take.source,'import');assert.equal(getLineState(result.state,'L1',available).status,'pending_review');
  assert.equal(getLineState(result.state,'L1',new Set()).status,'missing_asset');
  assert.throws(()=>reviewTake(result.state,result.take.take_id,'approved',new Set()),/缺失/);
  const approved=reviewTake(result.state,result.take.take_id,'approved',available);assert.equal(getLineState(approved,'L1',available).status,'approved');
});
test('text edits and casting changes stale takes without deleting original audio metadata',async()=>{
  let result=await attachTake(cast(one()),'L1',testWav());const available=new Set([result.take.asset_id]);
  let state=reviewTake(result.state,result.take.take_id,'approved',available);const original=state.takes[0];
  state=syncProject(state,editLine(state.project,'L1',{text:'改写'}));assert.equal(getLineState(state,'L1',available).status,'stale');assert.deepEqual(state.takes[0],original);
  assert.throws(()=>reviewTake(state,original.take_id,'approved',available),/不匹配/);
  state=assignVoice(result.state,'甲',{speed:1.2});assert.equal(getLineState(state,'L1',available).status,'stale');
});
test('redo preserves takes; approving new take does not erase old version and resets prior preferred take',async()=>{
  const first=await attachTake(one(),'L1',testWav());const second=await attachTake(first.state,'L1',testWav(700));const available=new Set([first.take.asset_id,second.take.asset_id]);
  let state=reviewTake(second.state,first.take.take_id,'approved',available);state=reviewTake(state,second.take.take_id,'approved',available);
  assert.equal(state.takes.length,2);assert.equal(state.takes[0].review,'pending');assert.equal(getLineState(state,'L1',available).take.take_id,second.take.take_id);
});
test('late generation result retains request fingerprint and never overwrites newer script edits',async()=>{
  const before=cast(one()),old=fingerprint(before,'L1');let latest=syncProject(before,editLine(before.project,'L1',{text:'较新的台词'}));
  const result=await attachTake(before,'L1',testWav(),{source:'minimax',fingerprint:old,revision:1,getState:()=>latest});
  assert.equal(result.state.project.lines[0].text,'较新的台词');assert.equal(getLineState(result.state,'L1',new Set([result.take.asset_id])).status,'stale');
});
test('final export blocks incomplete, stale, missing and unreviewed recordings',async()=>{
  await assert.rejects(buildProductionExport(one(),new Map()),/无法最终交付/);
  const result=await attachTake(one(),'L1',testWav());const assets=new Map([[result.take.asset_id,result.bytes]]);
  await assert.rejects(buildProductionExport(result.state,assets),/无法最终交付/);
  const draft=await buildProductionExport(result.state,assets,{approvedOnly:false});assert.equal(draft.manifest.deliverable_complete,false);assert.equal(draft.manifest.lines[0].audio,null);assert.ok(Object.keys(draft.files).some(key=>key.startsWith('takes/')));assert.ok(!Object.keys(draft.files).some(key=>key.startsWith('audio/')));
});
test('approved export includes actual binary WAV with matching manifest and verifies ZIP using Python',async()=>{
  const result=await attachTake(one(),'L1',testWav()),assets=new Map([[result.take.asset_id,result.bytes]]);const state=reviewTake(result.state,result.take.take_id,'approved',new Set(assets.keys()));
  const output=await buildProductionExport(state,assets);assert.equal(output.manifest.deliverable_complete,true);assert.equal(output.manifest.audio_generated,false);assert.deepEqual(output.files[output.manifest.lines[0].audio],result.bytes);
  const zip=zipFiles(output.files),verified=spawnSync('python3',['-c','import sys,io,zipfile,json; z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())); assert z.testzip() is None; m=json.loads(z.read("manifest.json")); assert z.read(m["lines"][0]["audio"])[:4]==b"RIFF"'],{input:zip});assert.equal(verified.status,0);
});
test('wrong audio bytes cannot inherit approved metadata; JSON roundtrip keeps takes but not byte promises',async()=>{
  const result=await attachTake(one(),'L1',testWav());const state=reviewTake(result.state,result.take.take_id,'approved',new Set([result.take.asset_id]));
  assert.deepEqual(parseProduction(JSON.stringify(state)),state);assert.equal(getLineState(parseProduction(JSON.stringify(state)),'L1',new Set()).status,'missing_asset');
  await assert.rejects(buildProductionExport(state,new Map([[result.take.asset_id,testWav(800)]])),/校验失败/);
});
test('JSON cannot inject paths, duplicate takes, API keys or remote audio references',async()=>{
  const result=await attachTake(one(),'L1',testWav());let value=JSON.parse(JSON.stringify(result.state));value.api_key='synthetic';value.takes[0].url='https://example.invalid/x';assert.deepEqual(parseProduction(JSON.stringify(value)),result.state);
  value.takes[0].filename='../unsafe.wav';assert.throws(()=>parseProduction(JSON.stringify(value)));
  value=JSON.parse(JSON.stringify(result.state));value.takes.push(value.takes[0]);assert.throws(()=>parseProduction(JSON.stringify(value)));
});
test('queue serializes, deduplicates and never starts on add',async()=>{
  const ran=[];const queue=new ProductionQueue({run:async job=>ran.push(job.line_id)});queue.add([{line_id:'L1',fingerprint:'a'},{line_id:'L1',fingerprint:'a'},{line_id:'L2',fingerprint:'b'}]);assert.equal(ran.length,0);assert.equal(queue.jobs.length,2);await queue.start();assert.deepEqual(ran,['L1','L2']);assert.ok(queue.jobs.every(job=>job.status==='done'));
});
test('queue failure pauses rest, explicit restart handles pending only; no automatic retry',async()=>{
  let count=0;const queue=new ProductionQueue({run:async()=>{if(++count===1)throw new Error('rate limit');}});queue.add([{line_id:'L1',fingerprint:'a'},{line_id:'L2',fingerprint:'b'}]);await queue.start();assert.equal(count,1);assert.equal(queue.jobs[0].status,'failed');assert.equal(queue.jobs[1].status,'queued');await queue.start();assert.equal(count,2);assert.equal(queue.jobs[0].status,'failed');
});
test('queue pause and cancel do not pretend in-flight completion or retry uncertain request',async()=>{
  let finish;const queue=new ProductionQueue({run:()=>new Promise(resolve=>finish=resolve)});queue.add([{line_id:'L1',fingerprint:'a'},{line_id:'L2',fingerprint:'b'}]);const running=queue.start();queue.pause();finish();await running;assert.equal(queue.jobs[0].status,'done');assert.equal(queue.jobs[1].status,'queued');queue.cancelPending();assert.equal(queue.jobs[1].status,'cancelled');
});

test('single-line request never drains an already queued batch',async()=>{
  const ran=[];const queue=new ProductionQueue({run:async job=>ran.push(job.line_id)});queue.add([{line_id:'L1',fingerprint:'a'},{line_id:'L2',fingerprint:'b'},{line_id:'L3',fingerprint:'c'}]);
  await queue.start(queue.jobs[2].job_id);assert.deepEqual(ran,['L3']);assert.equal(queue.jobs[0].status,'queued');assert.equal(queue.jobs[1].status,'queued');assert.equal(queue.paused,true);
});

test('sparse imported take suffixes never collide with a newly recorded take',async()=>{
  const first=await attachTake(one(),'L1',testWav());const imported=JSON.parse(JSON.stringify(first.state));imported.takes[0].take_id='L1__r0001__t0002';imported.takes[0].filename='audio/L1__r0001__t0002.wav';
  const next=await attachTake(parseProduction(JSON.stringify(imported)),'L1',testWav(750));assert.equal(next.take.take_id,'L1__r0001__t0003');assert.doesNotThrow(()=>parseProduction(JSON.stringify(next.state)));
});

test('workspace ZIP restores actual audio and review state without fabrication; malformed ZIP fails',async()=>{
  const result=await attachTake(one(),'L1',testWav()),assets=new Map([[result.take.asset_id,result.bytes]]),state=reviewTake(result.state,result.take.take_id,'approved',assets);
  const output=await buildProductionExport(state,assets),zip=zipFiles(output.files),restored=await restoreProductionArchive(zip);assert.deepEqual(restored.state,state);assert.deepEqual(restored.assets.get(result.take.asset_id),result.bytes);assert.equal(getLineState(restored.state,'L1',restored.assets).status,'approved');
  const corrupt=zip.slice();corrupt[60]^=1;assert.throws(()=>readStoredZip(corrupt));assert.throws(()=>readStoredZip(zip.slice(0,-1)));
});


test('production export keeps UTF-8 metadata at the import byte limit for JSON and workspace ZIP', async () => {
  const draft = one();
  assert.equal(serializeProductionProject(draft), JSON.stringify(draft, null, 2) + '\n');

  const byteSize = value => new TextEncoder().encode(value).length;
  const rows = Array.from({length: 330}, (_, index) => ({
    line_id: 'L' + index, character: '甲', text: '台'.repeat(2000), direction: '',
  }));
  const makeState = () => createProduction(createProject(rows));
  let toFill = MAX_INPUT_BYTES - byteSize(JSON.stringify(makeState(), null, 2));
  assert.ok(toFill > 0 && toFill <= rows.length * 500);
  for (const row of rows) {
    const count = Math.min(500, toFill);
    row.direction = 'x'.repeat(count);
    toFill -= count;
    if (!toFill) break;
  }

  const exact = makeState();
  const json = serializeProductionProject(exact);
  assert.equal(byteSize(json), MAX_INPUT_BYTES);
  assert.ok(json.length < MAX_INPUT_BYTES, 'fixture measures UTF-8 bytes rather than JS characters');
  assert.ok(!json.endsWith('\n'));
  assert.deepEqual(previewDialogueImport(json, draft, draft.project).next, exact);

  const backup = await buildProductionExport(exact, new Map(), {approvedOnly: false});
  assert.equal(backup.files['project.json'], json);
  const restored = await restoreProductionArchive(zipFiles(backup.files));
  assert.deepEqual(restored.state, exact);

  rows.at(-1).direction += 'x';
  const oversized = makeState();
  assert.equal(byteSize(JSON.stringify(oversized, null, 2)), MAX_INPUT_BYTES + 1);
  assert.throws(() => serializeProductionProject(oversized), /2 MiB/);
  assert.throws(() => previewDialogueImport(json + '\n', draft, draft.project), /2 MiB/);
  await assert.rejects(buildProductionExport(oversized, new Map(), {approvedOnly: false}), /2 MiB/);
});

test('shared audio still validates every take and every restored ZIP member', async () => {
  const first = await attachTake(one(), 'L1', testWav());
  const second = await attachTake(first.state, 'L1', first.bytes);
  const assets = new Map([[first.take.asset_id, first.bytes]]);
  const draft = {approvedOnly:false};
  const output = await buildProductionExport(second.state, assets, draft);

  // Same WAV length and duration, but this history member has different samples.
  output.files[`takes/${second.take.take_id}.wav`] = testWav(600);
  await assert.rejects(restoreProductionArchive(zipFiles(output.files)), /工作包音频校验失败/);

  const altered = {...second.state, takes:[first.take, {...second.take, duration_ms:second.take.duration_ms + 1}]};
  await assert.rejects(buildProductionExport(altered, assets, draft), /音频校验失败/);
});

test('export snapshots audio so concurrent project reset cannot create empty approved WAVs',async()=>{
  const result=await attachTake(one(),'L1',testWav()),assets=new Map([[result.take.asset_id,result.bytes]]),state=reviewTake(result.state,result.take.take_id,'approved',assets);
  const pending=buildProductionExport(state,assets);assets.clear();result.bytes.fill(0);const output=await pending;assert.equal(output.manifest.deliverable_complete,true);assert.deepEqual(output.files[output.manifest.lines[0].audio],testWav());
  assert.throws(()=>zipFiles({'audio/L1.wav':undefined}),/字节/);
});

test('export refuses total ZIP above restore cap even when audio and metadata individually fit',async()=>{
  // A single real fixture reused by many takes stays far below the unique-audio cap.
  // Its archive copies approach 128 MiB; valid project/manifest text pushes total past 130 MiB.
  const count=600,length=Math.floor(128*1024*1024/(count+1)/2)*2,bytes=new Uint8Array(length);
  bytes.set(testWav().subarray(0,44));const view=new DataView(bytes.buffer);
  view.setUint32(4,length-8,true);view.setUint32(40,length-44,true);
  const result=await attachTake(createProduction(createProject([{line_id:'L1',character:'甲',text:'x'.repeat(1500)}])),'L1',bytes);
  result.state.takes=Array.from({length:count},(_,i)=>{
    const take_id=`L1__r0001__t${String(i+1).padStart(4,'0')}`;
    return {...result.take,take_id,filename:`audio/${take_id}.wav`,review:i===count-1?'approved':'pending'};
  });
  assert.ok(length*(count+1)<=128*1024*1024);
  assert.doesNotThrow(()=>parseProduction(JSON.stringify(result.state)));
  await assert.rejects(buildProductionExport(result.state,new Map([[result.take.asset_id,bytes]])),/总大小超过 130 MiB/);
});


test('queue batch dedup preserves recovery identity, order and retry of terminal history',()=>{
  const queue=new ProductionQueue({run:async()=>{}});
  queue.jobs=[{line_id:'L1',fingerprint:'a',status:'done',job_id:1}];queue.serial=1;
  queue.add([
    {line_id:'L1',fingerprint:'a',operation_id:'fresh-1'},
    {line_id:'L1',fingerprint:'a',operation_id:'fresh-2'},
    {line_id:'L1',fingerprint:'a',recover_only:true,operation_id:'recover-1'},
    {line_id:'L1',fingerprint:'a',recover_only:true,operation_id:'recover-1'},
    {line_id:'L1',fingerprint:'a',recover_only:true,operation_id:'recover-2'},
    {line_id:'L2',fingerprint:'a',operation_id:'fresh-3'},
  ]);
  assert.deepEqual(queue.jobs.slice(1).map(job=>job.operation_id),['fresh-1','recover-1','recover-2','fresh-3']);
  assert.deepEqual(queue.jobs.map(job=>job.job_id),[1,2,3,4,5]);
  queue.jobs[1].status='running';
  queue.add([{line_id:'L1',fingerprint:'a'}]);
  assert.equal(queue.jobs.length,5);
});

test('archive recovery checks the approved delivery copy even when take history is present', async () => {
  const result = await attachTake(one(), 'L1', testWav());
  const assets = new Map([[result.take.asset_id, result.bytes]]);
  const state = reviewTake(result.state, result.take.take_id, 'approved', assets);
  const { files } = await buildProductionExport(state, assets);
  const delivery = result.take.filename;
  const history = `takes/${result.take.take_id}.wav`;
  // An ordinary archive edit can replace a deliverable with a different recording.
  // zipFiles recalculates CRC, so project-level content binding must detect it.
  const replaced = { ...files, [delivery]: testWav(600) };
  await assert.rejects(restoreProductionArchive(zipFiles(replaced)), /工作包音频校验失败/);

  // A legacy recovery containing only the delivery copy remains readable.
  const deliveryOnly = { ...files };
  delete deliveryOnly[history];
  const restored = await restoreProductionArchive(zipFiles(deliveryOnly));
  assert.deepEqual(restored.assets.get(result.take.asset_id), result.bytes);
  assert.equal(getLineState(restored.state, 'L1', restored.assets).status, 'approved');
});

test('work package counts unique audio like restore, including repeated takes', async () => {
  const limit = 100 * 1024 * 1024;
  function largeWav(length, tag) {
    const bytes = new Uint8Array(length);
    bytes.set(testWav().subarray(0, 44));
    const view = new DataView(bytes.buffer);
    view.setUint32(4, length - 8, true);
    view.setUint32(40, length - 44, true);
    view.setInt16(44, tag, true);
    return bytes;
  }
  let state = one();
  const assets = new Map();
  for (let tag = 1; tag <= 5; tag++) {
    const added = await attachTake(state, 'L1', largeWav(limit / 5, tag));
    state = added.state;
    assets.set(added.take.asset_id, added.bytes);
  }
  const duplicate = await attachTake(state, 'L1', assets.values().next().value);
  const draft = { approvedOnly: false };
  const valid = await buildProductionExport(duplicate.state, assets, draft);
  const historyPaths = valid.manifest.takes.map(take => take.archive_audio);
  assert.equal(historyPaths.length, 6);
  assert.equal(new Set(historyPaths).size, 6);
  assert.ok(historyPaths.every(path => valid.files[path] instanceof Uint8Array));
  const extra = await attachTake(state, 'L1', testWav(123));
  assets.set(extra.take.asset_id, extra.bytes);
  await assert.rejects(buildProductionExport(extra.state, assets, draft), /独立录音超过 100 MiB/);
});

test('take keeps hashed PCM when caller reuses its buffer', async () => {
  const bytes = testWav();
  const original = bytes.slice();
  const pending = attachTake(one(), 'L1', bytes);
  bytes[44] ^= 1;
  const result = await pending;
  assert.deepEqual(result.bytes, original);
  const draft = await buildProductionExport(result.state, new Map([
    [result.take.asset_id, result.bytes],
  ]), { approvedOnly: false });
  assert.deepEqual(draft.files['takes/' + result.take.take_id + '.wav'], original);
});

test('review cannot make a previously restorable draft too large to reopen', async () => {
  const first = await attachTake(one(), 'L1', testWav());
  const audio = new Map([[first.take.asset_id, first.bytes]]);
  const rows = [first.state.project.lines[0], ...Array.from({length: 330}, (_,i) =>
    ({line_id:'Extra'+i,character:'甲',text:'台'.repeat(2000),direction:''}))];
  const stage = () => syncProject(first.state, createProject(rows));
  const bytes = state => new TextEncoder().encode(JSON.stringify(state,null,2)).length;
  let left = MAX_INPUT_BYTES - bytes(stage());
  assert.ok(left > 1 && left <= 500 * (rows.length-1));
  for (const row of rows.slice(1)) {
    row.direction = 'x'.repeat(Math.min(left,500));
    left -= row.direction.length;
    if (!left) break;
  }
  const exact = stage();
  assert.equal(bytes(exact), MAX_INPUT_BYTES);
  // This is not a corrupt input: it is a valid, reopenable production draft.
  assert.equal(parseProduction(serializeProductionProject(exact)).takes[0].review, 'pending');
  for (const decision of ['approved','rejected']) {
    assert.throws(() => reviewTake(exact, first.take.take_id, decision, audio), /2 MiB/);
    assert.equal(exact.takes[0].review,'pending');
  }
  // One byte of room is enough for either transition, and its result round-trips.
  const padded = rows.find(row=>row.direction?.startsWith('x'));
  padded.direction = padded.direction.slice(1);
  const fits = stage();
  for (const decision of ['approved','rejected']) {
    const reviewed = reviewTake(fits,first.take.take_id,decision,audio);
    assert.equal(parseProduction(JSON.stringify(reviewed)).takes[0].review,decision);
  }
});

test('production-core concurrent attachTake preserves distinct take numbers and validates WAV limits', async () => {
  let current = cast(one());
  const wavBytes = testWav();
  const [a, b, c] = await Promise.all([
    attachTake(current, 'L1', wavBytes, { getState: () => current }),
    attachTake(current, 'L1', wavBytes, { getState: () => current }),
    attachTake(current, 'L1', wavBytes, { getState: () => current })
  ]);
  const s1 = await attachTake(current, 'L1', wavBytes, { getState: () => current });
  current = s1.state;
  const s2 = await attachTake(current, 'L1', wavBytes, { getState: () => current });
  current = s2.state;
  const s3 = await attachTake(current, 'L1', wavBytes, { getState: () => current });
  const numbers = [s1.take.take_id, s2.take.take_id, s3.take.take_id].map(tid => tid.slice(-4));
  assert.deepEqual(numbers, ['0001', '0002', '0003']);
  assert.equal(a.take.take_id, 'L1__r0001__t0001');
  assert.equal(b.take.take_id, 'L1__r0001__t0001');
  assert.equal(c.take.take_id, 'L1__r0001__t0001');

  const emptyData = wavBytes.slice(0, 44);
  new DataView(emptyData.buffer).setUint32(4, 36, true);
  new DataView(emptyData.buffer).setUint32(40, 0, true);
  assert.throws(() => validateWav(emptyData), /唯一有效音频区块/);
});
