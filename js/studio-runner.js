// Controlled Studio operation polling/cancellation/recovery runner & generation loading-overlay helper.

const _STUDIO_SESSION = typeof computeStudioActionVisibility === 'function'
  ? { computeStudioActionVisibility, clearExpiredStudioHandle, dispatchModelGeneration }
  : require('./workbench-session.js');

const _PROVIDER_GALLERY = typeof buildSavedWorkPayload === 'function'
  ? { buildSavedWorkPayload }
  : require('./works-gallery.js');

const _STUDIO_MODELS = typeof isModelSupported === 'function'
  ? { isModelSupported }
  : require('./model-adapters.js');

async function runWithLoadingOverlay({ workspaceEl, generateBtn, utils, progressText }, action) {
  generateBtn.disabled = true;
  generateBtn.innerHTML = '<span class="loading-spinner" style="width:18px;height:18px;border-width:2px;margin:0;"></span><span>生成中...</span>';
  const overlay = utils.createLoadingOverlay(progressText);
  if (workspaceEl) {
    workspaceEl.style.position = 'relative';
    workspaceEl.appendChild(overlay);
  }
  try {
    return await action();
  } finally {
    generateBtn.disabled = false;
    generateBtn.innerHTML = '<span class="btn-icon">✨</span><span>开始生成</span>';
    if (overlay._cleanup) overlay._cleanup();
    overlay.remove();
  }
}

// Explicit Direct and historical authenticated backend generation. The
// coordinator supplies the originating session check; no provider response may
// render, refresh quota, or save a work into a replacement account.
async function runProviderGeneration({
  directMode, modelId, params, directApi, legacyBackendApi, isCurrent,
  onSetGenerating, loadQuota, renderResult, renderError, renderQuotaError,
  workspaceEl, generateBtn, utils, progressText
}) {
  onSetGenerating(true);
  try {
    await runWithLoadingOverlay({ workspaceEl, generateBtn, utils, progressText }, async () => {
      const outcome = await _STUDIO_SESSION.dispatchModelGeneration({
        directMode, modelId, params, directApi, legacyBackendApi
      });
      if (!isCurrent()) return;
      if (!directMode) await loadQuota();
      if (!isCurrent()) return;
      if (!outcome.succeeded) {
        renderError(outcome.errorMessage);
        utils.showToast(outcome.errorMessage, 'error');
        return;
      }
      renderResult(outcome.resultData, params);
      if (!directMode) {
        try {
          await legacyBackendApi.saveWork(_PROVIDER_GALLERY.buildSavedWorkPayload(
            modelId, params, outcome.resultData, value => directApi.getMediaUrl(value)));
        } catch (error) {
          console.error('Failed to save work:', error.message);
        }
      }
      if (isCurrent()) utils.showToast('生成成功！', 'success');
    });
  } catch (error) {
    if (!isCurrent()) return;
    const message = error?.message || '生成失败';
    if (!directMode && error?.quota) renderQuotaError(error);
    else renderError(message);
    utils.showToast(message, 'error');
  } finally {
    onSetGenerating(false);
  }
}

class StudioOperationRunner {
  constructor({
    localStudio,
    cancelBtn,
    resumeBtn,
    generateBtn,
    onSetGenerating,
    isGenerating,
    getCurrentModel,
    onSwitchModel,
    onRenderResult,
    captureAudioPreview,
    onShowEmpty,
    onRenderError,
    onToast
  }) {
    this.localStudio = localStudio;
    this.cancelBtn = cancelBtn;
    this.resumeBtn = resumeBtn;
    this.generateBtn = generateBtn;
    this.onSetGenerating = onSetGenerating;
    this.isGenerating = isGenerating;
    this.getCurrentModel = getCurrentModel;
    this.onSwitchModel = onSwitchModel;
    this.onRenderResult = onRenderResult;
    this.captureAudioPreview = captureAudioPreview;
    this.onShowEmpty = onShowEmpty;
    this.onRenderError = onRenderError;
    this.onToast = onToast;
    this.controller = null;
    this.cancelling = false;
    this.lastPresentation = null;
  }

  remembered() {
    return this.localStudio?.remembered() || null;
  }

