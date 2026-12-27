import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import {
  hasUniqueHeader,
  isLoopbackHostValid,
  isSameLoopbackOrigin,
  readBoundedJson,
  DANGEROUS_KEYS as LOOPBACK_DANGEROUS_KEYS,
  hasDangerousKey as loopbackHasDangerousKey
} from '../server/loopback-http.mjs';

import {
  parseProduction,
  createProduction,
  DANGEROUS_KEYS,
  hasDangerousKey
} from '../js/production-core.mjs';
import {
  restoreQueueRecords
} from '../js/dialogue-state.mjs';

const require = createRequire(import.meta.url);
const models = require('../js/models.js');
const { WORKBENCH_MODE } = require('../js/workbench-mode.js');
const { WorkbenchSessionController } = require('../js/workbench-session.js');
const { WorksGalleryController } = require('../js/works-gallery.js');
const {
  ConfigPanelController,
  isAcceptedFileType,
  populateMusicLyricsFields
} = require('../js/config-panel.js');
const { BlobUrlRegistry, ResultViewer } = require('../js/result-viewer.js');
const { StudioOperationRunner } = require('../js/studio-runner.js');

function setupDomGlobals(html) {
  const dom = new JSDOM(html, { url: 'http://127.0.0.1:4174/' });
  globalThis.document = dom.window.document;
  globalThis.Event = dom.window.Event;
  globalThis.requestAnimationFrame = cb => setTimeout(cb, 0);
  const Utils = require('../js/utils.js');
  globalThis.Utils = Utils;
  const Templates = require('../js/templates.js');
  return { dom, Utils, Templates };
}

test('config-panel adversarial: MIME allowlist, oversize reset, and FileReader race invalidation', t => {
  const { dom, Templates } = setupDomGlobals('<div id="config-panel"></div>');
  t.after(() => dom.window.close());

  assert.equal(isAcceptedFileType('image/png', 'image/jpeg,image/png,image/jpg'), true);
  assert.equal(isAcceptedFileType('image/jpeg', 'image/jpeg,image/png,image/jpg'), true);
  assert.equal(isAcceptedFileType('image/svg+xml', 'image/jpeg,image/png,image/jpg'), false);
  assert.equal(isAcceptedFileType('text/plain', 'image/jpeg,image/png,image/jpg'), false);

  const toasts = [];
  const container = dom.window.document.getElementById('config-panel');
  const controller = new ConfigPanelController({
    container,
    templates: Templates,
    onToast: (msg, type) => toasts.push([msg, type])
  });

  controller.render(models.MODEL_CONFIGS.image);
  const seedInput = container.querySelector('[data-key="seed"]');
  assert.equal(seedInput.getAttribute('min'), '0');

  const modeSelect = container.querySelector('[data-key="mode"]');
  const refGroup = container.querySelector('[data-param="subject_reference_image"]');
  assert.equal(refGroup.classList.contains('hidden'), true);
  modeSelect.value = 'i2i';
  modeSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  assert.equal(refGroup.classList.contains('hidden'), false);

  // Mock FileReader to control async completion order
  const pendingReaders = [];
  const OriginalFileReader = globalThis.FileReader;
  globalThis.FileReader = class FakeFileReader {
    readAsDataURL(file) { pendingReaders.push({ reader: this, file }); }
  };
  t.after(() => { globalThis.FileReader = OriginalFileReader; });

  const fileInput = container.querySelector('[data-key="subject_reference_image"]');

  // 1. Disallowed SVG type (e.g. via drag-and-drop) is rejected immediately
  Object.defineProperty(fileInput, 'files', {
    configurable: true,
    value: [{ name: 'vector.svg', type: 'image/svg+xml', size: 128 }]
  });
  controller.handleFileInput(fileInput, models.MODEL_CONFIGS.image);
  assert.equal(controller.uploadedImageData, null);
  assert.equal(pendingReaders.length, 0);
  assert.match(toasts.at(-1)[0], /不支持的文件格式/);

  // 2. Oversized PNG clears state without reading
  Object.defineProperty(fileInput, 'files', {
    configurable: true,
    value: [{ name: 'huge.png', type: 'image/png', size: 11 * 1024 * 1024 }]
  });
  controller.handleFileInput(fileInput, models.MODEL_CONFIGS.image);
  assert.equal(controller.uploadedImageData, null);
  assert.equal(pendingReaders.length, 0);
  assert.equal(toasts.at(-1)[0], '文件大小超过限制');

  // 3. Stale FileReader finishing AFTER reset() cannot repopulate uploadedImageData
  Object.defineProperty(fileInput, 'files', {
    configurable: true,
    value: [{ name: 'first.png', type: 'image/png', size: 512 }]
  });
  controller.handleFileInput(fileInput, models.MODEL_CONFIGS.image);
  assert.equal(pendingReaders.length, 1);
  controller.reset(models.MODEL_CONFIGS.image);
  pendingReaders[0].reader.onload({ target: { result: 'data:image/png;base64,AAAA' } });
  assert.equal(controller.uploadedImageData, null);

  // 4. Valid in-sequence PNG upload populates uploadedImageData and renders safe DOM nodes
  Object.defineProperty(fileInput, 'files', {
    configurable: true,
    value: [{ name: '<img onerror=alert(1)>.png', type: 'image/png', size: 512 }]
  });
  controller.handleFileInput(fileInput, models.MODEL_CONFIGS.image);
  pendingReaders[1].reader.onload({ target: { result: 'data:image/png;base64,iVBORw0KGgo=' } });
  assert.equal(controller.uploadedImageData, 'data:image/png;base64,iVBORw0KGgo=');
  const uploadArea = fileInput.nextElementSibling;
  assert.equal(uploadArea.querySelectorAll('img').length, 1);
  assert.equal(uploadArea.querySelector('.file-upload-name').textContent, '<img onerror=alert(1)>.png');

  // 5. Synchronous music lyrics transfer updates values and char counters without timers
  controller.render(models.MODEL_CONFIGS.music);
  populateMusicLyricsFields(container, { lyrics: '[Verse]\nNeon rain', styleTags: 'Synthwave, Chill' });
  assert.equal(container.querySelector('[data-key="lyrics"]').value, '[Verse]\nNeon rain');
  assert.equal(container.querySelector('[data-key="prompt"]').value, 'Synthwave, Chill');
  assert.match(container.querySelector('[data-count-for="lyrics"]').textContent, /^17 \/ 3500$/);
});

