import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { JSDOM } from 'jsdom';

const require = createRequire(import.meta.url);
const adapters = require('../js/model-adapters.js');
const models = require('../js/models.js');
const modePolicy = require('../js/workbench-mode.js');
const session = require('../js/workbench-session.js');
const gallery = require('../js/works-gallery.js');

test('models & model-adapters: shared option definitions stay synchronized across metadata and select params', () => {
  for (const modality of ['image', 'speech', 'music', 'chat']) {
    const config = models.MODEL_CONFIGS[modality];
    assert.deepEqual(config.params.model.options, config.models);
  }
  assert.deepEqual(models.MODEL_CONFIGS.image.params.mode.options, models.MODEL_CONFIGS.image.modes);
  assert.deepEqual(models.MODEL_CONFIGS.speech.params.output_format, models.MODEL_CONFIGS.music.params.output_format);
  assert.equal(adapters.isModelSupported('chat', false), false);
  assert.equal(adapters.isModelSupported('video', false), false);
  assert.equal(adapters.isModelSupported('chat', true), true);
  assert.equal(adapters.isModelSupported('video', true), true);
  assert.equal(adapters.isModelSupported('image', false), true);
});

test('models & model-adapters: request builders, zero-value preservation, and parameter validation cover edge cases', () => {
  const imageBody = models.MODEL_CONFIGS.image.buildRequest({
    prompt: 'city skyline',
    model: 'image-01-live',
    style_type: 'anime',
    style_weight: 0.65,
    seed: 0,
    mode: 'i2i',
    subject_reference_image: 'data:image/png;base64,AAA='
  });
  assert.equal(imageBody.seed, 0);
  assert.deepEqual(imageBody.style, { style_type: 'anime', style_weight: 0.65 });
  assert.deepEqual(imageBody.subject_reference, [{ type: 'character', image_file: 'data:image/png;base64,AAA=' }]);

  const unseededBody = models.MODEL_CONFIGS.image.buildRequest({ prompt: 'skyline', seed: '' });
  assert.equal(Object.hasOwn(unseededBody, 'seed'), false);

  const chatZeroBody = models.MODEL_CONFIGS.chat.buildRequest({
    messages: 'deterministic check',
    temperature: 0,
    top_p: 0,
    max_tokens: 128
  });
  assert.equal(chatZeroBody.temperature, 0);
  assert.equal(chatZeroBody.top_p, 0);

  const speechError = models.MODEL_CONFIGS.speech.parseResponse({
    base_resp: { status_code: 1004, status_msg: '鉴权失败' }
  });
  assert.deepEqual(speechError, { success: false, error: '鉴权失败' });

  const speechOk = models.MODEL_CONFIGS.speech.parseResponse({
    base_resp: { status_code: 0 },
    data: { audio: '48656c6c6f', status: 2, subtitle_file: 'https://minimaxi.com/sub.srt' },
    extra_info: { audio_format: 'wav' },
    trace_id: 'tr_1'
  });
  assert.equal(speechOk.success, true);
  assert.equal(speechOk.audioHex, '48656c6c6f');
  assert.equal(speechOk.subtitleUrl, 'https://minimaxi.com/sub.srt');

  assert.equal(models.coerceParamInputValue('checkbox', 'on', true), true);
  assert.equal(models.coerceParamInputValue('range', '1.25'), 1.25);
  assert.equal(models.coerceParamInputValue('number', '4'), 4);
  assert.equal(models.coerceParamInputValue('number', ''), undefined);
  assert.equal(models.getResetParamValue('checkbox', { default: false }), false);
  assert.equal(models.getResetParamValue('range', { default: 0.8 }), 0.8);
  assert.equal(models.getResetParamValue('file', {}), '');

  assert.deepEqual(
    models.validateGenerationParams('image', { prompt: '   ', mode: 't2i', model: 'image-01' }),
    { valid: false, message: '请填写必填参数：图片描述' }
  );
  assert.deepEqual(
    models.validateGenerationParams('image', { prompt: 'cat', mode: 'i2i', model: 'image-01' }),
    { valid: false, message: '图生图模式需要上传参考图片' }
  );
  assert.deepEqual(
    models.validateGenerationParams('image', { prompt: 'cat', mode: 'i2i', model: 'image-01' }, { uploadedImageData: 'data:image/png;base64,AA==' }),
    { valid: true, message: '' }
  );
  assert.deepEqual(
    models.validateGenerationParams('lyrics', { mode: 'write_full_song', prompt: '   ' }),
    { valid: false, message: '请填写必填参数：提示词' }
  );
  assert.deepEqual(
    models.validateGenerationParams('lyrics', { mode: 'edit', prompt: '', lyrics: '' }),
    { valid: false, message: '编辑模式请填写现有歌词或提示词' }
  );
  assert.deepEqual(
    models.validateGenerationParams('lyrics', { mode: 'edit', prompt: '', lyrics: '[Verse]\nMoonlight' }),
    { valid: true, message: '' }
  );
});

