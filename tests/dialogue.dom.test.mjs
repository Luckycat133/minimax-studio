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
test('DOM: cast identity labels distinguish real line breaks and literal escapes; cancel keeps the draft', t => {
  const raw = JSON.stringify(castFixture()), app = setup(raw);
  t.after(() => app.dom.window.close());
  const labels = ['旁白', '旁\\n白', '旁\\r\\n白', '旁\\r白', '旁\\\\n白'];
  const items = [...app.window.document.querySelectorAll('.role-item')];
  assert.equal(items.length, labels.length);
  items.forEach((item, i) => {
    item.click();
    assert.equal(item.getAttribute('aria-label'), '配置 ' + labels[i] + ' 音色');
    assert.equal(app.$('cast-character').value, labels[i]);
    app.click('cast-cancel');
    assert.equal(app.window.localStorage.getItem('minimax_studio_production_v2'), raw);
  });
});
for (const [key, index] of [['LF', 1], ['CRLF', 2], ['CR', 3], ['literal', 4], ['ordinary', 0]]) {
  test('DOM: cast identity changes only the chosen role: ' + key, t => {
    const initial = castFixture(), app = setup(JSON.stringify(initial));
    t.after(() => app.dom.window.close());
    app.click('cast-btn');
    app.click('cast-cancel');
    app.window.document.querySelectorAll('.role-item')[index].click();
    app.$('cast-voice').value = 'male-qn-jingying';
    app.$('cast-speed').value = '1.35';
    app.$('cast-pitch').value = '-2';
    app.$('cast-form').requestSubmit();
    assert.equal(app.$('cast-dialog').open, false);
    assert.deepEqual(app.productionState(), assignVoice(initial, castNames[index], {
      voice_id: 'male-qn-jingying', speed: 1.35, pitch: -2
    }));
  });
}
test('DOM: cast identity from the selected line works without a flattened sibling', t => {
  const initial = castFixture(['旁\n白']), app = setup(JSON.stringify(initial));
  t.after(() => app.dom.window.close());
  app.click('cast-btn');
  app.$('cast-voice').value = 'female-shaonv';
  app.$('cast-form').requestSubmit();
  assert.equal(app.$('cast-error').textContent, '');
  assert.deepEqual(app.productionState(), assignVoice(initial, '旁\n白', { voice_id: 'female-shaonv' }));
});
test('DOM: shows 20 lines, 3 roles, no generated audio and locked provider', () => {
  const app = setup(); assert.equal(app.window.document.querySelectorAll('.line-row').length, 20);
  assert.equal(app.$('role-count').textContent, '3'); assert.equal(app.$('count-missing').textContent, '20');
  assert.equal(app.window.document.querySelector('.locked-button').disabled, true); app.dom.window.close();
});
test('DOM: dirty edit blocks export/preflight, canceled line switch keeps edit, save/retry persists one line', () => {
  const app = setup(); app.input('text', '新改写的台词。');
  app.click('check-btn'); assert.match(app.$('notice').textContent, /请先保存/);
  app.click('export-btn'); assert.equal(app.downloads.length, 0);
  app.window.document.querySelector('[data-line-id="SC01_L002"]').click(); assert.equal(app.$('selected-id').textContent, 'SC01_L001');
  app.click('save-btn'); assert.equal(app.$('revision').textContent, 'v002');
  assert.deepEqual(app.state().lines.slice(1), sampleProject().lines.slice(1));
  app.click('check-btn'); app.click('check-btn'); assert.equal(app.state().lines[0].checks, 2);
  assert.equal(app.state().lines[0].revision, 2); assert.equal(app.$('count-missing').textContent, '20');
  const restored = setup(JSON.stringify(app.state())); assert.equal(restored.$('revision').textContent, 'v002'); assert.match(restored.$('check-count').textContent, /2 次预检/);
  app.dom.window.close(); restored.dom.window.close();
});
async function multilineDraft(separator) {
  const { createProject, checkLine } = await import('../js/dialogue-core.mjs');
  const { createProduction, assignVoice, VOICES } = await import('../js/production-core.mjs');
  const project = createProject([
    { line_id: 'LineA', character: '阿' + separator + '青', emotion: '平' + separator + '静',
      text: '早' + separator + '上好', direction: '语速' + separator + '慢' },
    { line_id: 'LineB', character: '阿青', text: '下句' }
  ]);
  let draft = createProduction(checkLine(project, 'LineA'));
  for (const [index, role] of draft.cast.entries()) {
    draft = assignVoice(draft, role.character, { voice_id: VOICES[index][0], speed: 1 + index / 10 });
  }
  return draft;
}
test('DOM: line editor preserves untouched fields, cast and history across reload', async () => {
  for (const separator of ['\r\n', '\r', '\n']) {
    const draft = await multilineDraft(separator);
    const app = setup(JSON.stringify(draft));
    try {
      const { history, ...previous } = draft.project.lines[0];
      app.input('emotion', '坚定');
      app.click('save-btn');
      const saved = app.productionState();
      assert.deepEqual(saved.project.lines[0], { ...previous, emotion: '坚定', revision: 2, checks: 0, history: [previous] });
      assert.deepEqual(saved.project.lines[1], draft.project.lines[1]);
      assert.deepEqual(saved.cast, draft.cast);
      const reopened = setup(JSON.stringify(saved));
      try { assert.equal(reopened.$('voice-name').textContent, app.$('voice-name').textContent); }
      finally { reopened.dom.window.close(); }
    } finally { app.dom.window.close(); }
  }
});
test('DOM: line editor resets the dirty baseline per selection and retains a reverted field', async () => {
  const draft = await multilineDraft('\r\n');
  const app = setup(JSON.stringify(draft));
  try {
    const row = id => app.window.document.querySelector('[data-line-id="' + id + '"]').click();
    row('LineB'); row('LineA');
    assert.equal(app.$('selected-id').textContent, 'LineA');
    for (const field of ['character', 'text', 'emotion', 'direction']) {
      const value = app.$(field).value;
      app.input(field, '临时');
      assert.equal(app.$('save-btn').disabled, false);
      app.input(field, value);
      assert.equal(app.$('save-btn').disabled, true);
    }
    assert.deepEqual(app.productionState(), draft);
    app.input('direction', '慢些');
    app.click('save-btn');
    const line = app.state().lines[0];
    assert.equal(line.direction, '慢些');
    for (const field of ['character', 'text', 'emotion']) assert.equal(line[field], draft.project.lines[0][field]);
    app.input('text', '新稿\n第二行');
    app.click('save-btn');
    assert.equal(app.state().lines[0].text, '新稿\n第二行');
    assert.equal(app.state().lines[0].direction, '慢些');
    assert.equal(app.state().lines[0].revision, 3);
  } finally { app.dom.window.close(); }
});
test('DOM: line editor still applies an explicit character change without rewriting script or notes', async () => {
  const draft = await multilineDraft('\r\n');
  const app = setup(JSON.stringify(draft));
  try {
    app.input('character', '阿明');
    app.click('save-btn');
    const saved = app.productionState();
    assert.equal(saved.project.lines[0].character, '阿明');
    for (const key of ['text', 'emotion', 'direction']) assert.equal(saved.project.lines[0][key], draft.project.lines[0][key]);
    assert.equal(saved.cast[0].character, '阿明');
    assert.deepEqual(saved.cast[1], draft.cast[1]);
  } finally { app.dom.window.close(); }
});
test('DOM: invalid/duplicate CSV never applies; Cancel and close keep original project', () => {
  const app = setup(); app.click('import-btn'); app.input('import-text', 'line_id,character,text\nDUP,甲,x\nDUP,乙,y'); app.click('preview-btn');
  assert.match(app.$('import-error').textContent, /重复/); assert.equal(app.$('apply-import').disabled, true);
  app.click('import-cancel'); assert.equal(app.$('import-dialog').open, false); assert.equal(app.$('count-total').textContent, '20');
  app.click('import-btn'); app.click('import-close'); assert.equal(app.$('import-dialog').open, false); app.dom.window.close();
});
for (const format of ['csv', 'json']) {
  for (const valid of [false, true]) {
    test('DOM: text file UTF-8 ' + format + (valid ? ' accepts BOM and literal replacement characters' : ' rejects broken bytes before Apply'), async t => {
      const app = setup();
      t.after(() => app.window.close());
      app.input('text', '导入前的版本'); app.click('save-btn');
      const before = app.window.localStorage.getItem('minimax_studio_production_v2');
      app.click('import-btn');
      app.input('import-text', 'line_id,character,text\nSC01_L001,甲,旧预览');
      app.click('preview-btn'); assert.equal(app.$('apply-import').disabled, false);

      const project = sampleProject();
      project.lines[0].text = 'TOKEN';
      const input = format === 'csv' ? 'line_id,character,text\nSC01_L001,甲,TOKEN' : JSON.stringify(project);
      const [prefix, suffix] = input.split('TOKEN');
      const legal = '春🌿 あ 한 e\u0301 \uFFFD';
      const file = new Blob(['\uFEFF', prefix, valid ? legal : Uint8Array.of(0xe4, 0xb8), suffix]);
      Object.defineProperty(app.$('import-file'), 'files', { value: [file] });
      app.$('import-file').dispatchEvent(new app.window.Event('change'));
      await tick();
      assert.equal(app.window.localStorage.getItem('minimax_studio_production_v2'), before);
      assert.equal(app.$('apply-import').disabled, !valid);
      if (!valid) {
        assert.match(app.$('import-error').textContent, /UTF-8/);
        assert.equal(app.$('import-preview').textContent, '');
      }
      app.click('apply-import'); await tick();
      if (valid) assert.equal(app.state().lines[0].text, legal);
      else assert.equal(app.window.localStorage.getItem('minimax_studio_production_v2'), before);
    });
  }
}

