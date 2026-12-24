import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createStudioServer } from '../server/studio-server.mjs';
import { createDialogueServer } from '../server/dialogue-server.mjs';

const require = createRequire(import.meta.url);
const {
  runWorkbenchGeneration,
  sanitizeGenerationErrorMessage
} = require('../js/workbench-generation.js');

function fixture(overrides = {}) {
  const state = {
    modeReady: true, backendReady: true, directMode: false, isLegacyBackend: true,
    cancellingStudio: false, isGenerating: false, currentModel: 'image',
    localStudio: null, user: {}, studioRunner: null, ...overrides
  };
  const params = { prompt: 'paper kite', seed: 0 };
  const result = { images: ['fixture.png'] };
  const events = [];
  const deps = {
    getState: () => ({ ...state }),
    isModelSupported: (model, controlled) => model !== 'video' || controlled,
    getParams: () => { events.push('params'); return params; },
    getUploadedImageData: () => 'fixture',
    validateGenerationParams: (model, input, options) => {
      assert.equal(model, state.currentModel);
      assert.equal(input, params);
      assert.equal(options.uploadedImageData, 'fixture');
      events.push('validate');
      return { valid: true };
    },
    onShowApiKeyModal: () => events.push('key'),
    onShowAuthModal: () => events.push('auth'),
    onSetGenerating: active => { state.isGenerating = active; events.push(['busy', active]); },
    withOverlay: async action => {
      events.push('overlay open');
      try { return await action(); } finally { events.push('overlay close'); }
    },
    dispatch: async options => {
      assert.equal(options.params, params);
      assert.equal(options.modelId, 'image');
      assert.equal(options.directMode, Boolean(overrides.directMode));
      events.push('dispatch');
      return { succeeded: true, resultData: result };
    },
    onLoadQuota: async () => events.push('quota'),
    onRenderResult: (output, input) => {
      assert.equal(output, result);
      assert.equal(input, params);
      events.push('result');
    },
    onRenderError: msg => events.push(['error', msg]),
    onRenderQuotaError: error => events.push(['quotaError', error.message]),
    onSaveWork: async (model, input, output) => {
      assert.equal(model, 'image');
      assert.equal(input, params);
      assert.equal(output, result);
      events.push('save');
    },
    onToast: (msg, type) => events.push(['toast', msg, type])
  };
  return { state, params, events, deps, run: () => runWorkbenchGeneration(deps) };
}

test('generation entrypoint returns before parameter/dispatch access if not ready, busy, or unsupported', async () => {
  for (const state of [
    { modeReady: false }, { backendReady: false }, { cancellingStudio: true },
    { isGenerating: true }, { currentModel: 'video' }
  ]) {
    const f = fixture(state);
    await f.run();
    assert.deepEqual(f.events, []);
  }
});

test('generation entrypoint prompts unavailable session before validation and does not dispatch invalid params', async () => {
  const legacy = fixture({ user: null });
  const direct = fixture({ backendReady: false, directMode: true, user: null });
  await legacy.run();
  await direct.run();
  assert.deepEqual(legacy.events, ['auth']);
  assert.deepEqual(direct.events, ['key']);
  const invalid = fixture();
  invalid.deps.validateGenerationParams = () => ({ valid: false, message: 'fill prompt' });
  await invalid.run();
  assert.deepEqual(invalid.events, ['params', ['toast', 'fill prompt', 'warning']]);
});

test('controlled fixture generation delegates to its runner without overlay, legacy calls, or auth prompt', async () => {
  const f = fixture({ user: null, localStudio: {}, currentModel: 'video' });
  f.state.studioRunner = {
    start: async (model, params) => {
      assert.equal(model, 'video');
      assert.equal(params, f.params);
      f.events.push('controlled');
    }
  };
  await f.run();
  assert.deepEqual(f.events, ['params', 'validate', 'controlled']);
});

test('legacy generation orders dispatch, quota, render, save and overlay cleanup; direct and non-legacy skip save', async () => {
  const legacy = fixture();
  const direct = fixture({ backendReady: false, directMode: true });
  const nonLegacy = fixture({ isLegacyBackend: false });
  await legacy.run();
  await direct.run();
  await nonLegacy.run();
  assert.deepEqual(legacy.events, [
    'params', 'validate', ['busy', true], 'overlay open', 'dispatch', 'quota', 'result', 'save',
    ['toast', '生成成功！', 'success'], 'overlay close', ['busy', false]
  ]);
  assert.deepEqual(direct.events, [
    'params', 'validate', ['busy', true], 'overlay open', 'dispatch', 'result',
    ['toast', '生成成功！', 'success'], 'overlay close', ['busy', false]
  ]);
  assert.ok(!nonLegacy.events.includes('save'));
  assert.equal(legacy.state.isGenerating, false);
  assert.equal(direct.state.isGenerating, false);
});