test('workbench-session: mode boundaries, auth validation, memory-only key helpers and studio action visibility', async () => {
  const { WORKBENCH_MODE } = modePolicy;
  assert.equal(session.isDirectWorkbenchMode(WORKBENCH_MODE.DIRECT_EXPERIMENT), true);
  assert.equal(session.isDirectWorkbenchMode(WORKBENCH_MODE.CONTROLLED_FIXTURE), false);
  assert.equal(session.isBackendWorkbenchReady(WORKBENCH_MODE.CONTROLLED_FIXTURE), true);
  assert.equal(session.isBackendWorkbenchReady(WORKBENCH_MODE.LEGACY_BACKEND), true);
  assert.equal(session.isBackendWorkbenchReady(WORKBENCH_MODE.UNAVAILABLE), false);

  assert.deepEqual(
    session.getWorkbenchConnectionStatus({ directMode: true, user: null }),
    { dotClass: 'status-dot', text: '直连 · 未配置密钥' }
  );
  assert.deepEqual(
    session.getWorkbenchConnectionStatus({ directMode: false, user: { username: 'alice' } }),
    { dotClass: 'status-dot connected', text: '后台模式 · 已登录' }
  );

  assert.equal(session.validateAuthCredentials({ authMode: 'login', email: '', password: 'pw' }).valid, false);
  assert.equal(session.validateAuthCredentials({ authMode: 'register', email: 'a@b.c', password: 'Password1!', username: 'ab' }).error, '用户名至少3个字符');
  assert.equal(session.validateAuthCredentials({ authMode: 'register', email: 'a@b.c', password: 'short', username: 'alice' }).error, '密码至少8位，需包含大小写字母、数字和特殊字符');
  assert.equal(session.validateAuthCredentials({ authMode: 'register', email: ' a@b.c ', password: 'Password1!', username: ' alice ' }).email, 'a@b.c');

  let memoryKey = '';
  const fakeDirectApi = {
    setApiKey(k) { memoryKey = k; },
    async synthesizeSpeech(params) { return { success: true, audioHex: '0011', echoed: params.text }; }
  };
  assert.equal(session.applyDirectApiKey('   ', fakeDirectApi).ok, false);
  assert.deepEqual(session.applyDirectApiKey(' secret-key ', fakeDirectApi), { ok: true, user: { username: '直连模式' } });
  assert.equal(memoryKey, 'secret-key');
  assert.deepEqual(session.clearDirectApiKey(fakeDirectApi), { ok: true, user: null });
  assert.equal(memoryKey, '');

  let currentOp = '1'.repeat(32);
  let lastOp = null;
  const fakeStudio = {
    remembered: () => currentOp,
    get last() { return lastOp; },
    remember(v) { currentOp = v; },
    rememberResult(v) { lastOp = v; }
  };
  assert.deepEqual(session.computeStudioActionVisibility(fakeStudio, false), {
    recoverable: true,
    cancelHidden: false,
    resumeHidden: false,
    generateDisabled: true
  });
  session.clearExpiredStudioHandle(fakeStudio, { status: 404 });
  assert.equal(currentOp, null);
  fakeStudio.rememberResult('2'.repeat(32));
  session.clearExpiredStudioHandle(fakeStudio, { status: 404 });
  assert.equal(lastOp, null);

  const directOutcome = await session.dispatchModelGeneration({
    directMode: true,
    modelId: 'speech',
    params: { text: 'hello' },
    directApi: fakeDirectApi
  });
  assert.equal(directOutcome.succeeded, true);
  assert.equal(directOutcome.resultData.echoed, 'hello');

  const legacyOutcome = await session.dispatchModelGeneration({
    directMode: false,
    modelId: 'lyrics',
    params: { prompt: 'rain' },
    legacyBackendApi: {
      async generateLyrics() { return { success: true, data: { lyrics: '[Verse]\nRain', title: 'Rain' } }; }
    }
  });
  assert.equal(legacyOutcome.succeeded, true);
  assert.equal(legacyOutcome.resultData.title, 'Rain');
});