test('result-viewer & utils adversarial: blob URL revocation on error/empty, lightbox scheme guard, and XSS-safe toast/overlay', t => {
  const { dom, Utils, Templates } = setupDomGlobals(`
    <div id="toast-container"></div>
    <div id="quota-display"></div>
    <div id="result-empty"></div>
    <div id="result-content"></div>
    <div id="image-lightbox"><img id="lightbox-image" src=""></div>
  `);
  t.after(() => dom.window.close());
  const doc = dom.window.document;

  Utils.showToast('<img src=x onerror=alert(1)>', 'error', 50000);
  const toast = doc.querySelector('#toast-container .toast');
  assert.equal(toast.querySelectorAll('img').length, 0);
  assert.equal(toast.querySelector('.toast-message').textContent, '<img src=x onerror=alert(1)>');
  toast._dismiss?.();

  const overlay = Utils.createLoadingOverlay('<script>alert(1)</script>');
  assert.equal(overlay.querySelectorAll('script').length, 0);
  assert.equal(overlay.querySelector('.loading-text').textContent, '<script>alert(1)</script>');
  overlay._cleanup();

  const created = [];
  const revoked = [];
  const registry = new BlobUrlRegistry({
    createUrl: () => { const u = `blob:mock-${created.length + 1}`; created.push(u); return u; },
    revokeUrl: u => revoked.push(u)
  });

  const viewer = new ResultViewer({
    resultEmpty: doc.getElementById('result-empty'),
    resultContent: doc.getElementById('result-content'),
    quotaDisplay: doc.getElementById('quota-display'),
    lightbox: doc.getElementById('image-lightbox'),
    lightboxImage: doc.getElementById('lightbox-image'),
    templates: Templates,
    blobRegistry: registry,
    mediaApi: {
      getMimeType: () => 'audio/wav',
      getMediaUrl: v => (typeof v === 'string' && v.startsWith('https://') ? v : null),
      hexToBlob: () => new Blob([new Uint8Array([1, 2])], { type: 'audio/wav' })
    }
  });

  viewer.renderResult('speech', { audioHex: '0102' }, { audio_format: 'wav' });
  assert.deepEqual(created, ['blob:mock-1']);
  assert.deepEqual(revoked, []);

  // Rendering an error immediately revokes previous audio blob URL
  viewer.renderError('合成失败');
  assert.deepEqual(revoked, ['blob:mock-1']);

  viewer.renderResult('music', { audioHex: '0102' }, { audio_format: 'wav' });
  assert.deepEqual(created, ['blob:mock-1', 'blob:mock-2']);
  viewer.showEmpty();
  assert.deepEqual(revoked, ['blob:mock-1', 'blob:mock-2']);

  // Lightbox rejects javascript:, vbscript:, data:text/html, and SVG data URLs
  viewer.openLightbox('javascript:alert(1)');
  assert.equal(doc.getElementById('image-lightbox').classList.contains('open'), false);
  viewer.openLightbox('vbscript:msgbox(1)');
  assert.equal(doc.getElementById('image-lightbox').classList.contains('open'), false);
  viewer.openLightbox('data:text/html,<script>alert(1)</script>');
  assert.equal(doc.getElementById('image-lightbox').classList.contains('open'), false);
  viewer.openLightbox('data:image/svg+xml;base64,PHN2Zz4=');
  assert.equal(doc.getElementById('image-lightbox').classList.contains('open'), false);
  viewer.openLightbox('https://cdn.example.test/ok.png');
  assert.equal(doc.getElementById('image-lightbox').classList.contains('open'), true);
  viewer.closeLightbox();
  assert.equal(doc.getElementById('lightbox-image').getAttribute('src'), '');

  // Prototype-pollution keys are rejected during production & queue hydration
  const baseJson = JSON.stringify(createProduction());
  const protoPayload = baseJson.replace('"schema_version":2', '"__proto__":{"polluted":true},"schema_version":2');
  assert.throws(() => parseProduction(protoPayload), /非法键名/);
  const memStorage = {
    data: new Map([['minimax_dialogue_queue_v2', '[{"__proto__":{"polluted":true}}]']]),
    getItem(k) { return this.data.get(k) ?? null; },
    setItem(k, v) { this.data.set(k, v); },
    removeItem(k) { this.data.delete(k); }
  };
  const restoredQueue = restoreQueueRecords(memStorage);
  assert.equal(restoredQueue.jobs.length, 0);
  assert.ok(restoredQueue.queueStorageBlocked);
});

