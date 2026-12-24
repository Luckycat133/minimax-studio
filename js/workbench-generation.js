// Generation entrypoint orchestration. No DOM, provider client, or storage dependencies.
async function runWorkbenchGeneration({
  getState,
  isModelSupported,
  getParams,
  getUploadedImageData,
  validateGenerationParams,
  onShowApiKeyModal,
  onShowAuthModal,
  onSetGenerating,
  withOverlay,
  dispatch,
  onLoadQuota,
  onRenderResult,
  onRenderError,
  onRenderQuotaError,
  onSaveWork,
  onToast
}) {
  const initial = getState();
  if (!initial.modeReady || (!initial.backendReady && !initial.directMode)
      || initial.cancellingStudio || initial.isGenerating
      || !isModelSupported(initial.currentModel, Boolean(initial.localStudio))) return;
  if (!initial.user && !initial.localStudio) {
    if (initial.directMode) onShowApiKeyModal();
    else onShowAuthModal();
    return;
  }

  const params = getParams();
  const validation = validateGenerationParams(initial.currentModel, params, {
    uploadedImageData: getUploadedImageData()
  });
  if (!validation.valid) { onToast(validation.message, 'warning'); return; }

  if (initial.studioRunner) {
    await initial.studioRunner.start(initial.currentModel, params);
    return;
  }

  onSetGenerating(true);
  try {
    await withOverlay(async () => {
      const { directMode, currentModel } = getState();
      const outcome = await dispatch({ directMode, modelId: currentModel, params });
      if (!getState().directMode) await onLoadQuota();
      if (!outcome.succeeded) {
        onRenderError(outcome.errorMessage);
        onToast(outcome.errorMessage, 'error');
        return;
      }
      onRenderResult(outcome.resultData, params);
      const state = getState();
      if (!state.directMode && state.user && state.isLegacyBackend !== false) {
        try {
          await onSaveWork(state.currentModel, params, outcome.resultData);
        } catch (err) { console.error('Failed to save work:', err.message); }
      }
      onToast('生成成功！', 'success');
    });
  } catch (error) {
    if (error?.name === 'AbortError' || error?.code === 'ABORT_ERR') return;
    const msg = error?.message || '生成失败';
    if (!getState().directMode && error?.quota) onRenderQuotaError(error);
    else onRenderError(msg);
    onToast(msg, 'error');
  } finally {
    onSetGenerating(false);
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { runWorkbenchGeneration };
}
