// Multimodal result preview controller, Blob URL lifecycle registry, and Lightbox manager.

const _GALLERY_HELPERS = typeof normalizeImageSources === 'function'
  ? { parseStoredWorkPayload, normalizeImageSources, resolveAudioPlayback, validateLyricsPayload }
  : require('./works-gallery.js');

class BlobUrlRegistry {
  constructor({ createUrl = blob => URL.createObjectURL(blob), revokeUrl = url => URL.revokeObjectURL(url) } = {}) {
    this._createUrl = createUrl;
    this._revokeUrl = revokeUrl;
    this.urls = [];
  }

  create(blob) {
    const url = this._createUrl(blob);
    this.urls.push(url);
    return url;
  }

  revokeAll() {
    for (const url of this.urls) {
      this._revokeUrl(url);
    }
    this.urls = [];
  }
}

class ResultViewer {
  constructor({
    resultEmpty,
    resultContent,
    quotaDisplay,
    lightbox,
    lightboxImage,
    templates,
    mediaApi,
    blobRegistry = new BlobUrlRegistry(),
    onSendLyricsToMusic,
    onCopyLyrics
  }) {
    this.resultEmpty = resultEmpty;
    this.resultContent = resultContent;
    this.quotaDisplay = quotaDisplay;
    this.lightbox = lightbox;
    this.lightboxImage = lightboxImage;
    this.templates = templates;
    this.mediaApi = mediaApi;
    this.blobs = blobRegistry;
    this.onSendLyricsToMusic = onSendLyricsToMusic;
    this.onCopyLyrics = onCopyLyrics;
    this.lastLyricsResult = null;
  }

  _showContentArea() {
    if (this.resultEmpty) this.resultEmpty.style.display = 'none';
    if (this.resultContent) this.resultContent.style.display = 'block';
  }

  _renderHtml(element, html) {
    if (!element) return;
    if (this.templates?.setContainerHtml) {
      this.templates.setContainerHtml(element, html);
    } else {
      element.innerHTML = html;
    }
  }

  showEmpty() {
    this.revokeBlobUrls();
    if (this.resultEmpty) this.resultEmpty.style.display = 'flex';
    if (this.resultContent) {
      this.resultContent.style.display = 'none';
      this._renderHtml(this.resultContent, '');
    }
  }

  revokeBlobUrls() {
    this.blobs.revokeAll();
  }

  createBlobUrl(blob) {
    return this.blobs.create(blob);
  }

  renderQuota(quota) {
    if (!quota || !this.quotaDisplay) return;
    this._renderHtml(this.quotaDisplay, this.templates.quotaDisplay(quota));
  }

  clearQuota() {
    if (this.quotaDisplay) this.quotaDisplay.innerHTML = '';
  }

  renderError(message) {
    this.revokeBlobUrls();
    this._showContentArea();
    this._renderHtml(this.resultContent, this.templates.errorResult(message));
  }

  renderQuotaError(error) {
    this.revokeBlobUrls();
    this._showContentArea();
    this._renderHtml(this.resultContent, this.templates.quotaErrorResult(error));
  }

  renderResult(modelType, result, params = {}, { localStudio = false, verifiedAudio = null } = {}) {
    this._showContentArea();
    this.revokeBlobUrls();
    const doc = this.resultContent.ownerDocument;

    switch (modelType) {
      case 'image':
        this.renderImageResult(result, params);
        break;
      case 'speech':
      case 'music':
        this.renderAudioResult(result, params, modelType, { localStudio, verifiedAudio });
        break;
      case 'lyrics':
        this.renderLyricsResult(result);
        break;
      case 'chat': {
        const text = doc.createElement('pre');
        text.textContent = result?.content ?? '';
        this.resultContent.replaceChildren(text);
        break;
      }
      case 'video': {
        const url = this.mediaApi.getMediaUrl(result?.videoUrl);
        if (!url) throw new Error('响应中缺少有效视频数据');
        const video = doc.createElement('video');
        video.controls = true;
        video.src = url;
        video.style.maxWidth = '100%';
        const link = doc.createElement('a');
        link.href = url;
        link.download = 'minimax-studio-preview.mp4';
        link.textContent = '下载视频';
        this.resultContent.replaceChildren(video, link);
        break;
      }
    }
  }

