// Session, credential, status, and generation-dispatch helpers + controller across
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

function clearExpiredStudioHandle(localStudio, error, id) {
  if (!localStudio || !id || error?.status !== 404) return;
  if (localStudio.remembered() === id) localStudio.remember(null);
  if (localStudio.last === id) localStudio.rememberResult(null);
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

class WorkbenchSessionController {
  constructor({
    doc,
    getMode,
    getUser,
    setUser,
    setQuota,
    isGenerating,
    getDirectApi,
    getBackendApi,
    getAuthModal,
    getApiKeyModal,
    getApiKeyInput,
    getApiKeyError,
    getApiStatus,
    getGenerateBtn,
    onRenderQuota,
    onClearQuota,
    onResetWorksFilters,
    onToast
  }) {
    this.doc = doc;
    this.getMode = getMode;
    this.getUser = getUser;
    this.setUser = setUser;
    this.setQuota = setQuota;
    this.isGenerating = isGenerating;
    this.getDirectApi = getDirectApi;
    this.getBackendApi = getBackendApi;
    this.getAuthModal = getAuthModal;
    this.getApiKeyModal = getApiKeyModal;
    this.getApiKeyInput = getApiKeyInput;
    this.getApiKeyError = getApiKeyError;
    this.getApiStatus = getApiStatus;
    this.getGenerateBtn = getGenerateBtn;
    this.onRenderQuota = onRenderQuota;
    this.onClearQuota = onClearQuota;
    this.onResetWorksFilters = onResetWorksFilters;
    this.onToast = onToast;
    this.authMode = 'login';
    this.submitting = false;
    this.loggingOut = false;
    this.quotaRequest = 0;
  }

  get directMode() {
    return isDirectWorkbenchMode(this.getMode());
  }

  get legacyMode() {
    return this.getMode() === _WORKBENCH_MODES.LEGACY_BACKEND;
  }

  showApiKeyModal() {
    if (!this.directMode) return;
    const modal = this.getApiKeyModal();
    const input = this.getApiKeyInput();
    const error = this.getApiKeyError();
    if (error) error.textContent = '';
    modal?.classList.add('open');
    input?.focus();
  }

  closeApiKeyModal() {
    const modal = this.getApiKeyModal();
    if (!modal?.classList.contains('open')) return;
    const input = this.getApiKeyInput();
    if (input) input.value = '';
    modal.classList.remove('open');
    this.getGenerateBtn()?.focus();
  }

  submitDirectApiKey() {
    if (!this.directMode) return;
    const input = this.getApiKeyInput();
    const error = this.getApiKeyError();
    const outcome = applyDirectApiKey(input?.value, this.getDirectApi());
    if (!outcome.ok) {
      if (error) error.textContent = outcome.error;
      return;
    }
    this.updateDirectKeyUI();
    this.closeApiKeyModal();
    this.onToast?.('API Key 仅在本页有效', 'success');
  }

  updateDirectKeyUI() {
    const hasKey = Boolean(this.getDirectApi()?.getApiKey());
    this.setUser(hasKey ? { username: '直连模式' } : null);
    const myWorksBtn = this.doc.getElementById('my-works-btn');
    const logoutBtn = this.doc.getElementById('logout-btn');
    if (myWorksBtn) myWorksBtn.hidden = true;
    if (logoutBtn) logoutBtn.textContent = '清除 API Key';
    this.updateAuthUI(hasKey);
  }

  async checkAuth() {
    if (!this.legacyMode) return;
    const backend = this.getBackendApi();
    if (backend?.isAuthenticated()) {
      try {
        const result = await backend.getMe();
        this.setUser(result.data);
        this.updateAuthUI(true);
        return;
      } catch {
        backend.clearToken();
      }
    }
    this.setUser(null);
    this.updateAuthUI(false);
    this.showAuthModal();
  }

  showAuthModal() {
    const modal = this.getAuthModal();
    if (!modal || !this.legacyMode) return;
    this.authMode = 'login';
    this.onResetWorksFilters?.();
    this.updateAuthModalUI();
    modal.classList.add('open');
  }

  closeAuthModal() {
    const password = this.doc.getElementById('auth-password');
    if (password) password.value = '';
    this.getAuthModal()?.classList.remove('open');
  }

  toggleAuthMode() {
    this.authMode = this.authMode === 'login' ? 'register' : 'login';
    this.updateAuthModalUI();
  }

  updateAuthModalUI() {
    const copy = getAuthModalCopy(this.authMode);
    const errorEl = this.doc.getElementById('auth-error');
    if (errorEl) errorEl.textContent = '';
    for (const id of ['auth-email', 'auth-password', 'auth-username']) {
      const input = this.doc.getElementById(id);
      if (input) input.value = '';
    }
    const set = (id, text) => { const el = this.doc.getElementById(id); if (el) el.textContent = text; };
    set('auth-modal-title', copy.title);
    set('auth-submit-btn', copy.submitText);
    set('auth-switch-text', copy.switchText);
    set('auth-switch-link', copy.switchAction);
    const group = this.doc.getElementById('auth-username-group');
    if (group) group.style.display = copy.usernameDisplay;
  }

  async handleAuthSubmit() {
    if (this.submitting || this.loggingOut || !this.legacyMode) return;
    const errorEl = this.doc.getElementById('auth-error');
    const check = validateAuthCredentials({
      authMode: this.authMode,
      email: this.doc.getElementById('auth-email')?.value,
      password: this.doc.getElementById('auth-password')?.value,
      username: this.doc.getElementById('auth-username')?.value
    });
    if (!check.valid) {
      if (errorEl) errorEl.textContent = check.error;
      return;
    }

    this.submitting = true;
    try {
      const backend = this.getBackendApi();
      const result = this.authMode === 'login'
        ? await backend.login(check.email, check.password)
        : await backend.register(check.email, check.username, check.password);
      this.setUser(result.data.user);
      this.updateAuthUI(true);
      this.closeAuthModal();
      await this.loadQuota();
      this.onToast?.(getAuthModalCopy(this.authMode).successToast, 'success');
    } catch (error) {
      if (errorEl) errorEl.textContent = error.message || '操作失败';
    } finally {
      this.submitting = false;
    }
  }

  updateAuthUI(isAuthenticated) {
    const userMenu = this.doc.getElementById('user-menu');
    const userName = this.doc.getElementById('user-name');
    const user = this.getUser();
    if (userMenu) {
      userMenu.style.display = isAuthenticated ? 'flex' : 'none';
      if (userName) userName.textContent = isAuthenticated && user ? (user.username || '用户') : '';
    }
    this.updateApiStatus();
  }

  updateApiStatus() {
    if (!this.directMode && !this.legacyMode) return;
    const apiStatus = this.getApiStatus();
    const dot = apiStatus?.querySelector('.status-dot');
    const text = apiStatus?.querySelector('span:last-child');
    if (!dot || !text) return;
    const status = getWorkbenchConnectionStatus({ directMode: this.directMode, user: this.getUser() });
    dot.className = status.dotClass;
    text.textContent = status.text;
  }

  async loadQuota() {
    const user = this.getUser();
    if (!user || !this.legacyMode) return;
    const request = ++this.quotaRequest;
    const current = () => request === this.quotaRequest && this.getUser() === user && this.legacyMode;
    try {
      const result = await this.getBackendApi().getQuota();
      if (!current()) return;
      this.setQuota(result.data);
      this.onRenderQuota?.(result.data);
    } catch (error) {
      if (current()) console.error('Failed to load quota:', error.message);
    }
  }

  async handleLogout() {
    if (this.loggingOut) return;
    if (this.isGenerating()) {
      this.onToast?.('请等待当前生成结束', 'info');
      return;
    }
    if (this.directMode) {
      const cleared = clearDirectApiKey(this.getDirectApi());
      if (!cleared.ok) { this.onToast?.(cleared.error, 'error'); return; }
      this.updateDirectKeyUI();
      this.showApiKeyModal();
      this.onToast?.('API Key 已清除', 'info');
      return;
    }
    if (!this.legacyMode) return;
    // Network logout is not instantaneous. Lock before the first await so a
    // second logout or generation cannot start against a departing account.
    this.loggingOut = true;
    const generateBtn = this.getGenerateBtn?.();
    const wasDisabled = generateBtn?.disabled;
    if (generateBtn) generateBtn.disabled = true;
    try {
      await this.getBackendApi().logout();
      this.setUser(null);
      this.setQuota(null);
      this.updateAuthUI(false);
      this.onClearQuota?.();
      this.showAuthModal();
      this.onToast?.('已退出登录', 'info');
    } finally {
      this.loggingOut = false;
      if (generateBtn) generateBtn.disabled = wasDisabled;
    }
  }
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
    dispatchModelGeneration,
    WorkbenchSessionController
  };
}
