// Pure helpers & modal controller for Legacy My Works filtering, persistence payloads, and media normalization.

function filterWorksCollection(works, { type = '', query = '' } = {}) {
  const normalizedType = type || '';
  const normalizedQuery = (query || '').toLowerCase();
  return (Array.isArray(works) ? works : []).filter(work =>
    (!normalizedType || work.work_type === normalizedType) &&
    (!normalizedQuery || [work.title, work.prompt].some(value =>
      typeof value === 'string' && value.toLowerCase().includes(normalizedQuery)))
  );
}

function applyWorkFavorite(works, id, isFavorite) {
  if (!Array.isArray(works)) return false;
  const target = works.find(work => String(work.id) === String(id));
  if (!target) return false;
  target.is_favorite = Boolean(isFavorite);
  return true;
}

function removeWorkById(works, id) {
  if (!Array.isArray(works)) return [];
  return works.filter(work => String(work.id) !== String(id));
}

function buildSavedWorkPayload(modelId, params = {}, result = {}, resolveMediaUrl = () => null) {
  const workData = {
    work_type: modelId,
    prompt: params.prompt || params.text || '',
    params,
    metadata: result.extraInfo || result.metadata || {}
  };

  if (modelId === 'image') {
    workData.result_data = JSON.stringify(result.images);
  } else if (modelId === 'lyrics') {
    workData.result_data = result.lyrics;
    workData.metadata = { title: result.title, styleTags: result.styleTags };
  } else {
    const audio = result.audio || result.audioHex;
    const url = resolveMediaUrl(audio)
      || resolveMediaUrl(result.audioUrl)
      || resolveMediaUrl(result.extraInfo?.audio_url);
    if (url) workData.result_url = url;
    else workData.result_data = audio;
  }

  return workData;
}

function parseStoredWorkPayload(work) {
  if (!work || typeof work !== 'object') return { kind: 'unsupported' };
  if (work.work_type === 'image') {
    const images = work.result_data ? JSON.parse(work.result_data) : [work.result_url];
    return {
      kind: 'image',
      result: { images, metadata: work.metadata || {} },
      params: work.params || {}
    };
  }
  if (work.work_type === 'speech' || work.work_type === 'music') {
    return {
      kind: 'audio',
      modelType: work.work_type,
      result: {
        audio: work.result_data,
        audioUrl: work.result_url,
        extraInfo: work.metadata || {}
      },
      params: work.params || {}
    };
  }
  if (work.work_type === 'lyrics') {
    const meta = work.metadata || {};
    return {
      kind: 'lyrics',
      result: {
        title: meta.title || '',
        styleTags: meta.styleTags || '',
        lyrics: work.result_data || ''
      }
    };
  }
  return { kind: 'unsupported' };
}

function normalizeImageSources(result, params = {}, resolveMediaUrl = () => null) {
  const images = [];
  for (const value of Array.isArray(result?.images) ? result.images : []) {
    if (typeof value === 'string' && params.response_format === 'base64') {
      const mimeType = value.startsWith('iVBORw0KGgo') ? 'image/png'
        : value.startsWith('/9j/') ? 'image/jpeg' : '';
      if (mimeType && !/[^a-zA-Z0-9+/=]/.test(value)) {
        images.push(`data:${mimeType};base64,${value}`);
        continue;
      }
    }
    const url = resolveMediaUrl(value);
    if (url) images.push(url);
  }
  if (!images.length) throw new Error('响应中缺少有效图片数据');
  return images;
}

function resolveAudioPlayback(result = {}, params = {}, {
  localStudio = false,
  verifiedAudio = null,
  getMimeType,
  getMediaUrl = () => null,
  hexToBlob
} = {}) {
  if (localStudio && !verifiedAudio) throw new Error('本地音频未通过校验');
  const info = result.extraInfo || {};
  const rawAudio = result.audio || result.audioHex;
  const mimeType = verifiedAudio
    ? 'audio/wav'
    : getMimeType(info.audio_format || params.audio_format || params.format);
  const audioFormat = mimeType === 'audio/mpeg' ? 'mp3' : mimeType.slice('audio/'.length);
  const remoteUrl = !verifiedAudio && (
    getMediaUrl(rawAudio) || getMediaUrl(result.audioUrl) || getMediaUrl(info.audio_url)
  );
  const blob = remoteUrl ? null : (verifiedAudio || hexToBlob(rawAudio, mimeType));
  return {
    info,
    mimeType,
    audioFormat,
    remoteUrl: remoteUrl || null,
    blob,
    openAsRemoteLink: Boolean(remoteUrl && !localStudio)
  };
}

function validateLyricsPayload(result) {
  if (typeof result?.lyrics !== 'string' || !result.lyrics.trim()) {
    throw new Error('响应中缺少有效歌词数据');
  }
  return result;
}

class WorksGalleryController {
  constructor({
    getDoc,
    getWorksModal,
    getUser,
    isDirectMode,
    isLegacyMode = () => !isDirectMode(),
    getBackendApi,
    templates,
    sanitizeHtml,
    confirmDelete,
    onSwitchModel,
    onRenderStoredWork,
    onToast
  }) {
    this.getDoc = getDoc;
    this.getWorksModal = getWorksModal;
    this.getUser = getUser;
    this.isDirectMode = isDirectMode;
    this.isLegacyMode = isLegacyMode;
    this.getBackendApi = getBackendApi;
    this.templates = templates;
    this.sanitizeHtml = sanitizeHtml;
    this.confirmDelete = confirmDelete;
    this.onSwitchModel = onSwitchModel;
    this.onRenderStoredWork = onRenderStoredWork;
    this.onToast = onToast;
    this.allWorks = [];
    this.filterType = '';
    this.searchQuery = '';
    this.loadSeq = 0;
    this.viewSeq = 0;
    this.sessionSeq = 0;
    this.listSession = null;
  }