test('DOM: large CSV preview stages changes without repeatedly encoding the whole project', async t => {
  const rows = Array.from({ length: 180 }, (_, index) => ({
    line_id: 'Scene_' + index, character: '旁白', text: '原'.repeat(80),
    emotion: '保留情绪', direction: '保留备注'
  }));
  const incoming = 'line_id,character,text\n' + rows.map(
    ({ line_id, character }) => [line_id, character, '新'.repeat(80)].join(',')).join('\n');
  const initial = createProduction(createProject(rows));
  const app = setup(JSON.stringify(initial));
  t.after(() => app.dom.window.close());
  let encodedBytes = 0;
  app.window.TextEncoder = class extends TextEncoder {
    encode(value) {
      const bytes = super.encode(value);
      encodedBytes += bytes.length;
      return bytes;
    }
  };

  app.click('import-btn');
  app.input('import-text', incoming);
  app.click('preview-btn');
  assert.match(app.$('import-preview').textContent, /新增 0 条，更新 180 条/);
  assert.equal(app.$('apply-import').disabled, false);
  assert.deepEqual(app.productionState(), initial);
  assert.ok(encodedBytes < 2 * 1024 * 1024, `preview encoded ${encodedBytes} bytes`);

  app.click('apply-import');
  const lines = app.state().lines;
  assert.equal(lines.length, rows.length);
  assert.deepEqual(lines.map(({ line_id }) => line_id), rows.map(({ line_id }) => line_id));
  for (const line of lines) {
    assert.equal(line.revision, 2);
    assert.equal(line.history[0].text, '原'.repeat(80));
    assert.equal(line.text, '新'.repeat(80));
    assert.equal(line.emotion, '保留情绪');
    assert.equal(line.direction, '保留备注');
  }
});