test('session, gallery & studio-runner adversarial: fail-closed non-legacy isolation, double-submit lock, stale works guard, and cancel race', async t => {
  const { dom, Utils, Templates } = setupDomGlobals(`
    <div id="auth-modal">
      <div id="auth-modal-title"></div>
      <input id="auth-email" value="user@example.com">
      <input id="auth-password" value="Password1!">
      <input id="auth-username" value="tester">
      <div id="auth-error"></div>
      <button id="auth-submit-btn"></button>
      <span id="auth-switch-text"></span>
      <a id="auth-switch-link"></a>
      <div id="auth-username-group"></div>
    </div>
    <div id="user-menu"></div><span id="user-name"></span>
    <div id="api-status"><span class="status-dot"></span><span></span></div>
    <div id="works-modal"><div id="works-content"></div></div>
    <button id="studio-cancel" hidden></button>
    <button id="studio-resume" hidden></button>
    <button id="generate-btn"></button>
  `);
  t.after(() => dom.window.close());
  const doc = dom.window.document;

  let mode = WORKBENCH_MODE.UNAVAILABLE;
  let user = null;
  let loginCalls = 0;
  let resolveLogin;
  const backend = {
    login: () => {
      loginCalls += 1;
      return new Promise(resolve => { resolveLogin = resolve; });
    },
    getQuota: async () => ({ data: { image: { used: 0, limit: 10 }, speech: { used: 0, limit: 10 }, music: { used: 0, limit: 10 } } }),
    logout: async () => { throw new Error('logout must not run in unavailable mode'); }
  };

  const sessionCtrl = new WorkbenchSessionController({
    doc,
    getMode: () => mode,
    getUser: () => user,
    setUser: u => { user = u; },
    setQuota: () => {},
    isGenerating: () => false,
    getDirectApi: () => null,
    getBackendApi: () => backend,
    getAuthModal: () => doc.getElementById('auth-modal'),
    getApiKeyModal: () => null,
    getApiKeyInput: () => null,
    getApiKeyError: () => null,
    getApiStatus: () => doc.getElementById('api-status'),
    getGenerateBtn: () => doc.getElementById('generate-btn')
  });

  // Fail-closed in UNAVAILABLE mode
  sessionCtrl.showAuthModal();
  assert.equal(doc.getElementById('auth-modal').classList.contains('open'), false);
  await sessionCtrl.handleAuthSubmit();
  await sessionCtrl.handleLogout();
  assert.equal(loginCalls, 0);

  // Double-submit lock in LEGACY_BACKEND mode
  mode = WORKBENCH_MODE.LEGACY_BACKEND;
  const firstSubmit = sessionCtrl.handleAuthSubmit();
  const secondSubmit = sessionCtrl.handleAuthSubmit();
  assert.equal(loginCalls, 1);
  resolveLogin({ data: { user: { username: 'tester' } } });
  await Promise.all([firstSubmit, secondSubmit]);
  assert.equal(user.username, 'tester');

  // Gallery out-of-order response guard & non-legacy isolation
  const resolvers = [];
  let worksCalls = 0;
  const galleryCtrl = new WorksGalleryController({
    getDoc: () => doc,
    getWorksModal: () => doc.getElementById('works-modal'),
    getUser: () => user,
    isDirectMode: () => false,
    isLegacyMode: () => mode === WORKBENCH_MODE.LEGACY_BACKEND,
    getBackendApi: () => ({
      getWorks: () => {
        worksCalls += 1;
        return new Promise(resolve => resolvers.push(resolve));
      }
    }),
    templates: Templates,
    sanitizeHtml: s => Utils.sanitizeHtml(s),
    confirmDelete: () => true,
    onSwitchModel: () => true,
    onRenderStoredWork: () => {}
  });

  mode = WORKBENCH_MODE.CONTROLLED_FIXTURE;
  await galleryCtrl.show();
  assert.equal(worksCalls, 0);

  mode = WORKBENCH_MODE.LEGACY_BACKEND;
  const load1 = galleryCtrl.show();
  const load2 = galleryCtrl.show();
  resolvers[1]({ data: { works: [{ id: 20, title: 'Newer', work_type: 'image' }] } });
  await load2;
  resolvers[0]({ data: { works: [{ id: 10, title: 'Stale', work_type: 'image' }] } });
  await load1;
  assert.deepEqual(galleryCtrl.allWorks.map(w => w.id), [20]);

  // StudioOperationRunner cancel race when completion beats DELETE while idle
  let remembered = 'a'.repeat(32);
  let generating = false;
  const rendered = [];
  const runner = new StudioOperationRunner({
    localStudio: {
      remembered: () => remembered,
      last: null,
      remember(v) { remembered = v; },
      rememberResult() {},
      cancel: async () => ({ id: remembered, modality: 'chat', status: 'completed', result: { content: 'late ok' } })
    },
    cancelBtn: doc.getElementById('studio-cancel'),
    resumeBtn: doc.getElementById('studio-resume'),
    generateBtn: doc.getElementById('generate-btn'),
    onSetGenerating: v => { generating = v; },
    isGenerating: () => generating,
    getCurrentModel: () => 'chat',
    onSwitchModel: () => true,
    onRenderResult: res => rendered.push(res.content),
    onShowEmpty: () => {},
    onRenderError: msg => assert.fail(msg)
  });
  await runner.cancel();
  assert.deepEqual(rendered, ['late ok']);
  assert.equal(remembered, null);
});

