import { parseCSV, mergeRows, MAX_INPUT_BYTES } from './dialogue-core.mjs';
import { createProduction, hasDangerousKey, migrateLegacyProject, parseProduction, syncProject, VOICES } from './production-core.mjs';

export const STORAGE_KEY = 'minimax_studio_production_v2';
export const LEGACY_STORAGE_KEY = 'minimax_studio_offline_dialogue_v1';
export const QUEUE_STORAGE_KEY = 'minimax_dialogue_queue_v2';

export const LINE_STATUS_LABELS = Object.freeze({
  approved: '已审核',
  pending_review: '待试听审核',
  stale: '设置已变 · 旧音频',
  rejected: '已退回',
  missing_asset: '音频文件缺失',
  missing_audio: '无音频'
});

export const QUEUE_JOB_LABELS = Object.freeze({
  queued: '等待',
  running: '请求中',
  done: '录音待审核',
  failed: '失败',
  uncertain: '结果不确定',
  stale: '内容已变',
  cancelled: '已取消'
});

export function statusLabel(status) {
  return LINE_STATUS_LABELS[status] ?? status;
}

export function loadProductionDraft(storage) {
  let production = createProduction();
  let storedSnapshot = null;
  let restoredMessage = '';
  let storageWarning = '';
  let draftStorageBlocked = false;
  try {
    const saved = storage.getItem(STORAGE_KEY);
    storedSnapshot = saved;
    if (saved !== null) {
      production = parseProduction(saved);
      restoredMessage = '已恢复此浏览器的项目草稿（未加密）· 建议另存 JSON 备份';
    } else {
      const old = storage.getItem(LEGACY_STORAGE_KEY);
      if (old !== null) production = migrateLegacyProject(old);
    }
  } catch {
    // A v2 save would shadow a recoverable v1 draft, even without changing its bytes.
    draftStorageBlocked = true;
    storageWarning = '浏览器原草稿不可读取，已显示示例。原草稿未被覆盖，本页项目仅保存在内存；请另存 JSON 或工作包。';
  }
  return { production, storedSnapshot, restoredMessage, storageWarning, draftStorageBlocked };
}

export function saveProductionDraft(storage, production, storedSnapshot, draftStorageBlocked = false) {
  // Matching the unreadable bytes is not permission to replace them with the fallback example.
  if (draftStorageBlocked) return {
    ok: false,
    storedSnapshot,
    statusMessage: '浏览器原草稿不可读取，未覆盖。当前修改仅留在本页，请另存项目 JSON 或工作包。'
  };
  try {
    if (storage.getItem(STORAGE_KEY) !== storedSnapshot) {
      return {
        ok: false,
        storedSnapshot,
        statusMessage: '其他标签页已修改此项目；本页未覆盖。请另存 JSON 后刷新，避免丢失修改'
      };
    }
    const content = JSON.stringify(production);
    if (new TextEncoder().encode(content).length > MAX_INPUT_BYTES) {
      throw new Error('草稿已超过 2 MiB，请导出备份');
    }
    storage.setItem(STORAGE_KEY, content);
    return {
      ok: true,
      storedSnapshot: content,
      statusMessage: '已保存到此浏览器（未加密）· 建议另存 JSON，避免浏览器清理造成丢失'
    };
  } catch {
    return {
      ok: false,
      storedSnapshot,
      statusMessage: '浏览器保存失败：本次内容仍在内存中，请立即另存项目 JSON'
    };
  }
}

export function filterDialogueStates(states, query = '', filter = 'all') {
  const normalizedQuery = String(query ?? '').trim().toLowerCase();
  return states.filter(({ line, status }) =>
    (!normalizedQuery || `${line.line_id} ${line.character} ${line.text}`.toLowerCase().includes(normalizedQuery)) &&
    (filter === 'all' ||
      (filter === 'modified' && line.revision > 1) ||
      (filter === 'unchecked' && !line.checks) ||
      (filter === 'checked' && line.checks) ||
      status === filter)
  );
}

export function summarizeCastRoles(project, cast) {
  const counts = new Map();
  for (const line of project.lines) {
    counts.set(line.character, (counts.get(line.character) || 0) + 1);
  }
  return [...counts.entries()].map(([character, count]) => {
    const assigned = cast.find(item => item.character === character);
    const voiceId = assigned?.voice_id || '';
    const voiceLabel = voiceId
      ? (VOICES.find(([id]) => id === voiceId)?.[1] ?? voiceId)
      : '点击分配音色';
    return {
      character,
      count,
      voiceId,
      voiceLabel,
      avatar: [...character][0] || ''
    };
  });
}