test('DOM: CSV preview invalidates when edited; atomic merge changes only matching ID', async () => {
  const app = setup(); app.click('import-btn'); const csv = 'line_id,character,text\nSC01_L002,顾青,新台词';
  app.input('import-text', csv); app.click('preview-btn'); assert.match(app.$('import-preview').textContent, /更新 1 条/);
  app.input('import-text', csv + '改写'); assert.equal(app.$('apply-import').disabled, true);
  app.click('preview-btn'); app.click('apply-import'); await tick(); assert.equal(app.state().lines.length, 20);
  assert.equal(app.state().lines[1].revision, 2); assert.deepEqual(app.state().lines.slice(2), sampleProject().lines.slice(2));
  app.dom.window.close();
});
for (const mode of ['paste', 'reopen', 'current']) {
  test('DOM: pending import error belongs only to the current file and dialog: ' + mode, async t => {
    const app = setup(); t.after(() => app.window.close());
    app.click('import-btn');
    let rejectRead;
    const wait = () => new Promise((_, reject) => { rejectRead = reject; });
    Object.defineProperty(app.$('import-file'), 'files', {
      value: [{ name: 'waiting.csv', size: 18, text: wait, arrayBuffer: wait }],
    });
    app.$('import-file').dispatchEvent(new app.window.Event('change'));
    if (mode === 'paste') {
      app.input('import-text', 'line_id,character,text\nSC01_L001,甲,新的台词');
      app.click('preview-btn');
    } else if (mode === 'reopen') {
      app.click('import-cancel'); app.click('import-btn');
    }
    const preview = app.$('import-preview').textContent;
    rejectRead(new Error('unavailable')); await tick();
    if (mode === 'current') assert.match(app.$('import-error').textContent, /文件读取失败/);
    else assert.equal(app.$('import-error').textContent, '');
    assert.equal(app.$('import-preview').textContent, preview);
    assert.equal(app.$('apply-import').disabled, mode !== 'paste');
    if (mode === 'paste') {
      app.click('apply-import'); await tick();
      assert.equal(app.state().lines[0].text, '新的台词');
    }
  });
}

