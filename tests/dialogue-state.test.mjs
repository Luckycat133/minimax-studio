import assert from 'node:assert/strict';
import test from 'node:test';
import { sampleProject, createProject, MAX_INPUT_BYTES } from '../js/dialogue-core.mjs';
import { createProduction, assignVoice, getProductionLineStates } from '../js/production-core.mjs';
import {
  STORAGE_KEY,
  LEGACY_STORAGE_KEY,
  QUEUE_STORAGE_KEY,
  loadProductionDraft,
  saveProductionDraft,
  filterDialogueStates,
  summarizeCastRoles,
  previewDialogueImport,
  restoreQueueRecords,
  saveQueueRecords,
  selectVisibleQueueJobs,
  summarizeQueueState,
  validateJobRecovery,
  describeProviderStatus
} from '../js/dialogue-state.mjs';

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem(key) { return map.has(key) ? map.get(key) : null; },
    setItem(key, value) { map.set(key, String(value)); }
  };
}

test('dialogue-state: loadProductionDraft migrates v1, restores v2 and never overwrites corrupted JSON', () => {
  const v1Project = sampleProject();
  v1Project.lines = v1Project.lines.slice(0, 2);
  const migrated = loadProductionDraft(memoryStorage({ [LEGACY_STORAGE_KEY]: JSON.stringify(v1Project) }));
  assert.equal(migrated.production.schema_version, 2);
  assert.equal(migrated.production.project.lines.length, 2);
  assert.equal(migrated.storageWarning, '');

  const corruptStore = memoryStorage({ [STORAGE_KEY]: '{not-valid-json' });
  const fallback = loadProductionDraft(corruptStore);
  assert.equal(fallback.production.project.lines.length, 20);
  assert.match(fallback.storageWarning, /不可读取/);
  assert.equal(corruptStore.getItem(STORAGE_KEY), '{not-valid-json');
});

test('dialogue-state: saveProductionDraft enforces cross-tab snapshot equality', () => {
  const store = memoryStorage();
  const prod = createProduction();
  const first = saveProductionDraft(store, prod, null);
  assert.equal(first.ok, true);
  assert.ok(first.storedSnapshot);

  store.setItem(STORAGE_KEY, 'concurrent-tab-write');
  const conflict = saveProductionDraft(store, prod, first.storedSnapshot);
  assert.equal(conflict.ok, false);
  assert.match(conflict.statusMessage, /其他标签页/);
  assert.equal(store.getItem(STORAGE_KEY), 'concurrent-tab-write');
});

test('dialogue-state: filterDialogueStates, summarizeCastRoles and previewDialogueImport compute exact views', () => {
  let prod = createProduction();
  prod = assignVoice(prod, '林舟', { voice_id: 'male-qn-qingse' });
  const roles = summarizeCastRoles(prod.project, prod.cast);
  assert.equal(roles.length, 3);
  assert.equal(roles.find(r => r.character === '林舟').voiceLabel, '青涩青年');
  assert.equal(roles.find(r => r.character === '顾青').voiceLabel, '点击分配音色');

  const states = getProductionLineStates(prod);
  assert.equal(filterDialogueStates(states, '钥匙', 'all').length, 3);
  assert.equal(filterDialogueStates(states, '', 'modified').length, 0);

  const csvPreview = previewDialogueImport(
    'line_id,character,text\nSC01_L001,林舟,改写第一句\nSC01_L099,林舟,新增台词',
    prod,
    prod.project
  );
  assert.equal(csvPreview.isProject, false);
  assert.equal(csvPreview.added, 1);
  assert.equal(csvPreview.changed, 1);
  assert.equal(csvPreview.next.project.lines.length, 21);

  const noopCsvPreview = previewDialogueImport(
    'line_id,character,text,emotion,direction\nSC01_L001,林舟,钟停在三点一刻，可窗外的影子还在走。,疑惑,三点一刻读作十五分钟；句尾稍停',
    prod,
    prod.project
  );
  assert.equal(noopCsvPreview.added, 0);
  assert.equal(noopCsvPreview.changed, 0);
});

