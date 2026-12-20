// Thin top-level workbench coordinator wiring mode detection, controllers, and DOM entrypoints.

class App {
  constructor() {
    this.currentModel = 'image';
    this.isGenerating = false;
    this.user = null;
    this.quota = null;
    this.mode = WORKBENCH_MODE.UNAVAILABLE;
    this.modeReady = false;
    this.localStudio = null;
    this.studioRunner = null;
    this.init();
  }

  get directMode() { return isDirectWorkbenchMode(this.mode); }
  get backendReady() { return isBackendWorkbenchReady(this.mode); }
  get _cancellingStudio() { return Boolean(this.studioRunner?.cancelling); }
  get uploadedImageData() { return this._ensureConfig().uploadedImageData; }
  set uploadedImageData(value) { this._ensureConfig().uploadedImageData = value; }
  get _allWorks() { return this._ensureGallery().allWorks; }
  set _allWorks(value) { this._ensureGallery().allWorks = value; }

  async init() {
    this.bindElements();
    this.bindEvents();
    this.renderConfigPanel();
    await this.detectMode();
    this.modeReady = true;
    if (this.studioRunner) this.updateStudioActions();
    else this.generateBtn.disabled = !this.backendReady && !this.directMode;
    if (this.user && this.mode === WORKBENCH_MODE.LEGACY_BACKEND) {
      await this.loadQuota();
    }
  }

  _ensureConfig() {
    if (!this._configController) {
      this._configController = new ConfigPanelController({
        container: this.configPanel,
        templates: Templates,
        onToast: (msg, type) => Utils.showToast(msg, type)
      });
    }
    return this._configController;
  }

  _ensureViewer() {
    if (!this._viewer) {
      this._viewer = new ResultViewer({
        resultEmpty: this.resultEmpty,
        resultContent: this.resultContent,
        quotaDisplay: this.quotaDisplay,
        lightbox: this.lightbox,
        lightboxImage: this.lightboxImage,
        templates: Templates,
        mediaApi: typeof api !== 'undefined' ? api : { getMediaUrl: () => null, getMimeType: () => 'audio/mpeg', hexToBlob: () => null },
        onSendLyricsToMusic: () => this.sendLyricsToMusic(),
        onCopyLyrics: () => this.copyLyrics()
      });
    }
    return this._viewer;
  }

  _ensureSession() {
    if (!this._sessionController) {
      this._sessionController = new WorkbenchSessionController({
        doc: document,
        getMode: () => this.mode,
        getUser: () => this.user,
        setUser: user => { this.user = user; },
        setQuota: quota => { this.quota = quota; },
        isGenerating: () => this.isGenerating,
        getDirectApi: () => (typeof api !== 'undefined' ? api : null),
        getBackendApi: () => (typeof backendApi !== 'undefined' ? backendApi : null),
        getAuthModal: () => this.authModal,
        getApiKeyModal: () => this.apiKeyModal,
        getApiKeyInput: () => this.apiKeyInput,
        getApiKeyError: () => this.apiKeyError,
        getApiStatus: () => this.apiStatus,
        getGenerateBtn: () => this.generateBtn,
        onRenderQuota: quota => this._ensureViewer().renderQuota(quota),
        onClearQuota: () => this._ensureViewer().clearQuota(),
        onResetWorksFilters: () => this._ensureGallery().resetFilters(),
        onToast: (msg, type) => Utils.showToast(msg, type)
      });
    }
    return this._sessionController;
  }

  _ensureGallery() {
    if (!this._galleryController) {
      this._galleryController = new WorksGalleryController({
        getDoc: () => this.worksModal?.ownerDocument || document,
        getWorksModal: () => this.worksModal,
        getUser: () => this.user,
        isDirectMode: () => this.directMode,
        isLegacyMode: () => this.mode === WORKBENCH_MODE.LEGACY_BACKEND,
        getBackendApi: () => backendApi,
        templates: Templates,
        sanitizeHtml: text => Utils.sanitizeHtml(text),
        confirmDelete: msg => confirm(msg),
        onSwitchModel: modelId => this.switchModel(modelId),
        onRenderStoredWork: work => this.renderStoredWork(work),
        onToast: (msg, type) => Utils.showToast(msg, type)
      });
    }
    return this._galleryController;
  }

  async detectMode() {
    this.mode = await resolveWorkbenchMode(location);
    switch (this.mode) {
      case WORKBENCH_MODE.DIRECT_EXPERIMENT:
        this._ensureSession().updateDirectKeyUI();
        this.showApiKeyModal();
        return;
      case WORKBENCH_MODE.CONTROLLED_FIXTURE:
        this.connectControlledFixture();
        return;
      case WORKBENCH_MODE.LEGACY_BACKEND:
        await this._ensureSession().checkAuth();
        return;
      default:
        this.apiStatus.textContent = '本地后台不可用 · 请用 npm run studio 启动';
    }
  }

