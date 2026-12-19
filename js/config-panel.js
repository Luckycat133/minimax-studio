// Dynamic multimodal parameter panel controller, conditional field binder, and race-safe upload handler.

const _CONFIG_ADAPTERS = typeof coerceParamInputValue === 'function'
  ? { ADVANCED_PARAM_KEYS, isParamConditionMet, coerceParamInputValue, getResetParamValue }
  : require('./model-adapters.js');

function formatCharCountState(length, maxLength) {
  const max = Number(maxLength) || 0;
  const severity = max > 0 && length > max * 0.9
    ? ' error'
    : max > 0 && length > max * 0.7
      ? ' warning'
      : '';
  return {
    text: `${length} / ${max}`,
    className: `char-count${severity}`
  };
}

function isAcceptedFileType(fileType, acceptSpec = '*') {
  if (!acceptSpec || acceptSpec === '*') return true;
  const normalized = typeof fileType === 'string' ? fileType.trim().toLowerCase() : '';
  if (!normalized) return false;
  const allowed = acceptSpec.split(',').map(token => token.trim().toLowerCase()).filter(Boolean);
  return allowed.some(rule => {
    if (rule.endsWith('/*')) return normalized.startsWith(rule.slice(0, -1));
    if (rule === 'image/jpg') return normalized === 'image/jpg' || normalized === 'image/jpeg';
    return normalized === rule;
  });
}

function readPanelValues(container, uploadedImageData = null) {
  const params = {};
  if (!container) return params;
  container.querySelectorAll('[data-key]').forEach(el => {
    if (el.type === 'file') return;
    const coerced = _CONFIG_ADAPTERS.coerceParamInputValue(el.type, el.value, el.checked);
    if (coerced !== undefined) {
      params[el.dataset.key] = coerced;
    }
  });
  if (uploadedImageData) {
    params.subject_reference_image = uploadedImageData;
  }
  return params;
}

function forEachCondition(container, values, visit) {
  container?.querySelectorAll('.param-group[data-condition-field]').forEach(group => {
    const condition = { field: group.dataset.conditionField, value: group.dataset.conditionValue };
    visit(group, _CONFIG_ADAPTERS.isParamConditionMet(condition, values));
  });
}

function collectConfigParams(container, uploadedImageData = null) {
  const values = readPanelValues(container, uploadedImageData);
  const params = { ...values };
  // Preserve hidden drafts in the editor, but do not submit them to any backend.
  forEachCondition(container, values, (group, active) => {
    if (!active) delete params[group.dataset.param];
  });
  return params;
}

function syncConditionalFields(container) {
  forEachCondition(container, readPanelValues(container), (group, active) => {
    group.classList.toggle('hidden', !active);
  });
}

function renderEmptyUploadArea(area) {
  if (!area) return;
  area.classList.remove('has-file');
  const doc = area.ownerDocument;
  const icon = doc.createElement('span');
  icon.className = 'file-upload-icon';
  icon.textContent = '📁';
  const text = doc.createElement('span');
  text.className = 'file-upload-text';
  text.textContent = '点击或拖拽上传图片';
  area.replaceChildren(icon, text);
}

function resetConfigPanelInputs(container, modelConfig) {
  if (!container || !modelConfig) return;
  container.querySelectorAll('[data-key]').forEach(el => {
    const key = el.dataset.key;
    const resetVal = _CONFIG_ADAPTERS.getResetParamValue(el.type, modelConfig.params[key]);
    if (el.type === 'checkbox') {
      el.checked = resetVal;
    } else if (el.type === 'range') {
      el.value = resetVal;
      const display = container.querySelector(`[data-range-display="${key}"]`);
      if (display) display.textContent = el.value;
    } else if (el.type === 'file') {
      el.value = '';
      renderEmptyUploadArea(el.nextElementSibling);
    } else {
      el.value = resetVal;
    }
  });
  container.querySelectorAll('.char-count').forEach(counter => {
    const max = counter.textContent.split('/')[1]?.trim();
    if (max) {
      counter.textContent = `0 / ${max}`;
      counter.className = 'char-count';
    }
  });
  syncConditionalFields(container);
}

function populateMusicLyricsFields(container, lyricsResult) {
  if (!container || !lyricsResult) return false;
  const doc = container.ownerDocument;
  const ViewEvent = doc.defaultView?.Event || Event;
  const lyricsTextarea = container.querySelector('[data-key="lyrics"]');
  const promptInput = container.querySelector('[data-key="prompt"]');
  if (lyricsTextarea) {
    lyricsTextarea.value = lyricsResult.lyrics || '';
    lyricsTextarea.dispatchEvent(new ViewEvent('input', { bubbles: true }));
  }
  if (promptInput && lyricsResult.styleTags) {
    promptInput.value = lyricsResult.styleTags;
    promptInput.dispatchEvent(new ViewEvent('input', { bubbles: true }));
  }
  return true;
}

