import { fingerprint, buildSpeechRequest, audioDigest } from './production-core.mjs';
import { ProductionQueue } from './production-queue.mjs';
import { QUEUE_JOB_LABELS, restoreQueueRecords, saveQueueRecords, selectVisibleQueueJobs, summarizeQueueState, validateJobRecovery, describeProviderStatus } from './dialogue-state.mjs';

export function createDialogueQueueController(deps) {
  const {
    $,
    node,
    browserStorage,
    getProduction,
    getProject,
    selected,
    getProjectEpoch,
    isDirty,
    requireSaved,
    getPendingAudio,
    addAudio,
    action,
    operationId,
    queuedItem,
    getLineStates,
    notify,
  } = deps;

  let service = { enabled: false, reason: '未连接本地生成服务' };
  let unpersistedQueue = false;
  let storedQueueSnapshot = null;
  let queueStorageBlocked = '';

  const controller = {
    queue: null,
    getService: () => service,
    isUnpersisted: () => unpersistedQueue,
    renderQueue,
    refreshService,
    restoreQueue,
    bindControls,
  };

  function renderQueue(jobs, meta) {
    const production = getProduction();
    const project = getProject();
    const savedQueue = saveQueueRecords(browserStorage(), jobs, storedQueueSnapshot, queueStorageBlocked);
    unpersistedQueue = !savedQueue.ok;
    storedQueueSnapshot = savedQueue.storedQueueSnapshot;
    queueStorageBlocked = savedQueue.queueStorageBlocked;
    const summary = summarizeQueueState(jobs, meta, savedQueue.queueWarning);
    $('queue-summary').textContent = summary.summaryText;
    $('generate-line-btn').disabled = !service.enabled || unpersistedQueue || meta.running || !production.cast.find(item => item.character === selected().character)?.voice_id;
    $('queue-start-btn').disabled = !service.enabled || unpersistedQueue || meta.running || !summary.waiting; $('queue-pause-btn').disabled = !meta.running;
    $('queue-list').replaceChildren();
    const { visible, hiddenCount } = selectVisibleQueueJobs(jobs);
    if (hiddenCount > 0) $('queue-list').append(node('p', 'muted-note', \`显示全部异常任务及最近 30 个其他任务；另有 \${hiddenCount} 个任务保留在队列中。\`));
    for (const job of visible) {
      const row = node('div', 'queue-row'), left = node('div'); left.append(node('span', '', \`\${job.line_id} · \${QUEUE_JOB_LABELS[job.status]}\`));
      if (job.error) left.append(node('p', 'error', job.error)); row.append(left);
      if (['failed', 'uncertain', 'stale', 'cancelled'].includes(job.status)) {
        const controls = node('div', 'take-actions');
        if (job.uncertain) {
          const recover = node('button', 'soft-button', '恢复上次结果');
          recover.disabled = meta.running || document.body.dataset.localService!=='true';
          recover.addEventListener('click', () => action(async () => {
            if (getPendingAudio()) throw new Error('正在导入录音，请稍后恢复');
            const owner = getProjectEpoch();
            const checkCurrent = () => {
              if (owner === getProjectEpoch()) return;
              const error = new Error('项目已切换，已停止本次恢复。请回到原项目后重试；旧请求记录仍保留。');
              error.uncertain = true;
              throw error;
            };
            await refreshService(checkCurrent);
            checkCurrent();
            validateJobRecovery({ job, project: getProject(), serviceSessionId: service.session_id, pendingAudio: getPendingAudio(), queueRunning: controller.queue.running });
            controller.queue.add([{ ...job, recover_only: true }]);
            const pending = controller.queue.jobs.find(item => item.operation_id === job.operation_id && item.recover_only && item.status === 'queued');
            if (pending) {
              await controller.queue.start(pending.job_id, checkCurrent);
              checkCurrent();
              if (pending.status === 'done') {
                for (const previous of controller.queue.jobs.filter(item => item.operation_id === job.operation_id)) {
                  previous.status = 'done'; previous.uncertain = false; previous.error = '';
                }
                controller.queue.emit();
              }
            }
          })); controls.append(recover);
        }
        const retry = node('button', 'soft-button', job.uncertain ? '另发新请求' : '重新排入'); retry.addEventListener('click', () => action(() => {
          if (job.uncertain && !window.confirm('上次请求可能已消耗额度。请先尝试恢复结果；另发新请求可能再次计费。确认排入新的生成请求？')) return;
          const line = project.lines.find(item => item.line_id === job.line_id);
          if (!line) throw new Error('该台词已不在项目中');
          controller.queue.add([queuedItem(line)]);
        })); controls.append(retry); row.append(controls);
      } $('queue-list').append(row);
    }
  }

  controller.queue = new ProductionQueue({ run: async (job, signal, checkCurrent) => {
    const production = getProduction();
    checkCurrent?.();
    if (!job.recover_only && unpersistedQueue) throw new Error('队列未可靠保存，未发送生成请求；请先处理队列存储提示');
    if (!job.recover_only && job.fingerprint !== fingerprint(production, job.line_id)) { const error = new Error('台词或配音参数已改变，请按新内容重新排队'); error.code = 'STALE'; throw error; }
    if (!job.recover_only && !service.enabled) throw new Error('本地生成服务未启用，未发送模型请求');
    if (job.recover_only && job.session_id && service.session_id !== job.session_id) { const error = new Error('服务会话已变化，不能恢复旧缓存；请先核查是否已计费'); error.uncertain = true; throw error; }
    if (!job.recover_only) { job.session_id = service.session_id ?? null; controller.queue.emit(); if (unpersistedQueue) throw new Error('请求记录未可靠保存，未发送生成请求；请先处理队列存储提示'); }
    const payload = job.recover_only ? null : buildSpeechRequest(production, job.line_id, job.operation_id);
    let response, result;
    try {
      response = await fetch(job.recover_only ? \`/api/dialogue/result?operation_id=\${encodeURIComponent(job.operation_id)}\` : '/api/dialogue/generate', job.recover_only ? { cache: 'no-store', signal } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal });
      checkCurrent?.();
      result = await response.json();
      checkCurrent?.();
    } catch {
      checkCurrent?.();
      const error = new Error('服务响应未完整接收；先恢复上次结果，不要直接另发请求'); error.uncertain = true; throw error;
    }
    if (!response.ok || result.error) { const error = new Error(result.error?.message || \`生成失败 (\${response.status})\`); error.uncertain = Boolean(result.error?.uncertain) || job.recover_only; throw error; }
    try {
      if (result.operation_id !== job.operation_id || result.audio?.format !== 'wav' || typeof result.audio.base64 !== 'string' || result.audio.base64.length > 28 * 1024 * 1024) throw new Error('服务未返回本次请求的有效 WAV');
      const bytes = Uint8Array.from(atob(result.audio.base64), character => character.charCodeAt(0));
      const digest = await audioDigest(bytes);
      checkCurrent?.();
      if (digest !== result.audio.sha256) throw new Error('返回音频的 SHA-256 校验失败');
      await addAudio(job.line_id, bytes, { source: 'minimax', fingerprint: job.fingerprint, revision: job.revision, checkCurrent });
      checkCurrent?.();
    } catch (cause) {
      checkCurrent?.();
      const error = new Error(\`\${cause.message}；生成可能已完成，请恢复上次结果\`); error.uncertain = true; throw error;
    }
    await refreshService(checkCurrent);
    checkCurrent?.();
  }, onChange: renderQueue });

  async function refreshService(checkCurrent) {
    if (document.body.dataset.localService!=='true') return;
    let connected = false, nextService;
    try {
      const response = await fetch('/api/dialogue/status', { cache: 'no-store' });
      checkCurrent?.();
      if (!response.ok) throw new Error('状态读取失败');
      nextService = await response.json();
      connected = true;
    } catch { nextService = { enabled: false, reason: '本地服务连接失败' }; }
    checkCurrent?.();
    service = nextService;
    const banner = describeProviderStatus(connected, service);
    $('provider-title').textContent = banner.title;
    $('provider-description').textContent = banner.description;
    $('provider-badge').textContent = banner.badge;
    $('generate-line-btn').textContent = banner.generateLabel;
    renderQueue(controller.queue.jobs, { running: controller.queue.running, paused: controller.queue.paused });
  }

  function restoreQueue() {
    const restoredQueue = restoreQueueRecords(browserStorage());
    storedQueueSnapshot = restoredQueue.storedQueueSnapshot;
    queueStorageBlocked = restoredQueue.queueStorageBlocked;
    controller.queue.jobs = restoredQueue.jobs;
    controller.queue.serial = restoredQueue.serial;
    controller.queue.paused = restoredQueue.paused;
    renderQueue(controller.queue.jobs, { running: false, paused: controller.queue.paused });
  }

  function bindControls() {
    $('generate-line-btn').addEventListener('click', () => action(async () => {
      if (!requireSaved()) return;
      if (controller.queue.running || getPendingAudio()) throw new Error('已有录音操作进行中，请等待它结束');
      buildSpeechRequest(getProduction(), selected().line_id, operationId());
      const item = queuedItem(selected());
      controller.queue.add([item]);
      const job = controller.queue.jobs.find(entry => entry.line_id === item.line_id && entry.fingerprint === item.fingerprint && entry.status === 'queued');
      if (job) await controller.queue.start(job.job_id);
    }));
    $('queue-missing-btn').addEventListener('click', () => action(() => {
      if (!requireSaved()) return;
      controller.queue.add(getLineStates().filter(item => item.status !== 'approved').map(item => queuedItem(item.line, item.fingerprint)));
      notify('未完成台词已排队；只有点击开始且本地服务获授权后才会生成');
    }));
    $('queue-start-btn').addEventListener('click', () => action(async () => {
      if (!requireSaved()) return;
      if (getPendingAudio()) throw new Error('正在导入录音，请稍后开始队列');
      const owner = getProjectEpoch();
      const waitingIds = () => controller.queue.jobs.filter(job => job.status === 'queued').map(job => job.job_id).join(',');
      const requestedJobs = waitingIds();
      if (!requestedJobs) return;
      await refreshService();
      if (owner !== getProjectEpoch() || requestedJobs !== waitingIds() || isDirty()) throw new Error('项目或等待队列已变化，请重新点击开始');
      if (!requireSaved()) return;
      if (getPendingAudio() || controller.queue.running) throw new Error('已有录音操作进行中，请稍后开始');
      if (!service.enabled) throw new Error(service.reason);
      await controller.queue.start();
    }));
    $('queue-pause-btn').addEventListener('click', () => controller.queue.pause());
    $('queue-cancel-btn').addEventListener('click', () => controller.queue.cancelPending());
  }

  return controller;
}
