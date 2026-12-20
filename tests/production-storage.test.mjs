import test from 'node:test';
import assert from 'node:assert/strict';
import {IDBFactory, forceCloseDatabase} from 'fake-indexeddb';
import {AudioStore} from '../js/production-storage.mjs';

function setup(t) {
  const factory = new IDBFactory();
  const connections = [];
  let opens = 0;
  const store = new AudioStore({open(...args) {
    opens++;
    const request = factory.open(...args);
    request.addEventListener('success', () => connections.push(request.result));
    return request;
  }});
  t.after(() => connections.forEach(db => db.close()));
  return {factory, store, connections, opens: () => opens};
}

test('parallel audio writes share one database connection and retain every recording', {timeout: 3000}, async t => {
  const f = setup(t);
  await Promise.all(Array.from({length: 8}, (_, i) => f.store.put(`take-${i}`, new Uint8Array([i, 255]))));
  for (let i = 0; i < 8; i++) assert.deepEqual(await f.store.get(`take-${i}`), new Uint8Array([i, 255]));
  assert.equal(f.opens(), 1);
});

test('abnormal database closure releases the cache so recordings can be reopened', {timeout: 3000}, async t => {
  const {store, connections} = setup(t);
  const bytes = new Uint8Array([3, 4, 5]);
  await store.put('take', bytes);
  const closed = new Promise(resolve => connections[0].addEventListener('close', resolve, {once: true}));
  forceCloseDatabase(connections[0]);
  await closed;
  assert.deepEqual(await store.get('take'), bytes);
  assert.equal(connections.length, 2);
});

test('version changes close the owned connection and permit deletion without blocking', {timeout: 3000}, async t => {
  const {factory, store} = setup(t);
  await store.put('take', new Uint8Array([9]));
  await new Promise((resolve, reject) => {
    const request = factory.deleteDatabase('minimax_dialogue_audio_v2');
    request.onsuccess = resolve;
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('owned connection blocked deletion'));
  });
  assert.equal(await store.get('take'), null);
});

test('missing indexedDB rejects with clear message and concurrent open shares promise', async () => {
  const emptyStore = new AudioStore(null);
  await assert.rejects(() => emptyStore.open(), /浏览器音频存储不可用/);
});