test('hasDangerousKey rejects deep nesting (>32) without RangeError and rejects cyclic references', () => {
  assert.deepEqual(LOOPBACK_DANGEROUS_KEYS, DANGEROUS_KEYS);
  assert.equal(typeof loopbackHasDangerousKey, 'function');
  assert.equal(typeof hasDangerousKey, 'function');

  // Depth <= 32 clean object passes
  let clean32 = { leaf: 'ok' };
  for (let i = 0; i < 32; i++) clean32 = { next: clean32 };
  assert.equal(hasDangerousKey(clean32), false);

  // Depth > 32 object is rejected without RangeError
  let deep33 = { leaf: 'ok' };
  for (let i = 0; i < 33; i++) deep33 = { next: deep33 };
  assert.doesNotThrow(() => assert.equal(hasDangerousKey(deep33), true));

  // Very deep (>2000) object still rejects cleanly without RangeError
  let deep2500 = { leaf: 'ok' };
  for (let i = 0; i < 2500; i++) deep2500 = { next: deep2500 };
  assert.doesNotThrow(() => assert.equal(hasDangerousKey(deep2500), true));

  // Shared non-cyclic diamond object is allowed
  const leaf = { a: 1 };
  assert.equal(hasDangerousKey({ x: leaf, y: leaf }), false);

  // Cyclic object reference is rejected
  const cyclic = { name: 'loop' };
  cyclic.self = cyclic;
  assert.equal(hasDangerousKey(cyclic), true);
  assert.equal(loopbackHasDangerousKey(cyclic), true);

  // Cyclic array reference is rejected
  const arr = [];
  arr.push(arr);
  assert.equal(hasDangerousKey(arr), true);

  // Dangerous keys at root and nested are rejected
  assert.equal(hasDangerousKey(JSON.parse('{"__proto__":{}}')), true);
  assert.equal(hasDangerousKey({ nested: { constructor: {} } }), true);
  assert.equal(hasDangerousKey({ nested: { prototype: {} } }), true);
});