test('dialogue-state: queue crash recovery, partial corruption lock, priority windowing and session guard', () => {
  const rawJobs = [
    { job_id: 1, line_id: 'SC01_L001', revision: 1, fingerprint: 'fp1', operation_id: 'op_running_1234', session_id: 's1', status: 'running' },
    { job_id: 2, line_id: 'SC01_L002', revision: 1, fingerprint: 'fp2', operation_id: 'op_queued_1234', session_id: 's1', status: 'queued' },
    { invalid: true }
  ];
  const store = memoryStorage({ [QUEUE_STORAGE_KEY]: JSON.stringify(rawJobs) });
  const restored = restoreQueueRecords(store);
  assert.match(restored.queueStorageBlocked, /部分队列记录读取失败/);
  assert.equal(restored.jobs.length, 2);
  assert.equal(restored.jobs[0].status, 'uncertain');
  assert.equal(restored.jobs[0].uncertain, true);
  assert.equal(restored.jobs[1].status, 'cancelled');

  // Blocked queue storage refuses overwrite and keeps original raw bytes intact
  const blockedSave = saveQueueRecords(store, restored.jobs, restored.storedQueueSnapshot, restored.queueStorageBlocked);
  assert.equal(blockedSave.ok, false);
  assert.equal(store.getItem(QUEUE_STORAGE_KEY), JSON.stringify(rawJobs));

  // Priority windowing preserves uncertain job at index 0 across 40 done jobs
  const batch = [
    restored.jobs[0],
    ...Array.from({ length: 40 }, (_, idx) => ({
      job_id: idx + 3,
      line_id: 'SC01_L003',
      operation_id: `op_done_${idx}`,
      status: 'done',
      uncertain: false
    }))
  ];
  const { visible, hiddenCount } = selectVisibleQueueJobs(batch, 30);
  assert.equal(visible[0].operation_id, 'op_running_1234');
  assert.equal(visible.length, 31);
  assert.equal(hiddenCount, 10);

  const summary = summarizeQueueState(batch, { running: false, paused: true });
  assert.equal(summary.finished, 40);
  assert.equal(summary.failed, 1);
  assert.match(summary.summaryText, /40 已完成 · 0 等待 · 1 失败 \/ 结果不确定 · 已暂停/);

  const project = sampleProject();
  assert.throws(
    () => validateJobRecovery({
      job: restored.jobs[0],
      project,
      serviceSessionId: 'different-session',
      pendingAudio: false,
      queueRunning: false
    }),
    /本地服务已重启/
  );

  const banner = describeProviderStatus(true, {
    enabled: true,
    budget: { used_requests: 2, max_requests: 10, used_characters: 50, max_characters: 1000 }
  });
  assert.equal(banner.badge, '受控生成');
  assert.match(banner.description, /2\/10 次请求，50\/1000 字符/);
});

test('transient legacy draft read failure must not let the example mask a recoverable project', () => {
  const original = sampleProject();
  original.title = '待恢复配音工程';
  const legacy = JSON.stringify(original);
  const store = memoryStorage({ [LEGACY_STORAGE_KEY]: legacy });
  const get = store.getItem.bind(store);
  let failOnce = true;
  store.getItem = key => {
    if (key === LEGACY_STORAGE_KEY && failOnce) {
      failOnce = false;
      throw new Error('temporarily unavailable');
    }
    return get(key);
  };
  const fallback = loadProductionDraft(store);
  assert.notEqual(fallback.production.project.title, original.title);
  const saved = saveProductionDraft(store, fallback.production, fallback.storedSnapshot, fallback.draftStorageBlocked);
  assert.equal(saved.ok, false);
  assert.equal(get(STORAGE_KEY), null);
  assert.equal(get(LEGACY_STORAGE_KEY), legacy);
  assert.equal(loadProductionDraft(store).production.project.title, original.title);
});

test('legacy draft corruption or an unreadable active slot isolates the fallback for this page', () => {
  const store = memoryStorage({ [LEGACY_STORAGE_KEY]: '{broken' });
  const damaged = loadProductionDraft(store);
  assert.equal(damaged.draftStorageBlocked, true);
  assert.equal(saveProductionDraft(store, damaged.production, damaged.storedSnapshot, damaged.draftStorageBlocked).ok, false);
  assert.equal(store.getItem(STORAGE_KEY), null);
  assert.equal(store.getItem(LEGACY_STORAGE_KEY), '{broken');
  const restoredStorage = memoryStorage();
  const get = restoredStorage.getItem;
  restoredStorage.getItem = () => { throw new Error('cannot read'); };
  const unknown = loadProductionDraft(restoredStorage);
  restoredStorage.getItem = get;
  assert.equal(saveProductionDraft(restoredStorage, unknown.production, unknown.storedSnapshot, unknown.draftStorageBlocked).ok, false);
  const fresh = loadProductionDraft(restoredStorage);
  assert.equal(fresh.draftStorageBlocked, false);
  assert.equal(saveProductionDraft(restoredStorage, fresh.production, fresh.storedSnapshot, fresh.draftStorageBlocked).ok, true);
});

test('legacy migration rejects an unexportable v2 before replacing or shadowing a draft', () => {
  const rows = Array.from({length: 330}, (_, i) => ({
    line_id: 'L' + i, character: '甲', text: '台'.repeat(2000), direction: ''
  }));
  const bytes = value => new TextEncoder().encode(value).length;
  let free = MAX_INPUT_BYTES - bytes(JSON.stringify(createProject(rows), null, 2) + '\n');
  for (const row of rows) {
    const count = Math.min(free, 500);
    row.direction = 'a'.repeat(count);
    free -= count;
  }
  assert.equal(free, 0);
  const old = JSON.stringify(createProject(rows), null, 2) + '\n';
  assert.equal(bytes(old), MAX_INPUT_BYTES);
  const current = createProduction();
  assert.throws(() => previewDialogueImport(old, current, current.project), /2 MiB/);
  const storage = memoryStorage({[LEGACY_STORAGE_KEY]: old});
  const loaded = loadProductionDraft(storage);
  assert.equal(loaded.draftStorageBlocked, true);
  assert.equal(saveProductionDraft(storage, loaded.production, loaded.storedSnapshot, loaded.draftStorageBlocked).ok, false);
  assert.equal(storage.getItem(STORAGE_KEY), null);
  assert.equal(storage.getItem(LEGACY_STORAGE_KEY), old);
});
