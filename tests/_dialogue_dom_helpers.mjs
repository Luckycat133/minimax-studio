/** DOM-level behavior tests, not a substitute for visual/real-browser acceptance. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { webcrypto } from 'node:crypto';
import { createProject, exportFiles, sampleProject, zipFiles } from '../js/dialogue-core.mjs';
import { assignVoice, buildProductionExport, createProduction, readStoredZip } from '../js/production-core.mjs';
const { JSDOM } = createRequire(import.meta.url)('jsdom');
const html = readFileSync(new URL('../dialogue.html', import.meta.url), 'utf8');
const { IDBFactory } = createRequire(import.meta.url)('fake-indexeddb');
const bundlePath=join(mkdtempSync(join(tmpdir(),'minimax-dom-bundle-')),'preview.html');
execFileSync('python3',['scripts/build_offline.py',bundlePath]);
const bundleHTML=readFileSync(bundlePath,'utf8');
const bundleScript=new JSDOM(bundleHTML).window.document.querySelector('script').textContent;
const tick=()=>new Promise(resolve=>setTimeout(resolve,25));
function setup(saved, options={}) {
  const dom = new JSDOM(html, { url: 'https://offline.test/dialogue.html', runScripts: 'outside-only' });
  const { window } = dom;
  window.TextEncoder = TextEncoder; window.TextDecoder=TextDecoder; window.indexedDB=options.indexedDB ?? new IDBFactory(); Object.defineProperty(window,'crypto',{value:options.crypto ?? webcrypto}); window.confirm = () => false;
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  window.HTMLDialogElement.prototype.close = function () { this.open = false; };
  const blobs = [], downloads = [];
  window.Blob = Blob; window.URL.createObjectURL = blob => { blobs.push(blob); return `blob:${blobs.length}`; };
  window.URL.revokeObjectURL = () => {};
  window.HTMLAnchorElement.prototype.click = function () { downloads.push({ filename: this.download, blob: blobs.at(-1) }); };
  window.fetch = options.fetch ?? (() => { throw new Error('Network is forbidden in these tests'); });
  if(options.service)window.document.body.dataset.localService='true';
  if (typeof saved === 'string') window.localStorage.setItem('minimax_studio_production_v2', saved);
  if (options.queueRaw !== undefined) window.localStorage.setItem('minimax_dialogue_queue_v2', options.queueRaw);
  else if (options.queue) window.localStorage.setItem('minimax_dialogue_queue_v2', JSON.stringify(options.queue));
  window.eval(options.audioLimit === undefined ? bundleScript
    : bundleScript
      .replaceAll('> 100 * 1024 * 1024', '> ' + options.audioLimit)
      .replaceAll('MAX_WORKSPACE_AUDIO_BYTES = 100 * 1024 * 1024', 'MAX_WORKSPACE_AUDIO_BYTES = ' + options.audioLimit));
  const $ = id => window.document.getElementById(id);
  const input = (id, value) => { $(id).value = value; $(id).dispatchEvent(new window.Event('input', { bubbles: true })); };
  const click = id => $(id).click();
  const productionState = () => JSON.parse(window.localStorage.getItem('minimax_studio_production_v2'));
  const state = () => productionState()?.project;
  return { dom, window, $, input, click, state, productionState, downloads };
}
const castNames = ['旁白', '旁\n白', '旁\r\n白', '旁\r白', '旁\\n白'];
function castFixture(names = castNames) {
  const rows = names.map((character, index) => ({ line_id: 'ROW_' + index, character, text: '离线台词' }));
  return createProduction(createProject(rows));
}
function fixtureWav(){const bytes=new Uint8Array(6444),view=new DataView(bytes.buffer),tag=(at,s)=>[...s].forEach((c,i)=>bytes[at+i]=c.charCodeAt(0));tag(0,'RIFF');view.setUint32(4,bytes.length-8,true);tag(8,'WAVE');tag(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,32000,true);view.setUint32(28,64000,true);view.setUint16(32,2,true);view.setUint16(34,16,true);tag(36,'data');view.setUint32(40,6400,true);for(let i=44;i<bytes.length;i+=2)view.setInt16(i,i%4?500:-500,true);return bytes;}
async function until(check){for(let i=0;i<60;i++){if(check())return;await tick();}assert.fail('Expected DOM state did not arrive');}
function singleProject(count=1){const source=sampleProject();source.lines=source.lines.slice(0,count);return source;}
function submitCast(app){app.click('cast-btn');app.$('cast-voice').value='male-qn-qingse';app.$('cast-form').dispatchEvent(new app.window.Event('submit',{cancelable:true,bubbles:true}));}
async function importWav(app,bytes=fixtureWav()){
  Object.defineProperty(app.$('audio-file'),'files',{configurable:true,value:[{size:bytes.length,arrayBuffer:async()=>bytes.buffer}]});
  app.$('audio-file').dispatchEvent(new app.window.Event('change'));await until(()=>app.productionState()?.takes?.length>0);await tick();
}
export { JSDOM, html, IDBFactory, webcrypto, bundleScript, tick, setup, castNames, castFixture, createProduction, fixtureWav, until, singleProject, submitCast, importWav };
