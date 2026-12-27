import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createProject, exportFiles, sampleProject, zipFiles } from '../js/dialogue-core.mjs';
import { assignVoice, buildProductionExport, createProduction, readStoredZip } from '../js/production-core.mjs';
import { JSDOM, setup, castFixture, castNames, singleProject, submitCast, importWav, until, tick } from './_dialogue_dom_helpers.mjs';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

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