test('normal dispatch failure, quota error, and AbortError handle states cleanly and balance busy flags', async () => {
  const fail = fixture();
  fail.deps.dispatch = async () => ({ succeeded: false, errorMessage: 'fixture failed' });
  await fail.run();
  assert.deepEqual(fail.events, [
    'params', 'validate', ['busy', true], 'overlay open', 'quota',
    ['error', 'fixture failed'], ['toast', 'fixture failed', 'error'], 'overlay close', ['busy', false]
  ]);
  const quota = fixture();
  quota.deps.dispatch = async () => { throw Object.assign(new Error('quota unavailable'), { quota: {} }); };
  await quota.run();
  assert.deepEqual(quota.events, [
    'params', 'validate', ['busy', true], 'overlay open', 'overlay close',
    ['quotaError', 'quota unavailable'], ['toast', 'quota unavailable', 'error'], ['busy', false]
  ]);
  const aborted = fixture();
  aborted.deps.dispatch = async () => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }); };
  await aborted.run();
  assert.deepEqual(aborted.events, [
    'params', 'validate', ['busy', true], 'overlay open', 'overlay close', ['busy', false]
  ]);
  assert.equal(aborted.state.isGenerating, false);
});

test('ordinary work save or quota-refresh failure does not erase rendered result, and state is read after dispatch', async t => {
  const f = fixture();
  const errorLog = t.mock.method(console, 'error', () => {});
  const warnLog = t.mock.method(console, 'warn', () => {});
  f.deps.onLoadQuota = async () => { throw new Error('quota endpoint timeout'); };
  f.deps.onSaveWork = async () => { throw new Error('fixture save failed'); };
  await f.run();
  assert.equal(warnLog.mock.callCount(), 1);
  assert.equal(errorLog.mock.callCount(), 1);
  assert.deepEqual(f.events.slice(-4), ['result', ['toast', '生成成功！', 'success'], 'overlay close', ['busy', false]]);
  const sessionEnded = fixture();
  sessionEnded.deps.onLoadQuota = async () => { sessionEnded.state.user = null; };
  await sessionEnded.run();
  assert.ok(sessionEnded.events.includes('result'));
  assert.ok(!sessionEnded.events.includes('save'));
});

test('drops stale in-flight completion on mid-flight model/mode switch and redacts bearer/API tokens from errors', async () => {
  const switchedModel = fixture();
  switchedModel.deps.dispatch = async () => {
    switchedModel.state.currentModel = 'speech';
    return { succeeded: true, resultData: { images: ['stale.png'] } };
  };
  await switchedModel.run();
  assert.ok(!switchedModel.events.includes('result'));
  assert.ok(!switchedModel.events.includes('save'));
  assert.equal(switchedModel.state.isGenerating, false);

  const leaked = fixture({ backendReady: false, directMode: true });
  leaked.deps.dispatch = async () => ({
    succeeded: false,
    errorMessage: 'Upstream rejected Bearer secret_live_token_123456 and sk-live-abcdef1234567890'
  });
  await leaked.run();
  const errEvent = leaked.events.find(e => Array.isArray(e) && e[0] === 'error');
  assert.equal(errEvent[1], 'Upstream rejected Bearer [REDACTED] and [REDACTED]');
  assert.equal(
    sanitizeGenerationErrorMessage('token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlX3Rva2Vu failed'),
    'token [REDACTED] failed'
  );
});

test('controlled loopback servers serve generation module and extracted components.css stylesheet', async t => {
  const studio = createStudioServer();
  const studioOrigin = await studio.start(0);
  t.after(() => studio.close());
  const index = await fetch(studioOrigin + '/index.html');
  assert.equal(index.status, 200);
  const html = await index.text();
  const generationTag = '<script src="js/workbench-generation.js"></script>';
  const appTag = '<script src="js/app.js"></script>';
  assert.ok(html.indexOf(generationTag) >= 0 && html.indexOf(generationTag) < html.indexOf(appTag));
  const asset = await fetch(studioOrigin + '/js/workbench-generation.js');
  assert.equal(asset.status, 200);
  assert.equal(await asset.text(), readFileSync(new URL('../js/workbench-generation.js', import.meta.url), 'utf8'));
  const studioComponentsCss = await fetch(studioOrigin + '/css/components.css');
  assert.equal(studioComponentsCss.status, 200);

  const dialogue = createDialogueServer();
  const { origin: dialogueOrigin } = await dialogue.start({ port: 0 });
  t.after(() => dialogue.close());
  const dialogueComponentsCss = await fetch(dialogueOrigin + '/css/components.css');
  assert.equal(dialogueComponentsCss.status, 200);
});