  updateActions() {
    if (!this.localStudio) return;
    const busy = this.isGenerating() || this.cancelling;
    const visibility = _STUDIO_SESSION.computeStudioActionVisibility(this.localStudio, busy);
    if (this.cancelBtn) {
      this.cancelBtn.hidden = visibility.cancelHidden;
      this.cancelBtn.disabled = this.cancelling;
    }
    if (this.resumeBtn) this.resumeBtn.hidden = visibility.resumeHidden;
    if (this.generateBtn) this.generateBtn.disabled = visibility.generateDisabled;
  }

  async run(action, { id, preview } = {}) {
    this.onSetGenerating(true);
    const controller = new AbortController();
    this.controller = controller;
    let state = null;
    let audio = null;
    try {
      const pending = action(controller.signal);
      // start() allocates and remembers its ID before its first await. Keep it
      // even when a definitive submission rejection clears the pending handle.
      id ??= this.remembered();
      this.updateActions();
      state = await pending;
      if (state.status === 'completed' && ['speech', 'music'].includes(state.modality)) {
        audio = await this.localStudio.downloadAudio(state.id, state.result?.audioUrl, controller.signal);
      }
      controller.signal.throwIfAborted();
    } catch (error) {
      state = null; // Never expose a partial or unverified WAV.
      if (!controller.signal.aborted) {
        _STUDIO_SESSION.clearExpiredStudioHandle(this.localStudio, error, id);
        const isSameResult = !this.remembered() && (!this.localStudio.last || this.localStudio.last === id);
        this.onRenderError(error.message || '本地任务未完成', isSameResult ? preview : null);
      }
    } finally {
      this.onSetGenerating(false);
      this.controller = null;
    }

    try {
      if (state) this.presentState(state, audio);
    } catch (error) {
      this.onRenderError(error.message || '本地结果无效');
    }
    this.updateActions();
  }

  presentState(state, audio) {
    if (state.status === 'cancelled') {
      this.localStudio.remember(null);
      this.onShowEmpty();
      this.lastPresentation = { id: state.id };
      this.onToast?.('本地任务已取消', 'info');
      return;
    }
    if (state.status !== 'completed' || !_STUDIO_MODELS.isModelSupported(state.modality, true)) return;
    if (state.modality !== this.getCurrentModel()) this.onSwitchModel(state.modality);
    this.onRenderResult(state.result, {}, audio, state.id);
    this.localStudio.rememberResult(state.id);
    this.localStudio.remember(null);
    this.lastPresentation = { id: state.id };
    this.onToast?.('已取得本地演示结果', 'success');
  }

  async start(modality, params) {
    if (this.remembered()) {
      this.onToast?.('请先恢复或取消上一个后台任务', 'warning');
      return;
    }
    await this.run(signal => this.localStudio.start(modality, params, signal));
  }

  async resume() {
    const pending = this.remembered();
    const id = pending || this.localStudio?.last;
    if (id && !this.isGenerating() && !this.cancelling) {
      const preview = !pending ? this.captureAudioPreview?.(id) : null;
      await this.run(signal => this.localStudio.poll(id, signal), { id, preview });
    }
  }

  async cancel() {
    const id = this.remembered();
    if (!id || this.cancelling) return;
    this.cancelling = true;
    const previousPresentation = this.lastPresentation;
    const alreadyPresented = () => this.lastPresentation !== previousPresentation && this.lastPresentation?.id === id;
    this.updateActions();
    try {
      // Server decides whether cancellation or completion won.
      const state = await this.localStudio.cancel(id);
      // Polling may have already shown this operation while DELETE was in flight.
      if (alreadyPresented()) return;
      if (state.status === 'cancelled') this.controller?.abort();
      if (state.status === 'cancelled') this.presentState(state);
      else if (!this.isGenerating()) await this.run(() => Promise.resolve(state), { id });
    } catch (error) {
      if (alreadyPresented()) return;
      if (!this.isGenerating()) _STUDIO_SESSION.clearExpiredStudioHandle(this.localStudio, error, id);
      this.onRenderError(error.message || '取消结果未知');
    } finally {
      this.cancelling = false;
      this.updateActions();
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    runWithLoadingOverlay,
    runProviderGeneration,
    StudioOperationRunner
  };
}
