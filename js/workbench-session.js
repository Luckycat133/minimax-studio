// Pure session, credential, status, and generation-dispatch helpers across
// Controlled Fixture Mode, Legacy Backend Mode, and Explicit Direct Mode.

const _WORKBENCH_MODES = typeof WORKBENCH_MODE !== 'undefined'
  ? WORKBENCH_MODE
  : (typeof require === 'function' ? require('./workbench-mode.js').WORKBENCH_MODE : {});

function isDirectWorkbenchMode(mode) {
  return mode === _WORKBENCH_MODES.DIRECT_EXPERIMENT;
}

function isBackendWorkbenchReady(mode) {
  return mode === _WORKBENCH_MODES.CONTROLLED_FIXTURE ||
    mode === _WORKBENCH_MODES.LEGACY_BACKEND;
}

function getWorkbenchConnectionStatus({ directMode, user }) {
  if (directMode) {
    return {
      dotClass: 'status-dot',
      text: user ? '直连 · 本页已配置密钥' : '直连 · 未配置密钥'
    };
  }
  return {
    dotClass: user ? 'status-dot connected' : 'status-dot disconnected',
    text: user ? '后台模式 · 已登录' : '后台模式 · 未登录'
  };
}

function getAuthModalCopy(authMode) {
  if (authMode === 'register') {
    return {
      title: '注册',
      usernameDisplay: 'block',
      submitText: '注册',
      switchText: '已有账号？',
      switchAction: '登录',
      successToast: '注册成功'
    };
  }
  return {
    title: '登录',
    usernameDisplay: 'none',
    submitText: '登录',
    switchText: '还没有账号？',
    switchAction: '注册',
    successToast: '登录成功'
  };
}

function validateAuthCredentials({ authMode = 'login', email = '', password = '', username = '' } = {}) {
  const normalizedEmail = typeof email === 'string' ? email.trim() : '';
  const normalizedUsername = typeof username === 'string' ? username.trim() : '';

  if (!normalizedEmail || !password) {
    return { valid: false, error: '请填写邮箱和密码' };
  }

  if (authMode !== 'login') {
    if (!normalizedUsername || normalizedUsername.length < 3) {
      return { valid: false, error: '用户名至少3个字符' };
    }
    if (password.length < 8) {
      return { valid: false, error: '密码至少8位，需包含大小写字母、数字和特殊字符' };
    }
  }

  return {
    valid: true,
    email: normalizedEmail,
    password,
    username: normalizedUsername
  };
}

function applyDirectApiKey(rawKey, apiClient) {
  const key = typeof rawKey === 'string' ? rawKey.trim() : '';
  if (!key) return { ok: false, error: '请输入 API Key' };
  try {
    apiClient.setApiKey(key);
    return { ok: true, user: { username: '直连模式' } };
  } catch {
    return { ok: false, error: '当前页面无法配置 API Key' };
  }
}

function clearDirectApiKey(apiClient) {
  try {
    apiClient.setApiKey('');
    return { ok: true, user: null };
  } catch {
    return { ok: false, error: '当前浏览器无法清除 API Key' };
  }
}

function computeStudioActionVisibility(localStudio, isGenerating = false) {
  const recoverable = Boolean(localStudio?.remembered());
  return {
    recoverable,
    cancelHidden: !recoverable,
    resumeHidden: !(recoverable || Boolean(localStudio?.last)) || Boolean(isGenerating),
    generateDisabled: Boolean(isGenerating) || recoverable
  };
}

function clearExpiredStudioHandle(localStudio, error) {
  if (!localStudio || error?.status !== 404) return;
  if (localStudio.remembered()) localStudio.remember(null);
  else localStudio.rememberResult(null);
}

async function dispatchModelGeneration({
  directMode = false,
  modelId,
  params,
  directApi,
  legacyBackendApi
}) {
  let result;
  if (directMode) {
    switch (modelId) {
      case 'image':
        result = await directApi.generateImage(params);
        break;
      case 'speech':
        result = await directApi.synthesizeSpeech(params);
        break;
      case 'music':
        result = await directApi.generateMusic(params);
        break;
      case 'lyrics':
        result = await directApi.generateLyrics(params);
        break;
      default:
        throw new Error('不支持的直连生成模型');
    }
  } else {
    switch (modelId) {
      case 'image':
        result = await legacyBackendApi.generateImage(params);
        break;
      case 'speech':
        result = await legacyBackendApi.generateSpeech(params);
        break;
      case 'music':
        result = await legacyBackendApi.generateMusic(params);
        break;
      case 'lyrics':
        result = await legacyBackendApi.generateLyrics(params);
        break;
      default:
        throw new Error('不支持的后台生成模型');
    }
  }

  const succeeded = directMode ? result?.success !== false : Boolean(result?.success);
  return {
    succeeded,
    resultData: directMode ? result : result?.data,
    errorMessage: result?.error || '生成失败'
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    isDirectWorkbenchMode,
    isBackendWorkbenchReady,
    getWorkbenchConnectionStatus,
    getAuthModalCopy,
    validateAuthCredentials,
    applyDirectApiKey,
    clearDirectApiKey,
    computeStudioActionVisibility,
    clearExpiredStudioHandle,
    dispatchModelGeneration
  };
}