  renderImageResult(result, params = {}) {
    const images = _GALLERY_HELPERS.normalizeImageSources(
      result,
      params,
      value => this.mediaApi.getMediaUrl(value)
    );
    this._showContentArea();
    this._renderHtml(this.resultContent, this.templates.imageResult(images, result.metadata));

    this.resultContent.querySelectorAll('[data-lightbox-index]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.lightboxIndex, 10);
        if (images[idx]) this.openLightbox(images[idx]);
      });
    });
  }

  renderAudioResult(result, params = {}, modelType = 'speech', { localStudio = false, verifiedAudio = null } = {}) {
    const resolved = _GALLERY_HELPERS.resolveAudioPlayback(result, params, {
      localStudio,
      verifiedAudio,
      getMimeType: format => this.mediaApi.getMimeType(format),
      getMediaUrl: value => this.mediaApi.getMediaUrl(value),
      hexToBlob: (hex, mime) => this.mediaApi.hexToBlob(hex, mime)
    });
    const audioSrc = resolved.remoteUrl || this.createBlobUrl(resolved.blob);
    this._showContentArea();
    this._renderHtml(this.resultContent, this.templates.audioResult(
      resolved.audioFormat,
      modelType,
      resolved.info,
      resolved.openAsRemoteLink
    ));
    this.resultContent.querySelector('.audio-download').href = audioSrc;
    const player = this.resultContent.querySelector('.audio-player');
    const playbackStatus = this.resultContent.querySelector('.audio-playback-status');
    player.addEventListener('error', () => {
      if (player.isConnected) playbackStatus.textContent = '浏览器无法播放这段音频';
    }, { once: true });
    player.src = audioSrc;
  }

  renderLyricsResult(result) {
    _GALLERY_HELPERS.validateLyricsPayload(result);
    this._showContentArea();
    this._renderHtml(this.resultContent, this.templates.lyricsResult(result));
    this.lastLyricsResult = result;

    const sendBtn = this.resultContent.querySelector('#send-lyrics-to-music-btn');
    if (sendBtn) sendBtn.addEventListener('click', () => this.onSendLyricsToMusic?.(result));
    const copyBtn = this.resultContent.querySelector('#copy-lyrics-btn');
    if (copyBtn) copyBtn.addEventListener('click', () => this.onCopyLyrics?.());
  }

  renderStoredWork(work, { localStudio = false } = {}) {
    this.revokeBlobUrls();
    this._showContentArea();

    try {
      const parsed = _GALLERY_HELPERS.parseStoredWorkPayload(work);
      if (parsed.kind === 'image') {
        this.renderImageResult(parsed.result, parsed.params);
      } else if (parsed.kind === 'audio') {
        this.renderAudioResult(parsed.result, parsed.params, parsed.modelType, { localStudio });
      } else if (parsed.kind === 'lyrics') {
        this.renderLyricsResult(parsed.result);
      }
    } catch {
      this.renderError('加载作品数据失败');
    }
  }

  openLightbox(src) {
    if (!this.lightbox || !this.lightboxImage || typeof src !== 'string') return;
    const trimmed = src.trim();
    if (/^(?:javascript|vbscript):/i.test(trimmed) || /^data:text\/html/i.test(trimmed)) return;
    const safeSrc = /^data:image\/(?:png|jpe?g);base64,[A-Za-z0-9+/=]+$/i.test(src) || src.startsWith('blob:')
      ? src
      : this.mediaApi.getMediaUrl(src);
    if (!safeSrc) return;
    this.lightboxImage.src = safeSrc;
    this.lightbox.classList.add('open');
  }

  closeLightbox() {
    if (!this.lightbox || !this.lightboxImage) return;
    this.lightbox.classList.remove('open');
    this.lightboxImage.src = '';
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    BlobUrlRegistry,
    ResultViewer
  };
}
