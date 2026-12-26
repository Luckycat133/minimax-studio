// Generation entrypoint orchestration. No DOM, provider client, or storage dependencies.
const CREDENTIAL_TOKEN_RE = /\b(?:Bearer\s+[A-Za-z0-9._~+/=-]{8,}|sk-[A-Za-z0-9_-]{12,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]{10,})?)\b/gi;

function sanitizeGenerationErrorMessage(rawMessage, fallback = '生成失败') {
  if (typeof rawMessage !== 'string') return fallback;
  const trimmed = rawMessage.trim();
  if (!trimmed) return fallback;
  return trimmed.replace(CREDENTIAL_TOKEN_RE, match => (
    /^bearer\s+/i.test(match) ? 'Bearer [REDACTED]' : '[REDACTED]'
  ));
}

function isGenerationContextStale(state, targetModel, initialDirectMode) {
  return Boolean(
    !state
    || state.cancellingStudio
    || Boolean(state.directMode) !== initialDirectMode
    || state.currentModel !== targetModel
  );
}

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
  const targetModel = initial.currentModel;
  const initialDirectMode = Boolean(initial.directMode);
  if (!initial.modeReady || (!initial.backendReady && !initialDirectMode)
      || initial.cancellingStudio || initial.isGenerating
      || !isModelSupported(targetModel, Boolean(initial.localStudio))) return;
  if (!initial.user && !initial.localStudio) {
    if (initialDirectMode) onShowApiKeyModal();
    else onShowAuthModal();
    return;
  }

  const params = getParams();
  const validation = validateGenerationParams(targetModel, params, {
    uploadedImageData: getUploadedImageData()
  });
  if (!validation.valid) { onToast(validation.message, 'warning'); return; }

  if (initial.studioRunner) {
    await initial.studioRunner.start(targetModel, params);
    return;
  }

  onSetGenerating(true);
  try {
    await withOverlay(async () => {
      const preDispatch = getState();
      if (isGenerationContextStale(preDispatch, targetModel, initialDirectMode)) return;
      const outcome = await dispatch({ directMode: initialDirectMode, modelId: targetModel, params });
      if (!getState().directMode) {
        try {
          await onLoadQuota();
        } catch (quotaErr) {
          console.warn('Failed to refresh quota:', sanitizeGenerationErrorMessage(quotaErr?.message, 'quota refresh error'));
        }
      }
      if (isGenerationContextStale(getState(), targetModel, initialDirectMode)) return;
      if (!outcome || !outcome.succeeded) {
        const safeErr = sanitizeGenerationErrorMessage(outcome?.errorMessage, '生成失败');
        onRenderError(safeErr);
        onToast(safeErr, 'error');
        return;
      }
      onRenderResult(outcome.resultData, params);
      const state = getState();
      if (!state.directMode && state.user && state.isLegacyBackend !== false && state.currentModel === targetModel) {
        try {
          await onSaveWork(targetModel, params, outcome.resultData);
        } catch (err) {
          console.error('Failed to save work:', sanitizeGenerationErrorMessage(err?.message, 'save error'));
        }
      }
      onToast('生成成功！', 'success');
    });
  } catch (error) {
    if (error?.name === 'AbortError' || error?.code === 'ABORT_ERR') return;
    const state = getState();
    if (state?.cancellingStudio) return;
    const msg = sanitizeGenerationErrorMessage(error?.message, '生成失败');
    if (!state?.directMode && error?.quota) onRenderQuotaError(error);
    else onRenderError(msg);
    onToast(msg, 'error');
  } finally {
    onSetGenerating(false);
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { runWorkbenchGeneration, sanitizeGenerationErrorMessage };
}