const LINE_SCALAR_FIELDS = Object.freeze([
  'line_id',
  'character',
  'text',
  'emotion',
  'direction',
  'revision'
]);

const HISTORY_SCALAR_FIELDS = Object.freeze([
  'revision',
  'character',
  'text',
  'emotion',
  'direction'
]);

function scalarFieldsEqual(a, b, fields) {
  return fields.every(field => a[field] === b[field]);
}

function historyEntriesEqual(a, b) {
  const listA = Array.isArray(a) ? a : [];
  const listB = Array.isArray(b) ? b : [];
  if (listA.length !== listB.length) return false;
  for (let i = 0; i < listA.length; i++) {
    const entryA = listA[i];
    const entryB = listB[i];
    if (entryA === entryB) continue;
    if (!entryA || !entryB) return false;
    if (
      !scalarFieldsEqual(entryA, entryB, HISTORY_SCALAR_FIELDS) ||
      (entryA.checks ?? 0) !== (entryB.checks ?? 0)
    ) {
      return false;
    }
  }
  return true;
}

function linesEqual(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    scalarFieldsEqual(a, b, LINE_SCALAR_FIELDS) &&
    (a.checks ?? 0) === (b.checks ?? 0) &&
    historyEntriesEqual(a.history, b.history)
  );
}

export function previewDialogueImport(raw, production, project) {
  const isProject = String(raw ?? '').trim().startsWith('{');
  const next = isProject
    ? parseProduction(raw)
    : syncProject(production, mergeRows(project, parseCSV(raw)));
  const importedProject = next.project;
  const prior = new Map(project.lines.map(line => [line.line_id, line]));
  let added = 0;
  let changed = 0;
  for (const line of importedProject.lines) {
    const prev = prior.get(line.line_id);
    if (!prev) {
      added++;
    } else if (!linesEqual(line, prev)) {
      changed++;
    }
  }
  const message = isProject
    ? `JSON 将整体替换当前项目：${importedProject.title}，${importedProject.lines.length} 条台词。若需保留当前项目，请取消并另存 JSON。`
    : `CSV 将按 ID 合并：新增 ${added} 条，更新 ${changed} 条；未列出的原台词保留。合计 ${importedProject.lines.length} 条。`;
  return { next, isProject, added, changed, message };
}

export function restoreQueueRecords(storage) {
  let storedQueueSnapshot = null;
  let queueStorageBlocked = '';
  let jobs = [];
  let serial = 0;
  let paused = false;

  try {
    storedQueueSnapshot = storage.getItem(QUEUE_STORAGE_KEY);
    const old = JSON.parse(storedQueueSnapshot ?? '[]');
    if (!Array.isArray(old) || hasDangerousKey(old)) throw new Error('Invalid queue');
    const valid = old.filter(job =>
      job &&
      typeof job.status === 'string' && Object.hasOwn(QUEUE_JOB_LABELS, job.status) &&
      Number.isSafeInteger(job.job_id) &&
      job.job_id > 0 &&
      typeof job.line_id === 'string' &&
      /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(job.line_id) &&
      typeof job.fingerprint === 'string' &&
      job.fingerprint.length <= 16000 &&
      typeof job.operation_id === 'string' &&
      /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(job.operation_id)
    );
    // Keep the original bytes if even one record is malformed. Valid records can
    // still be displayed/recovered, but filtering cannot destroy an operation ID.
    if (valid.length !== old.length) {
      queueStorageBlocked = '部分队列记录读取失败：原记录未覆盖，请先核查浏览器存储；暂不新发生成请求';
    }
    jobs = valid.map(job => ({
      line_id: job.line_id,
      revision: job.revision,
      fingerprint: job.fingerprint,
      operation_id: job.operation_id,
      session_id: typeof job.session_id === 'string' ? job.session_id : null,
      job_id: job.job_id,
      status: job.status === 'running'
        ? 'uncertain'
        : job.status === 'queued'
          ? 'cancelled'
          : job.status,
      error: job.status === 'running'
        ? '页面曾中断：上次请求结果不确定，不会自动重试'
        : String(job.error || '').slice(0, 300),
      recover_only: Boolean(job.recover_only),
      uncertain: job.status === 'running' || job.status === 'uncertain' || Boolean(job.uncertain)
    }));
    serial = jobs.reduce((max, job) => Math.max(max, job.job_id), 0);
    paused = jobs.length > 0;
  } catch {
    queueStorageBlocked = '队列读取失败：原记录未覆盖，请先核查浏览器存储；暂不新发生成请求';
  }

  return { storedQueueSnapshot, jobs, serial, paused, queueStorageBlocked };
}