class ConfigPanelController {
  constructor({ container, templates, onToast }) {
    this.container = container;
    this.templates = templates;
    this.onToast = onToast;
    this.uploadedImageData = null;
    this._uploadSeq = 0;
  }

  invalidateUploads() {
    this._uploadSeq += 1;
    this.uploadedImageData = null;
  }

  render(modelConfig) {
    this.invalidateUploads();
    this.container.innerHTML = this.templates.configPanel(
      modelConfig.params,
      _CONFIG_ADAPTERS.ADVANCED_PARAM_KEYS
    );
    this._bindEvents(modelConfig);
  }

  _bindEvents(modelConfig) {
    this.container.querySelectorAll('.param-range').forEach(range => {
      range.addEventListener('input', () => {
        const display = this.container.querySelector(`[data-range-display="${range.dataset.key}"]`);
        if (display) display.textContent = range.value;
      });
    });

    this.container.querySelectorAll('.param-textarea').forEach(textarea => {
      textarea.addEventListener('input', () => {
        const counter = this.container.querySelector(`[data-count-for="${textarea.dataset.key}"]`);
        if (counter) {
          const state = formatCharCountState(textarea.value.length, textarea.getAttribute('maxlength'));
          counter.textContent = state.text;
          counter.className = state.className;
        }
      });
    });

    this.container.querySelectorAll('.param-select, .param-checkbox input').forEach(el => {
      el.addEventListener('change', () => syncConditionalFields(this.container));
    });

    this.container.querySelectorAll('.file-upload-area').forEach(area => {
      const input = area.previousElementSibling;
      area.addEventListener('click', () => input.click());
      area.addEventListener('dragover', (e) => {
        e.preventDefault();
        area.style.borderColor = 'var(--accent-primary)';
      });
      area.addEventListener('dragleave', () => {
        area.style.borderColor = '';
      });
      area.addEventListener('drop', (e) => {
        e.preventDefault();
        area.style.borderColor = '';
        if (e.dataTransfer?.files?.length) {
          input.files = e.dataTransfer.files;
          this.handleFileInput(input, modelConfig);
        }
      });
      input.addEventListener('change', () => this.handleFileInput(input, modelConfig));
    });

    syncConditionalFields(this.container);
  }

  handleFileInput(input, modelConfig) {
    const key = input.dataset.key;
    const area = input.nextElementSibling;
    const file = input.files?.[0];
    if (!file) return;

    const paramConfig = modelConfig?.params?.[key] || {};
    if (!isAcceptedFileType(file.type, paramConfig.accept)) {
      input.value = '';
      this.invalidateUploads();
      renderEmptyUploadArea(area);
      this.onToast?.('不支持的文件格式，请上传 JPG 或 PNG 图片', 'error');
      return;
    }
    if (paramConfig.maxSize && file.size > paramConfig.maxSize) {
      input.value = '';
      this.invalidateUploads();
      renderEmptyUploadArea(area);
      this.onToast?.('文件大小超过限制', 'error');
      return;
    }

    const seq = ++this._uploadSeq;
    this.uploadedImageData = null;
    const doc = area.ownerDocument;
    area.classList.add('has-file');
    area.replaceChildren();

    const makeLabel = () => {
      const nameEl = doc.createElement('span');
      nameEl.className = 'file-upload-name';
      nameEl.textContent = file.name;
      return nameEl;
    };

    if (file.type?.startsWith('image/')) {
      const reader = new FileReader();
      reader.onload = (e) => {
        if (seq !== this._uploadSeq || !area.isConnected) return;
        const dataUrl = typeof e.target?.result === 'string' ? e.target.result : '';
        if (!/^data:image\/(?:png|jpe?g);base64,/i.test(dataUrl)) {
          this.invalidateUploads();
          renderEmptyUploadArea(area);
          this.onToast?.('不支持的文件格式，请上传 JPG 或 PNG 图片', 'error');
          return;
        }
        this.uploadedImageData = dataUrl;
        const img = doc.createElement('img');
        img.src = dataUrl;
        img.className = 'file-upload-preview';
        img.alt = 'preview';
        area.replaceChildren(img, makeLabel());
      };
      reader.onerror = () => {
        if (seq !== this._uploadSeq) return;
        this.invalidateUploads();
        renderEmptyUploadArea(area);
        this.onToast?.('读取参考图片失败', 'error');
      };
      reader.readAsDataURL(file);
    } else {
      area.replaceChildren(makeLabel());
    }
  }

  getParams(overrideUploadedImage) {
    const image = overrideUploadedImage !== undefined ? overrideUploadedImage : this.uploadedImageData;
    return collectConfigParams(this.container, image);
  }

  reset(modelConfig) {
    this.invalidateUploads();
    resetConfigPanelInputs(this.container, modelConfig);
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    formatCharCountState,
    isAcceptedFileType,
    collectConfigParams,
    syncConditionalFields,
    renderEmptyUploadArea,
    resetConfigPanelInputs,
    populateMusicLyricsFields,
    ConfigPanelController
  };
}