test('DOM: JSON replacement strips unknown audio/key fields and still shows all missing audio', async () => {
  const app = setup(), project = sampleProject(); project.lines[0].audio = 'synthetic.wav'; project.api_key = 'synthetic';
  app.click('import-btn'); app.input('import-text', JSON.stringify(project)); app.click('preview-btn'); assert.match(app.$('import-preview').textContent, /整体替换/);
  app.click('apply-import'); await tick(); assert.deepEqual(app.state(), sampleProject()); assert.equal(app.$('count-missing').textContent, '20'); app.dom.window.close();
});
test('DOM: an unedited project CSV preserves multiline text, role identities, checks and approval', async t => {
  const project = singleProject(2);
  Object.assign(project.lines[0], { character: '甲\r\n乙', text: '第一句\r\n第二句', direction: '停顿\r接上', checks: 2 });
  project.lines[1].character = '甲\n乙';
  const cast = project.lines.map((line, index) => ({ character: line.character, voice_id: index ? 'male-qn-jingying' : 'male-qn-qingse' }));
  const app = setup(JSON.stringify({ schema_version: 2, project, cast, takes: [] }));
  t.after(() => app.window.close());
  await importWav(app); await until(() => app.$('notice').textContent.includes('已加入真实录音'));
  app.$('take-list').querySelector('button').click();
  assert.equal(app.$('count-approved').textContent, '1');
  const before = app.productionState();
  app.click('import-btn');
  const file = new Blob([exportFiles(project)['dialogue.csv']]);
  Object.defineProperty(app.$('import-file'), 'files', { value: [file] });
  app.$('import-file').dispatchEvent(new app.window.Event('change'));
  await until(() => !app.$('apply-import').disabled);
  assert.match(app.$('import-preview').textContent, /更新 0 条/);
  app.click('preview-btn');
  assert.match(app.$('import-preview').textContent, /更新 0 条/);
  app.click('apply-import'); await until(() => app.$('notice').textContent.includes('项目已恢复'));
  assert.deepEqual(app.productionState(), before);
  assert.equal(app.$('count-approved').textContent, '1');

  app.click('import-btn');
  app.$('import-file').dispatchEvent(new app.window.Event('change'));
  await until(() => !app.$('apply-import').disabled);
  app.input('import-text', app.$('import-text').value.replace('第二句', '修改后'));
  assert.equal(app.$('apply-import').disabled, true);
  const prior = app.$('notice').firstChild;
  app.click('preview-btn'); app.click('apply-import');
  await until(() => app.state().lines[0].revision === 2 && app.$('notice').firstChild !== prior);
  assert.equal(app.state().lines[0].text, '第一句\n修改后');
  assert.equal(app.$('count-approved').textContent, '0');
});
test('DOM: export click produces actual ZIP bytes and JSON, with correct filenames', async () => {
  const app = setup(); app.click('export-btn'); await tick(); assert.equal(app.downloads.length,0); assert.match(app.$('notice').textContent,/无法最终交付/);
  app.click('draft-export-btn'); await tick(); app.click('project-btn');
  assert.equal(app.downloads[0].filename, 'minimax-dialogue-workspace.zip');
  const bytes = new Uint8Array(await app.downloads[0].blob.arrayBuffer()); assert.deepEqual([...bytes.slice(0, 4)], [80, 75, 3, 4]);
  const json = JSON.parse(await app.downloads[1].blob.text()); assert.deepEqual(json.project, sampleProject());
  assert.match(app.$('notice').textContent, /不包含音频/); app.dom.window.close();
});
test('DOM: search, changed filter, canceled reset and accepted reset behave safely', () => {
  const app = setup(); app.input('text', '新版本'); app.click('save-btn');
  app.input('search', '完全不存在的测试关键词XYZ'); assert.equal(app.window.document.querySelectorAll('.line-row').length, 0);
  app.input('search', ''); app.$('filter').value = 'modified'; app.$('filter').dispatchEvent(new app.window.Event('change'));
  assert.equal(app.window.document.querySelectorAll('.line-row').length, 1);
  app.click('sample-btn'); assert.equal(app.$('revision').textContent, 'v002');
  app.window.confirm = () => true; app.click('sample-btn'); assert.equal(app.$('revision').textContent, 'v001');
  assert.deepEqual(app.state(), sampleProject()); app.dom.window.close();
});
test('DOM: hostile imported strings render as text, not executable HTML', async () => {
  const app = setup(); app.click('import-btn'); app.input('import-text', 'line_id,character,text\nXSS,甲,<img src=x onerror=alert(1)>'); app.click('preview-btn'); app.click('apply-import'); await tick();
  assert.equal(app.window.document.querySelectorAll('img').length, 0); assert.match(app.$('line-list').textContent, /<img/); app.dom.window.close();
});
test('DOM: unreadable drafts stay byte-identical through fallback work, import and reset', async t => {
  const old = createProduction(createProject([{ line_id: 'OLD', character: '甲', text: '保留旧草稿原文' }], '旧草稿'));
  const raw = JSON.stringify(old);
  const incoming = createProduction(createProject([{ line_id: 'NEW', character: '乙', text: '新导入台词' }], '新导入项目'));
  const cases = {
    'unsupported schema': JSON.stringify({ ...old, schema_version: 3 }),
    'truncated JSON': raw.slice(0, -1),
    'incomplete v2 casting': JSON.stringify({ ...old, cast: [] }),
    'explicit empty storage key': ''
  };
  for (const [label, saved] of Object.entries(cases)) {
    await t.test(label, async () => {
      const app = setup(saved);
      const key = 'minimax_studio_production_v2';
      const confirmMessages = [];
      app.window.confirm = message => { confirmMessages.push(message); return true; };
      try {
        const unchanged = () => assert.equal(app.window.localStorage.getItem(key), saved);
        unchanged();
        assert.match(app.$('notice').textContent, /不可读取.*原草稿未被覆盖/);
        app.click('check-btn');
        unchanged();
        assert.equal(confirmMessages.length, 0);
        assert.match(app.$('notice').textContent, /预检完成.*原草稿未覆盖/);
        assert.match(app.$('storage-status').textContent, /未覆盖.*仅留在本页/);
        assert.doesNotMatch(app.$('storage-status').textContent, /已保存到此浏览器/);

        app.input('text', '只在本页的台词');
        app.click('save-btn');
        unchanged();
        assert.match(app.$('notice').textContent, /未保存到浏览器/);
        app.click('project-btn');
        const exported = JSON.parse(await app.downloads.at(-1).blob.text());
        assert.equal(exported.project.lines[0].text, '只在本页的台词');

        submitCast(app);
        unchanged();
        assert.doesNotMatch(app.$('notice').textContent, /角色配置已保存/);
        assert.match(app.$('notice').textContent, /角色配置已更新.*原草稿未覆盖/);
        const leave = new app.window.Event('beforeunload', { cancelable: true });
        app.window.dispatchEvent(leave);
        assert.equal(leave.defaultPrevented, true);

        app.click('import-btn');
        app.input('import-text', JSON.stringify(incoming));
        app.click('preview-btn');
        assert.match(app.$('import-preview').textContent, /原草稿未覆盖/);
        app.click('apply-import');
        await tick();
        unchanged();
        assert.equal(app.$('project-title').textContent, incoming.project.title);
        assert.match(app.$('notice').textContent, /导入本页.*原草稿未覆盖/);

        if (label === 'truncated JSON') {
          const archive = await buildProductionExport(incoming, new Map(), { approvedOnly: false });
          const zipFile = new Blob([zipFiles(archive.files)]);
          Object.defineProperty(zipFile, 'name', { value: 'synthetic.zip' });
          app.click('import-btn');
          Object.defineProperty(app.$('import-file'), 'files', { value: [zipFile] });
          app.$('import-file').dispatchEvent(new app.window.Event('change'));
          await tick();
          assert.match(app.$('import-preview').textContent, /工作包.*原草稿未覆盖/);
          app.click('apply-import');
          await tick();
          unchanged();
          assert.match(app.$('notice').textContent, /导入本页.*原草稿未覆盖/);
        }

        app.click('sample-btn');
        unchanged();
        assert.ok(confirmMessages.some(message => /只替换本页项目.*不会覆盖浏览器原草稿/.test(message)));
        assert.match(app.$('notice').textContent, /本页已重置.*原草稿未覆盖/);
        assert.equal(app.$('project-title').textContent, sampleProject().title);
      } finally { app.dom.window.close(); }
    });
  }
});

