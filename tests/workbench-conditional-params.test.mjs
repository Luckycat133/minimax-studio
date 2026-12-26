import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

const require = createRequire(import.meta.url);
const { ConfigPanelController } = require('../js/config-panel.js');
const { MODEL_CONFIGS } = require('../js/models.js');
const { dispatchModelGeneration } = require('../js/workbench-session.js');
const Templates = require('../js/templates.js');
const Utils = require('../js/utils.js');

function editor(t, modality) {
  const dom = new JSDOM('<div id="panel"></div>', { url: 'http://localhost/', runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const oldUtils = globalThis.Utils;
  const oldDoc = globalThis.document;
  globalThis.document = dom.window.document;
  t.after(() => { if (oldDoc === undefined) delete globalThis.document; else globalThis.document = oldDoc; });
  globalThis.Utils = Utils;
  t.after(() => { if (oldUtils === undefined) delete globalThis.Utils; else globalThis.Utils = oldUtils; });
  const container = dom.window.document.querySelector('#panel');
  const panel = new ConfigPanelController({ container, templates: Templates });
  panel.render(MODEL_CONFIGS[modality]);
  const change = (key, value) => {
    const el = container.querySelector(`[data-key="${key}"]`);
    el.value = value;
    el.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  };
  // Actual mode adapters, with their request transports replaced before dispatch.
  dom.window.MODEL_CONFIGS = MODEL_CONFIGS;
  const read = file => readFileSync(new URL('../js/' + file + '.js', import.meta.url), 'utf8');
  const directApi = dom.window.eval(read('api') + '\napi');
  const legacyBackendApi = dom.window.eval(read('backend-api') + '\nbackendApi');
  async function requests() {
    const bodies = {};
    directApi.request = async (_path, body) => { bodies.direct = body; return {}; };
    legacyBackendApi.request = async (_path, { body }) => { bodies.backend = body; return { success: true }; };
    for (const directMode of [false, true]) {
      await dispatchModelGeneration({ directMode, modelId: modality, params: panel.getParams(), directApi, legacyBackendApi });
    }
    return bodies;
  }
  return { panel, change, requests };
}

test('switching from lyric editing to a new song omits the inactive draft, without erasing it', async t => {
  const { panel, change, requests } = editor(t, 'lyrics');
  change('mode', 'edit');
  change('lyrics', 'existing verse');
  change('prompt', 'new chorus');
  assert.equal(panel.getParams().lyrics, 'existing verse');
  change('mode', 'write_full_song');
  assert.equal(Object.hasOwn(panel.getParams(), 'lyrics'), false);
  assert.equal(panel.getParams().prompt, 'new chorus');
  for (const body of Object.values(await requests())) {
    assert.equal(Object.hasOwn(body, 'lyrics'), false);
    assert.equal(body.prompt, 'new chorus');
  }
  change('mode', 'edit');
  for (const body of Object.values(await requests())) assert.equal(body.lyrics, 'existing verse');
});

test('image requests omit inactive references/styles but keep valid advanced and zero-valued fields', async t => {
  const { panel, change, requests } = editor(t, 'image');
  change('mode', 'i2i');
  change('model', 'image-01-live');
  change('style_type', MODEL_CONFIGS.image.params.style_type.options.find(option => option.value).value);
  change('style_weight', '0.4');
  change('seed', '0');
  panel.uploadedImageData = 'data:image/png;base64,AA==';
  const active = panel.getParams();
  assert.equal(active.subject_reference_image, panel.uploadedImageData);
  assert.equal(active.style_weight, 0.4);
  change('mode', 't2i');
  change('model', 'image-01');
  const plain = panel.getParams();
  for (const key of ['subject_reference_image', 'style_type', 'style_weight']) {
    assert.equal(Object.hasOwn(plain, key), false, key);
  }
  assert.equal(plain.seed, 0);
  for (const body of Object.values(await requests())) {
    for (const key of ['subject_reference_image', 'subject_reference', 'style_type', 'style_weight', 'style']) {
      assert.equal(Object.hasOwn(body, key), false, key);
    }
    assert.equal(body.seed, 0);
  }
  change('mode', 'i2i');
  change('model', 'image-01-live');
  assert.deepEqual(panel.getParams(), active);
  const { backend, direct } = await requests();
  assert.equal(direct.subject_reference[0].image_file, backend.subject_reference_image);
  assert.equal(direct.style.style_type, backend.style_type);
  assert.equal(direct.style.style_weight, backend.style_weight);
});

test('automatic music lyrics keep an enabled optimizer and a blank lyrics field in the editor', async t => {
  const { panel, change, requests } = editor(t, 'music');
  change('prompt', 'a quiet waltz');
  panel.container.querySelector('[data-key="lyrics_optimizer"]').checked = true;
  assert.equal(panel.getParams().lyrics, '');
  for (const body of Object.values(await requests())) {
    assert.equal(body.prompt, 'a quiet waltz');
    assert.equal(body.lyrics_optimizer, true);
    assert.ok(!body.lyrics);
  }
});