export function saveQueueRecords(storage, jobs, storedQueueSnapshot, queueStorageBlocked = '') {
  try {
    if (queueStorageBlocked) throw new Error(queueStorageBlocked);
    if (storage.getItem(QUEUE_STORAGE_KEY) !== storedQueueSnapshot) {
      const conflictReason = '其他标签页已更新队列；本页未覆盖。请保持本页打开，先恢复未确定结果并备份工作包，再刷新';
      return {
        ok: false,
        storedQueueSnapshot,
        queueStorageBlocked: conflictReason,
        queueWarning: conflictReason
      };
    }
    const content = JSON.stringify(jobs);
    storage.setItem(QUEUE_STORAGE_KEY, content);
    return {
      ok: true,
      storedQueueSnapshot: content,
      queueStorageBlocked: '',
      queueWarning: ''
    };
  } catch {
    return {
      ok: false,
      storedQueueSnapshot,
      queueStorageBlocked,
      queueWarning: queueStorageBlocked || '队列保存失败：请保持本页打开并先恢复未确定结果'
    };
  }
}

export function selectVisibleQueueJobs(jobs, recentLimit = 30) {
  // Failed / uncertain operations must stay visible even in a long batch. Losing
  // their IDs could turn a read-only recovery into an accidentally billed retry.
  const priority = [];
  const nonPriority = [];
  for (const job of jobs) {
    if (job.uncertain || job.status === 'failed' || job.status === 'uncertain' || job.status === 'running') {
      priority.push(job);
    } else {
      nonPriority.push(job);
    }
  }
  const tail = recentLimit > 0 ? nonPriority.slice(-recentLimit) : [];
  const visible = priority.length ? [...priority, ...tail] : tail;
  return {
    visible,
    hiddenCount: Math.max(0, jobs.length - visible.length)
  };
}

export function summarizeQueueState(jobs, meta = {}, queueWarning = '') {
  const finished = new Set(jobs.filter(job => job.status === 'done').map(job => job.operation_id)).size;
  const waiting = jobs.filter(job => job.status === 'queued').length;
  const failed = jobs.filter(job => ['failed', 'uncertain'].includes(job.status)).length;
  const runState = meta.running ? '处理中' : meta.paused ? '已暂停' : '未运行';
  const summaryText = `${finished} 已完成 · ${waiting} 等待 · ${failed} 失败 / 结果不确定 · ${runState} · 不会自动重试${queueWarning ? ' · ' + queueWarning : ''}`;
  return { finished, waiting, failed, summaryText };
}

export function validateJobRecovery({ job, project, serviceSessionId, pendingAudio, queueRunning }) {
  if (pendingAudio || queueRunning) throw new Error('已有录音操作进行中，请稍后恢复');
  if (!project.lines.some(line => line.line_id === job.line_id)) {
    throw new Error(`请先恢复包含 ${job.line_id} 的原项目，再取回旧请求；请求记录仍已保留`);
  }
  if (job.session_id && serviceSessionId !== job.session_id) {
    throw new Error('本地服务已重启，原请求缓存已失效；不能确认旧请求是否计费，请先核查账户');
  }
}

export function describeProviderStatus(connected, service = {}) {
  const enabled = Boolean(connected && service.enabled);
  return {
    title: !connected
      ? '本地服务连接失败'
      : enabled
        ? '本地生成服务已启用'
        : '本地服务已连接，真实生成仍锁定',
    description: enabled
      ? `本次预算：${service.budget?.used_requests ?? 0}/${service.budget?.max_requests ?? 0} 次请求，${service.budget?.used_characters ?? 0}/${service.budget?.max_characters ?? 0} 字符。生成可能消耗账号额度；不会自动重试。`
      : service.reason || '启动服务时需明确确认权益与本次预算',
    badge: !connected ? '服务未连接' : enabled ? '受控生成' : '未授权生成',
    generateLabel: enabled ? '生成 / 重做此条' : '生成此条 · 服务未启用'
  };
}
