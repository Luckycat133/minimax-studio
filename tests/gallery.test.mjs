import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { JSDOM } from 'jsdom';

const sources = [
  'model-adapters.js',
  'models.js',
  'utils.js',
  'templates.js',
  'workbench-mode.js',
  'workbench-session.js',
  'works-gallery.js',
  'config-panel.js',
  'result-viewer.js',
  'studio-runner.js',
  'workbench-generation.js',
  'app.js'
].map(file => readFileSync(new URL(`../js/${file}`, import.meta.url), 'utf8')).join('\n');

function gallery(works) {
  const dom = new JSDOM('<div id="works-modal"><div id="works-content"></div></div>');
  const document = dom.window.document;
  const notices = [];
  const backend = { getWorks: async () => ({ data: { works } }) };
  const { App, WORKBENCH_MODE } = runInNewContext(`${sources}\nUtils.showToast = (...args) => notices.push(args);\n({ App, WORKBENCH_MODE })`, {
    document: {
      addEventListener() {},
      createElement: document.createElement.bind(document),
      getElementById: document.getElementById.bind(document)
    },
    backendApi: backend, notices, confirm: () => true
  });
  const app = Object.create(App.prototype);
  Object.assign(app, { mode: WORKBENCH_MODE.LEGACY_BACKEND, user: {}, worksModal: document.querySelector('#works-modal') });
  const ids = () => [...document.querySelectorAll('.work-item')].map(node => node.dataset.id);
  return { app, backend, document, notices, ids, window: dom.window, close: () => dom.window.close() };
}

const works = [
  { id: 1, work_type: 'image', title: 'Cloud image', created_at: '2026-11-29T12:00:00Z' },
  { id: 2, work_type: 'music', prompt: 'Cloud song', created_at: 'invalid' },
  { id: 3, work_type: 'music' }
];

test('gallery composes filters without replacing controls or narrowing its source', async t => {
  const fixture = gallery(structuredClone(works));
  t.after(fixture.close);
  const { app, document, ids, window } = fixture;
  await app.showWorksModal();
  assert.doesNotMatch(document.querySelector('#works-list').textContent, /Invalid Date/);
  assert.match(document.querySelector('[data-id="1"] .work-meta').textContent, /2026/);
  const search = document.querySelector('#works-search');
  const type = document.querySelector('#works-type-filter');
  assert.equal(type.getAttribute('onchange'), null);
  assert.equal(search.getAttribute('oninput'), null);
  type.value = 'music';
  type.dispatchEvent(new window.Event('change', { bubbles: true }));
  search.value = 'CLOUD';
  search.dispatchEvent(new window.Event('input', { bubbles: true }));
  assert.deepEqual(ids(), ['2']);
  assert.equal(app._allWorks.length, 3);
  assert.equal(document.querySelector('#works-search'), search);
  assert.equal(document.querySelector('#works-type-filter'), type);
  app.searchWorks('absent');
  assert.deepEqual(ids(), []);
  app.searchWorks('');
  assert.deepEqual(ids(), ['2', '3']);
  app.filterWorks('');
  assert.deepEqual(ids(), ['1', '2', '3']);
});

test('failed favorite and delete leave the source and active filters intact', async t => {
  const fixture = gallery(structuredClone(works));
  t.after(fixture.close);
  const { app, backend, ids, notices, document } = fixture;
  await app.showWorksModal();
  app.filterWorks('music');
  app.searchWorks('cloud');
  const before = JSON.stringify(app._allWorks);
  const fail = async () => { throw new Error('fixture write rejected'); };
  backend.updateWork = fail;
  backend.deleteWork = fail;
  await app.toggleFavorite('2', true);
  await app.deleteWork('2');
  assert.equal(JSON.stringify(app._allWorks), before);
  assert.deepEqual(ids(), ['2']);
  assert.equal(document.querySelector('#works-type-filter').value, 'music');
  assert.equal(document.querySelector('#works-search').value, 'cloud');
  assert.deepEqual(notices.map(notice => Array.from(notice)), [
    ['fixture write rejected', 'error'], ['fixture write rejected', 'error']
  ]);
});

test('empty fetches and refreshed works preserve controls and active filters', async t => {
  const fixture = gallery([]);
  t.after(fixture.close);
  const { app, backend, document, ids } = fixture;
  await app.showWorksModal();
  assert.ok(document.querySelector('#works-search'));
  assert.ok(document.querySelector('#works-type-filter'));
  app.filterWorks('music');
  app.searchWorks('cloud');
  backend.getWorks = async () => ({ data: { works: structuredClone(works) } });
  await app.showWorksModal();
  assert.deepEqual(ids(), ['2']);
  assert.equal(document.querySelector('#works-type-filter').value, 'music');
  assert.equal(document.querySelector('#works-search').value, 'cloud');
});

test('gallery presents only the most recently selected work, regardless of fetch order', async t => {
  const f = gallery(structuredClone(works));
  t.after(f.close);
  await f.app.showWorksModal();
  const pending = new Map(), presented = [];
  f.backend.getWork = id => new Promise(resolve => pending.set(id, resolve));
  const controller = f.app._ensureGallery();
  controller.onSwitchModel = () => true;
  controller.onRenderStoredWork = value => presented.push(value.id);
  const one = f.app.viewWork('1');
  const two = f.app.viewWork('2');
  pending.get('2')({data: { id:'2',work_type:'music',result_data:'second' }});
  await two;
  pending.get('1')({data: { id:'1',work_type:'image',result_data:'first' }});
  await one;
  assert.deepEqual(presented, ['2']);
});

test('closing and reopening gallery suppresses obsolete result and error, not a fresh view', async t => {
  const f = gallery(structuredClone(works));
  t.after(f.close);
  await f.app.showWorksModal();
  const pending = new Map(), presented = [];
  f.backend.getWork = id => new Promise((resolve,reject) => pending.set(id, {resolve,reject}));
  const controller = f.app._ensureGallery();
  controller.onSwitchModel = () => true;
  controller.onRenderStoredWork = value => presented.push(value.id);
  const one = f.app.viewWork('1');
  f.app.closeWorksModal();
  await f.app.showWorksModal();
  pending.get('1').reject(new Error('obsolete fetch'));
  await one;
  assert.deepEqual(f.notices, []);
  const two = f.app.viewWork('2');
  pending.get('2').resolve({data:{id:'2',work_type:'music',result_data:'current'}});
  await two;
  assert.deepEqual(presented,['2']);
});