  connectControlledFixture() {
    let storage;
    try { storage = window.sessionStorage; } catch {}
    this.localStudio = new StudioOperationAPI({ storage });
    const verifiedOwners = new WeakMap();
    this.studioRunner = new StudioOperationRunner({
      localStudio: this.localStudio,
      cancelBtn: this.studioCancel,
      resumeBtn: this.studioResume,
      generateBtn: this.generateBtn,
      onSetGenerating: active => { this.isGenerating = active; },
      isGenerating: () => this.isGenerating,
      getCurrentModel: () => this.currentModel,
      onSwitchModel: modality => this.switchModel(modality),
      onRenderResult: (result, params, audio, id) => {
        this.renderResult(result, params, audio);
        const link = audio && this.resultContent.querySelector('.audio-download');
        if (link) verifiedOwners.set(link, id);
      },
      onShowEmpty: () => this.showEmpty(),
      onRenderError: message => {
        const refresh = this._refreshingStudioAudio;
        const link = refresh?.link;
        if (!link?.isConnected || verifiedOwners.get(link) !== refresh.id
            || link !== this.resultContent.querySelector('.audio-download')
            || !this._viewer.blobs.urls.includes(link.href)
            || this.localStudio.remembered()
            || (this.localStudio.last && this.localStudio.last !== refresh.id)) {
          return this.renderError(message);
        }
        // Keep the old, verified player. Never substitute bytes from a failed read.
        const notice = this.resultContent.querySelector('.studio-refresh-error') || document.createElement('p');
        notice.className = 'studio-refresh-error';
        notice.setAttribute('role', 'alert');
        notice.textContent = '恢复失败：' + message + '。本页上次已校验的音频仍可下载，请及时另存。';
        if (!notice.isConnected) this.resultContent.prepend(notice);
      },
      onToast: (msg, type) => Utils.showToast(msg, type)
    });
    this.apiStatus.textContent = '本地后台 · 演示数据（零额度）';
    this.navItems.forEach(item => { item.disabled = !isModelSupported(item.dataset.model, true); });
    this.updateStudioActions();
  }

  bindElements() {
    this.navItems = document.querySelectorAll('.nav-item');
    this.configPanel = document.getElementById('config-panel');
    this.generateBtn = document.getElementById('generate-btn');
    this.studioCancel = document.getElementById('studio-cancel');
    this.studioResume = document.getElementById('studio-resume');
    this.resetBtn = document.getElementById('reset-btn');
    this.resultEmpty = document.getElementById('result-empty');
    this.resultContent = document.getElementById('result-content');
    this.headerTitle = document.getElementById('header-title');
    this.headerDesc = document.getElementById('header-desc');
    this.emptyIcon = document.getElementById('empty-icon');
    this.apiStatus = document.getElementById('api-status');
    this.apiKeyModal = document.getElementById('apikey-modal');
    this.apiKeyInput = document.getElementById('apikey-input');
    this.apiKeyError = document.getElementById('apikey-error');
    this.lightbox = document.getElementById('image-lightbox');
    this.lightboxImage = document.getElementById('lightbox-image');
    this.lightboxClose = document.getElementById('lightbox-close');
    this.mobileMenuBtn = document.getElementById('mobile-menu-btn');
    this.sidebar = document.querySelector('.sidebar');
    this.authModal = document.getElementById('auth-modal');
    this.quotaDisplay = document.getElementById('quota-display');
    this.worksModal = document.getElementById('works-modal');
    this.worksModalBackdrop = document.getElementById('works-modal-backdrop');
    this.worksModalClose = document.getElementById('works-modal-close');
  }