test('works-gallery: pure work serialization, stored work parsing and media source guards', () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jrpQAAAAASUVORK5CYII=';
  const normalizedImages = gallery.normalizeImageSources(
    { images: [png, 'https://cdn.example.test/pic.png', 'javascript:alert(1)'] },
    { response_format: 'base64' },
    url => url.startsWith('https://') ? url : null
  );
  assert.deepEqual(normalizedImages, [
    `data:image/png;base64,${png}`,
    'https://cdn.example.test/pic.png'
  ]);
  assert.throws(() => gallery.normalizeImageSources({ images: [] }, {}, () => null), /有效图片数据/);

  assert.throws(
    () => gallery.resolveAudioPlayback({ audioUrl: '/api/studio/operations/x/download' }, {}, {
      localStudio: true,
      verifiedAudio: null,
      getMimeType: () => 'audio/wav'
    }),
    /本地音频未通过校验/
  );

  const verifiedBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/wav' });
  const localResolved = gallery.resolveAudioPlayback({}, {}, {
    localStudio: true,
    verifiedAudio: verifiedBlob,
    getMimeType: () => 'audio/mpeg'
  });
  assert.equal(localResolved.audioFormat, 'wav');
  assert.equal(localResolved.blob, verifiedBlob);
  assert.equal(localResolved.openAsRemoteLink, false);

  const savedSpeech = gallery.buildSavedWorkPayload(
    'speech',
    { text: '台词文本' },
    { audioUrl: 'https://cdn.example.test/a.mp3', extraInfo: { audio_length: 1200 } },
    v => (typeof v === 'string' && v.startsWith('https://')) ? v : null
  );
  assert.equal(savedSpeech.result_url, 'https://cdn.example.test/a.mp3');
  assert.equal(savedSpeech.prompt, '台词文本');

  const parsedLyrics = gallery.parseStoredWorkPayload({
    work_type: 'lyrics',
    result_data: '[Chorus]\nSkyline',
    metadata: { title: 'Skyline', styleTags: 'Pop' }
  });
  assert.equal(parsedLyrics.kind, 'lyrics');
  assert.equal(parsedLyrics.result.title, 'Skyline');
  assert.throws(() => gallery.validateLyricsPayload({ lyrics: '  ' }), /有效歌词数据/);
});

test('index.html script chain boots cleanly in jsdom across Unavailable, Controlled Fixture, and Direct modes', async t => {
  const indexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const scriptPaths = [...indexHtml.matchAll(/<script\s+src="([^"]+)"><\/script>/g)].map(m => m[1]);
  assert.deepEqual(scriptPaths, [
    'js/polyfills.js',
    'js/model-adapters.js',
    'js/models.js',
    'js/utils.js',
    'js/templates.js',
    'js/api.js',
    'js/studio-operation-api.js',
    'js/backend-api.js',
    'js/workbench-mode.js',
    'js/workbench-session.js',
    'js/works-gallery.js',
    'js/config-panel.js',
    'js/result-viewer.js',
    'js/studio-runner.js',
    'js/workbench-generation.js',
    'js/app.js'
  ]);
  const combinedScript = scriptPaths
    .map(rel => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'))
    .join('\n');

  async function bootIndex(url, fetchImpl) {
    const dom = new JSDOM(indexHtml, { url, runScripts: 'outside-only' });
    t.after(() => dom.window.close());
    dom.window.fetch = fetchImpl;
    dom.window.AbortController = AbortController;
    dom.window.AbortSignal = AbortSignal;
    dom.window.Blob = Blob;
    dom.window.URL.createObjectURL = () => 'blob:test';
    dom.window.URL.revokeObjectURL = () => {};
    dom.window.requestAnimationFrame = cb => setTimeout(cb, 0);
    Object.defineProperty(dom.window, 'crypto', { value: globalThis.crypto });
    dom.window.eval(combinedScript);
    dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
    await new Promise(resolve => setTimeout(resolve, 20));
    return dom.window;
  }

  // 1. Unavailable fails closed, never opens API key modal
  const unavailableWin = await bootIndex('https://pages.example.test/index.html', async () => {
    throw new TypeError('offline');
  });
  assert.equal(unavailableWin.document.getElementById('generate-btn').disabled, true);
  assert.equal(unavailableWin.document.getElementById('apikey-modal').classList.contains('open'), false);
  assert.match(unavailableWin.document.getElementById('api-status').textContent, /本地后台不可用/);

  // 2. Controlled Fixture enables chat & video nav items and keeps API key modal closed
  const fixtureWin = await bootIndex('http://127.0.0.1:4174/index.html', async (path) => {
    assert.equal(path, '/api/health');
    return Response.json({ service: 'minimax-studio-local', status: 'ok', mode: 'fixture', version: 1 });
  });
  assert.equal(fixtureWin.document.getElementById('generate-btn').disabled, false);
  assert.equal(fixtureWin.document.querySelector('[data-model="chat"]').disabled, false);
  assert.equal(fixtureWin.document.querySelector('[data-model="video"]').disabled, false);
  assert.match(fixtureWin.document.getElementById('api-status').textContent, /零额度/);

  // 3. Explicit Direct Mode on HTTP loopback opens key modal, stores key in memory only, and keeps chat/video disabled
  const directWin = await bootIndex('http://127.0.0.1:4174/index.html?mode=direct-experiment', async () => {
    throw new Error('health must not be called in explicit direct experiment');
  });
  assert.equal(directWin.document.getElementById('apikey-modal').classList.contains('open'), true);
  assert.equal(directWin.document.querySelector('[data-model="chat"]').disabled, true);
  directWin.document.getElementById('apikey-input').value = 'ephemeral-test-key';
  directWin.document.getElementById('apikey-form').dispatchEvent(new directWin.Event('submit', { bubbles: true, cancelable: true }));
  assert.equal(directWin.localStorage.getItem('minimax_api_key'), null);
  assert.equal(directWin.document.getElementById('apikey-input').value, '');
  assert.match(directWin.document.getElementById('api-status').textContent, /本页已配置密钥/);
});