test('DOM: role feedback does not claim browser storage after rejection', () => {
  const original = JSON.stringify(createProduction(sampleProject()));
  const key = 'minimax_studio_production_v2';
  for (const failure of ['conflict', 'quota']) {
    const app = setup(original);
    try {
      const before = failure === 'conflict' ? '更新来自另一标签页' : original;
      if (failure === 'conflict') app.window.localStorage.setItem(key, before);
      else app.window.Storage.prototype.setItem = () => { throw new Error('full'); };
      submitCast(app);
      assert.equal(app.window.localStorage.getItem(key), before);
      assert.match(app.$('notice').textContent, /未保存到浏览器/);
      assert.doesNotMatch(app.$('notice').textContent, /角色配置已保存/);
    } finally { app.dom.window.close(); }
  }
});

test('DOM: browser quota failure keeps the current project exportable', () => {
  const app = setup();
  app.window.Storage.prototype.setItem = () => { throw new Error('full'); };
  app.click('check-btn'); assert.match(app.$('storage-status').textContent, /保存失败/);
  const event = new app.window.Event('beforeunload', { cancelable: true }); app.window.dispatchEvent(event); assert.equal(event.defaultPrevented, true);
  app.click('project-btn'); assert.equal(app.downloads.length, 1); app.dom.window.close();
});
test('DOM: slower file read cannot replace later user-edited import text', async () => {
  const app = setup(); app.click('import-btn'); let finish;
  Object.defineProperty(app.$('import-file'), 'files', { value: [{ size: 20, arrayBuffer: () => new Promise(resolve => { finish = resolve; }) }] });
  app.$('import-file').dispatchEvent(new app.window.Event('change'));
  app.input('import-text', 'line_id,character,text\nMANUAL,甲,手动输入');
  finish(new TextEncoder().encode('line_id,character,text\nSTALE,乙,旧文件').buffer); await Promise.resolve(); await Promise.resolve();
  assert.match(app.$('import-text').value, /MANUAL/); assert.doesNotMatch(app.$('import-text').value, /STALE/); app.dom.window.close();
});