  resetFilters() {
    this.filterType = '';
    this.searchQuery = '';
  }

  close() {
    this.loadSeq++;
    this.viewSeq++;
    this.getWorksModal()?.classList.remove('open');
  }

  resetSession() {
    this.sessionSeq++;
    this.close();
    this.resetFilters();
    this.allWorks = [];
    this.listSession = null;
    this.getDoc().getElementById('works-content')?.replaceChildren();
  }

  _captureSession() {
    const user = this.getUser();
    return user && this.isLegacyMode() ? { user, seq: this.sessionSeq } : null;
  }

  _isCurrent(session) {
    return Boolean(session && this.isLegacyMode() &&
      this.getUser() === session.user && this.sessionSeq === session.seq);
  }

  async show() {
    if (!this.getUser() || (!this.isDirectMode() && !this.isLegacyMode())) return;
    const session = this._captureSession();
    const modal = this.getWorksModal();
    const doc = this.getDoc();
    const seq = ++this.loadSeq;
    this.viewSeq++;
    modal?.classList.add('open');
    const worksContent = doc.getElementById('works-content');
    if (this.isDirectMode()) {
      worksContent.innerHTML = '<div class="works-empty"><span class="works-empty-icon">📁</span><p>直接模式下作品管理功能不可用</p><p style="color:var(--text-muted);font-size:13px;margin-top:8px;">登录账号后可保存并管理历史作品</p></div>';
      return;
    }
    this.listSession = null;
    worksContent.innerHTML = '<div class="loading-spinner"></div><p>加载中...</p>';
    try {
      const result = await this.getBackendApi().getWorks({ limit: 50 });
      if (seq !== this.loadSeq || !this._isCurrent(session)) return;
      this.allWorks = result.data.works;
      this.listSession = session;
      this.renderList();
    } catch (error) {
      if (seq !== this.loadSeq || !this._isCurrent(session)) return;
      worksContent.innerHTML = `<div class="error-message">${this.sanitizeHtml(error.message)}</div>`;
    }
  }

  renderList() {
    if (!this._isCurrent(this.listSession)) return;
    const doc = this.getDoc();
    if (!doc.getElementById('works-list')) {
      doc.getElementById('works-content').innerHTML = this.templates.worksList([]);
      doc.getElementById('works-type-filter')?.addEventListener('change', e => this.filter(e.target.value));
      doc.getElementById('works-search')?.addEventListener('input', e => this.search(e.target.value));
    }
    doc.getElementById('works-type-filter').value = this.filterType;
    doc.getElementById('works-search').value = this.searchQuery;
    doc.getElementById('works-list').innerHTML = this.templates.worksItems(
      filterWorksCollection(this.allWorks, { type: this.filterType, query: this.searchQuery })
    );
  }

  filter(type) {
    if (!this._isCurrent(this.listSession)) return;
    this.filterType = type || '';
    this.renderList();
  }

  search(query) {
    if (!this._isCurrent(this.listSession)) return;
    this.searchQuery = query || '';
    this.renderList();
  }

  async viewWork(id) {
    const session = this._captureSession();
    if (!session) return;
    const seq = ++this.viewSeq;
    const current = () => seq === this.viewSeq && this._isCurrent(session);
    let work;
    try {
      work = (await this.getBackendApi().getWork(id)).data;
    } catch (error) {
      if (current()) this.onToast?.(error.message, 'error');
      return;
    }
    if (!current()) return;
    this.close();
    try {
      if (!this.onSwitchModel(work.work_type)) return;
      if (work.result_url || work.result_data) this.onRenderStoredWork(work);
    } catch (error) {
      this.onToast?.(error.message, 'error');
    }
  }

  async toggleFavorite(id, isFavorite) {
    const session = this._captureSession();
    if (!session) return;
    try {
      await this.getBackendApi().updateWork(id, { is_favorite: isFavorite });
      if (!this._isCurrent(session)) return;
      if (applyWorkFavorite(this.allWorks, id, isFavorite)) this.renderList();
      this.onToast?.(isFavorite ? '已收藏' : '已取消收藏', 'success');
    } catch (error) {
      if (this._isCurrent(session)) this.onToast?.(error.message, 'error');
    }
  }

  async deleteWork(id) {
    const session = this._captureSession();
    if (!session) return;
    if (!this.confirmDelete('确定要删除这个作品吗？') || !this._isCurrent(session)) return;
    try {
      await this.getBackendApi().deleteWork(id);
      if (!this._isCurrent(session)) return;
      this.onToast?.('作品已删除', 'success');
      this.allWorks = removeWorkById(this.allWorks, id);
      this.renderList();
    } catch (error) {
      if (this._isCurrent(session)) this.onToast?.(error.message, 'error');
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    filterWorksCollection,
    applyWorkFavorite,
    removeWorkById,
    buildSavedWorkPayload,
    parseStoredWorkPayload,
    normalizeImageSources,
    resolveAudioPlayback,
    validateLyricsPayload,
    WorksGalleryController
  };
}