test('loopback-http & offline bundle adversarial: duplicate headers, non-UTF8 JSON, and JSDOM execution of built offline HTML', async t => {
  const fakeReq = (rawHeaders, headers, remoteAddress = '127.0.0.1') => ({
    rawHeaders,
    headers,
    socket: { remoteAddress }
  });
  assert.equal(hasUniqueHeader({ rawHeaders: ['Host', '127.0.0.1:4174', 'host', 'evil.test'] }, 'host'), false);
  assert.equal(isLoopbackHostValid(fakeReq(['Host', '127.0.0.1:4174'], { host: '127.0.0.1:4174' }, '192.168.1.2'), '127.0.0.1:4174'), false);
  assert.equal(isSameLoopbackOrigin(fakeReq(['Origin', 'http://127.0.0.1:4174'], { origin: 'http://127.0.0.1:4174', 'sec-fetch-site': 'cross-site' }), '127.0.0.1:4174'), false);

  const invalidUtf8Stream = Object.assign(Readable.from([Buffer.from([0xff, 0xfe])]), {
    headers: { 'content-type': 'application/json; charset=utf-8' }
  });
  await assert.rejects(
    readBoundedJson(invalidUtf8Stream, {
      maxBytes: 64,
      onUnsupportedMedia: () => new Error('415'),
      onTooLarge: () => new Error('413'),
      onInvalidJson: () => new Error('400-utf8')
    }),
    /400-utf8/
  );

  // Build actual offline single-file HTML and execute its inline script inside JSDOM with network blocked
  const tempDir = mkdtempSync(join(tmpdir(), 'minimax-offline-exec-'));
  t.after(() => rmSync(tempDir, { recursive: true, force: true }));
  const targetHtml = join(tempDir, 'offline.html');
  execFileSync('python3', ['scripts/build_offline.py', targetHtml], { cwd: new URL('..', import.meta.url) });
  const offlineMarkup = readFileSync(targetHtml, 'utf8');
  const scriptMatch = /<script type="module">([\s\S]*?)<\/script>/.exec(offlineMarkup);
  assert.ok(scriptMatch, 'inline module script present');

  const dom = new JSDOM(offlineMarkup, { url: 'file:///MiniMax_Studio_Offline.html', runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  dom.window.TextEncoder = TextEncoder;
  dom.window.TextDecoder = TextDecoder;
  dom.window.fetch = async () => { throw new Error('network forbidden in offline bundle'); };
  Object.defineProperty(dom.window, 'crypto', { value: globalThis.crypto });
  dom.window.eval(scriptMatch[1]);
  assert.equal(dom.window.document.getElementById('count-total').textContent, '20');
  assert.equal(dom.window.document.getElementById('generate-line-btn').disabled, true);
});

test('Templates escapes parameter metadata and works in isolated VM without global Utils', () => {
  const vm = require('node:vm');
  const req = createRequire(import.meta.url);
  const source = readFileSync(new URL('../js/templates.js', import.meta.url), 'utf8');
  const sandbox = {
    require: id => id === './utils.js' ? { sanitizeHtml: s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') } : req(id),
    module: { exports: {} },
    exports: {}
  };
  vm.runInNewContext(source, sandbox, { filename: 'js/templates.js' });
  const Templates = sandbox.module.exports;

  const html = Templates.configPanel({
    'prompt" onload="x': {
      type: 'select',
      label: 'Label <script>alert(1)</script>',
      default: 'a"b',
      options: [{ value: 'a"b', label: 'Opt <b>1</b>' }]
    },
    flag: {
      type: 'checkbox',
      label: 'Fallback',
      description: 'Desc <img src=x onerror=1>'
    },
    note: {
      type: 'textarea',
      placeholder: 'ph "x"',
      default: '<tag>'
    }
  }, []);

  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('<b>1</b>'));
  assert.ok(!html.includes('<img '));
  assert.ok(!html.includes('<tag>'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('&quot;'));
  assert.ok(Templates.errorResult('<boom>').includes('&lt;boom&gt;'));
});