test('DOM: another editing tab cannot be silently overwritten', () => {
  const app = setup();
  app.window.localStorage.setItem('minimax_studio_production_v2', 'other-tab-snapshot');
  app.input('text', '本页修改'); app.click('save-btn');
  assert.equal(app.window.localStorage.getItem('minimax_studio_production_v2'), 'other-tab-snapshot');
  assert.match(app.$('storage-status').textContent, /其他标签页/);
  assert.match(app.$('notice').textContent, /未保存到浏览器/);
  const event = new app.window.Event('beforeunload', { cancelable: true }); app.window.dispatchEvent(event); assert.equal(event.defaultPrevented, true);
  app.click('project-btn'); assert.equal(app.downloads.length, 1); app.dom.window.close();
});

test('DOM: compiled standalone HTML initializes, edits and preflights without module imports', () => {
  const target = join(mkdtempSync(join(tmpdir(), 'minimax-bundle-dom-')), 'preview.html');
  execFileSync('python3', ['scripts/build_offline.py', target]);
  const bundled = readFileSync(target, 'utf8');
  const dom = new JSDOM(bundled, { url: 'https://offline.test/preview.html', runScripts: 'outside-only' });
  dom.window.TextEncoder = TextEncoder; dom.window.TextDecoder=TextDecoder; dom.window.eval(dom.window.document.querySelector('script').textContent);
  const doc = dom.window.document; assert.equal(doc.querySelectorAll('.line-row').length, 20);
  doc.getElementById('text').value = '编译产物验证'; doc.getElementById('text').dispatchEvent(new dom.window.Event('input', {bubbles:true}));
  doc.getElementById('save-btn').click(); doc.getElementById('check-btn').click();
  assert.equal(doc.getElementById('revision').textContent, 'v002');
  assert.match(doc.getElementById('check-count').textContent, /1 次预检/);
  assert.equal(doc.getElementById('count-missing').textContent, '20'); dom.window.close();
});

// Synthetic PCM is a test fixture only. It is never included as sample speech in the product.
function fixtureWav(){const bytes=new Uint8Array(6444),view=new DataView(bytes.buffer),tag=(at,s)=>[...s].forEach((c,i)=>bytes[at+i]=c.charCodeAt(0));tag(0,'RIFF');view.setUint32(4,bytes.length-8,true);tag(8,'WAVE');tag(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,32000,true);view.setUint32(28,64000,true);view.setUint16(32,2,true);view.setUint16(34,16,true);tag(36,'data');view.setUint32(40,6400,true);for(let i=44;i<bytes.length;i+=2)view.setInt16(i,i%4?500:-500,true);return bytes;}
async function until(check){for(let i=0;i<60;i++){if(check())return;await tick();}assert.fail('Expected DOM state did not arrive');}
function singleProject(count=1){const source=sampleProject();source.lines=source.lines.slice(0,count);return source;}
function submitCast(app){app.click('cast-btn');app.$('cast-voice').value='male-qn-qingse';app.$('cast-form').dispatchEvent(new app.window.Event('submit',{cancelable:true,bubbles:true}));}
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