  bindEvents() {
    const overlay = document.getElementById('sidebar-overlay');
    this.navItems.forEach(item => item.addEventListener('click', () => {
      if (!this.switchModel(item.dataset.model)) return;
      this.sidebar.classList.remove('open');
      overlay?.classList.remove('active');
    }));

    this.generateBtn.addEventListener('click', () => this.handleGenerate());
    this.studioCancel.addEventListener('click', () => void this.cancelStudioOperation());
    this.studioResume.addEventListener('click', () => void this.resumeStudioOperation());
    this.resetBtn.addEventListener('click', () => this.resetParams());
    this.lightboxClose?.addEventListener('click', () => this.closeLightbox());
    this.lightbox?.addEventListener('click', e => { if (e.target === this.lightbox) this.closeLightbox(); });
    this.mobileMenuBtn?.addEventListener('click', () => {
      this.sidebar.classList.toggle('open');
      overlay?.classList.toggle('active');
    });
    overlay?.addEventListener('click', () => {
      this.sidebar.classList.remove('open');
      overlay.classList.remove('active');
    });

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        this.closeLightbox();
        this.closeApiKeyModal();
        this.closeAuthModal();
        this.closeWorksModal();
      }
    });

    document.getElementById('logout-btn')?.addEventListener('click', () => void this.handleLogout());
    document.getElementById('my-works-btn')?.addEventListener('click', () => void this.showWorksModal());
    this.worksModalBackdrop?.addEventListener('click', () => this.closeWorksModal());
    this.worksModalClose?.addEventListener('click', () => this.closeWorksModal());
    this.worksModal?.addEventListener('click', event => {
      const button = event.target.closest('[data-work-action]');
      const work = button?.closest('.work-item');
      if (!work) return;
      const id = decodeURIComponent(work.dataset.id);
      if (button.dataset.workAction === 'view') void this.viewWork(id);
      else if (button.dataset.workAction === 'delete') void this.deleteWork(id);
      else if (button.dataset.workAction === 'favorite') void this.toggleFavorite(id, button.dataset.favorite === 'true');
    });

    document.getElementById('theme-toggle-btn')?.addEventListener('click', () => this.toggleTheme());
    this._initTheme();

    const userMenuToggle = document.getElementById('user-menu-toggle');
    const userDropdown = document.getElementById('user-dropdown');
    if (userMenuToggle && userDropdown) {
      userMenuToggle.addEventListener('click', e => { e.stopPropagation(); userDropdown.classList.toggle('show'); });
      document.addEventListener('click', () => userDropdown.classList.remove('show'));
    }

    this.authModal?.querySelector('.modal-backdrop')?.addEventListener('click', () => this.closeAuthModal());
    document.getElementById('auth-modal-close')?.addEventListener('click', () => this.closeAuthModal());
    document.getElementById('auth-form')?.addEventListener('submit', e => { e.preventDefault(); void this.handleAuthSubmit(); });
    document.getElementById('auth-switch-link')?.addEventListener('click', e => { e.preventDefault(); this.toggleAuthMode(); });

    document.getElementById('apikey-modal-backdrop')?.addEventListener('click', () => this.closeApiKeyModal());
    document.getElementById('apikey-modal-close')?.addEventListener('click', () => this.closeApiKeyModal());
    document.getElementById('apikey-form')?.addEventListener('submit', event => {
      event.preventDefault();
      this._ensureSession().submitDirectApiKey();
    });
  }

  switchModel(modelId) {
    if (this.isGenerating || !isModelSupported(modelId, Boolean(this.localStudio))) return false;
    this.currentModel = modelId;
    this.revokeBlobUrls();
    const config = MODEL_CONFIGS[modelId];
    this.headerTitle.textContent = `${config.icon} ${config.name}`;
    this.headerDesc.textContent = config.description;
    this.emptyIcon.textContent = config.icon;
    this.renderConfigPanel();
    this.showEmpty();
    this.navItems.forEach(item => item.classList.toggle('active', item.dataset.model === modelId));
    return true;
  }

  async handleGenerate() {
    if (!this.modeReady || (!this.backendReady && !this.directMode) || this._cancellingStudio || this.isGenerating || !isModelSupported(this.currentModel, Boolean(this.localStudio))) return;
    if (!this.user && !this.localStudio) {
      if (this.directMode) this.showApiKeyModal();
      else this.showAuthModal();
      return;
    }

    const params = this.getParams();
    const validation = validateGenerationParams(this.currentModel, params, { uploadedImageData: this.uploadedImageData });
    if (!validation.valid) { Utils.showToast(validation.message, 'warning'); return; }

    if (this.studioRunner) {
      await this.studioRunner.start(this.currentModel, params);
      return;
    }

    this.isGenerating = true;
    try {
      await runWithLoadingOverlay({
        workspaceEl: document.querySelector('.workspace'),
        generateBtn: this.generateBtn,
        utils: Utils,
        progressText: Templates.generationProgress(this.currentModel)
      }, async () => {
        const outcome = await dispatchModelGeneration({
          directMode: this.directMode,
          modelId: this.currentModel,
          params,
          directApi: api,
          legacyBackendApi: backendApi
        });
        if (!this.directMode) await this.loadQuota();
        if (!outcome.succeeded) {
          this.renderError(outcome.errorMessage);
          Utils.showToast(outcome.errorMessage, 'error');
          return;
        }
        this.renderResult(outcome.resultData, params);
        if (!this.directMode && this.user && this.mode === WORKBENCH_MODE.LEGACY_BACKEND) {
          try {
            await backendApi.saveWork(buildSavedWorkPayload(this.currentModel, params, outcome.resultData, v => api.getMediaUrl(v)));
          } catch (err) { console.error('Failed to save work:', err.message); }
        }
        Utils.showToast('生成成功！', 'success');
      });
    } catch (error) {
      if (error?.name === 'AbortError' || error?.code === 'ABORT_ERR') return;
      const msg = error.message || '生成失败';
      if (!this.directMode && error.quota) this._ensureViewer().renderQuotaError(error);
      else this.renderError(msg);
      Utils.showToast(msg, 'error');
    } finally {
      this.isGenerating = false;
    }
  }

  // Delegated session, gallery, config, result, and studio entrypoints (retaining Issue #2 & test contracts)
  showApiKeyModal() { this._ensureSession().showApiKeyModal(); }
  closeApiKeyModal() { this._ensureSession().closeApiKeyModal(); }
  showAuthModal() { this._ensureSession().showAuthModal(); }
  closeAuthModal() { this._ensureSession().closeAuthModal(); }
  toggleAuthMode() { this._ensureSession().toggleAuthMode(); }
  handleAuthSubmit() { return this._ensureSession().handleAuthSubmit(); }
  updateAuthUI(signedIn) { this._ensureSession().updateAuthUI(signedIn); }
  updateApiStatus() { this._ensureSession().updateApiStatus(); }
  loadQuota() { return this._ensureSession().loadQuota(); }
  handleLogout() { return this._ensureSession().handleLogout(); }

  showWorksModal() { return this._ensureGallery().show(); }
  closeWorksModal() { this._ensureGallery().close(); }
  renderWorksList() { this._ensureGallery().renderList(); }
  filterWorks(type) { this._ensureGallery().filter(type); }
  searchWorks(query) { this._ensureGallery().search(query); }
  viewWork(id) { return this._ensureGallery().viewWork(id); }
  toggleFavorite(id, isFavorite) { return this._ensureGallery().toggleFavorite(id, isFavorite); }
  deleteWork(id) { return this._ensureGallery().deleteWork(id); }

  renderConfigPanel() { this._ensureConfig().render(MODEL_CONFIGS[this.currentModel]); }
  getParams() { return this._ensureConfig().getParams(); }
  resetParams() { this._ensureConfig().reset(MODEL_CONFIGS[this.currentModel]); Utils.showToast('参数已重置', 'info'); }
  showEmpty() { this._ensureViewer().showEmpty(); }
  revokeBlobUrls() { this._ensureViewer().revokeBlobUrls(); }
  renderStoredWork(work) { this._ensureViewer().renderStoredWork(work, { localStudio: Boolean(this.localStudio) }); }
  renderResult(result, params, verifiedAudio) {
    this._ensureViewer().renderResult(this.currentModel, result, params, { localStudio: Boolean(this.localStudio), verifiedAudio });
  }
  renderError(message) { this._ensureViewer().renderError(message); }
  openLightbox(src) { this._ensureViewer().openLightbox(src); }
  closeLightbox() { this._ensureViewer().closeLightbox(); }

  updateStudioActions() { this.studioRunner?.updateActions(); }
  async resumeStudioOperation() {
    if (!this.studioRunner || this.isGenerating || this._cancellingStudio) return;
    // Capture the exact displayed instance before a 404 expires its remote handle.
    const id = !this.localStudio.remembered() && this.localStudio.last;
    this._refreshingStudioAudio = id && { id, link: this.resultContent.querySelector('.audio-download') };
    try { await this.studioRunner.resume(); }
    finally { this._refreshingStudioAudio = null; }
  }
  cancelStudioOperation() { return this.studioRunner?.cancel(); }

  sendLyricsToMusic() {
    const lyricsResult = this._ensureViewer().lastLyricsResult;
    if (!lyricsResult || !this.switchModel('music')) return;
    populateMusicLyricsFields(this.configPanel, lyricsResult);
    Utils.showToast('歌词已填入音乐生成面板', 'success');
  }

  copyLyrics() {
    const lyricsEl = document.getElementById('lyrics-output');
    if (lyricsEl) Utils.copyToClipboard(lyricsEl.textContent);
  }

  _initTheme() {
    let savedTheme = 'dark';
    try { savedTheme = localStorage.getItem('theme') || 'dark'; } catch {}
    document.documentElement.setAttribute('data-theme', savedTheme);
    this._updateThemeUI(savedTheme);
  }

  toggleTheme() {
    const next = (document.documentElement.getAttribute('data-theme') || 'dark') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('theme', next); } catch {}
    this._updateThemeUI(next);
  }

  _updateThemeUI(theme) {
    const icon = document.querySelector('#theme-toggle-btn .theme-icon');
    const label = document.getElementById('theme-label');
    if (icon) icon.textContent = theme === 'dark' ? '🌙' : '☀️';
    if (label) label.textContent = theme === 'dark' ? '暗色模式' : '亮色模式';
  }
}

let app;
document.addEventListener('DOMContentLoaded', () => {
  app = new App();
});
