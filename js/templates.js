const WORK_TYPE_LABELS = { image: '图片', speech: '语音', music: '音乐', lyrics: '歌词', chat: '对话' };

const _TEMPLATE_UTILS = typeof Utils !== 'undefined'
  ? Utils
  : require('./utils.js');

class Templates {
  static _esc(value) {
    return _TEMPLATE_UTILS.sanitizeHtml(String(value ?? ''));
  }

  static setContainerHtml(element, html) {
    if (!element) return;
    element.innerHTML = html;
  }

  static directModeWorksMessage() {
    return '<div class="works-empty"><span class="works-empty-icon">📁</span><p>直接模式下作品管理功能不可用</p><p style="color:var(--text-muted);font-size:13px;margin-top:8px;">登录账号后可保存并管理历史作品</p></div>';
  }

  static loadingState(message = '加载中...') {
    return `<div class="loading-spinner"></div><p>${Templates._esc(message)}</p>`;
  }

  static inlineErrorMessage(message) {
    return `<div class="error-message">${Templates._esc(message)}</div>`;
  }

  static quotaDisplay(quota) {
    if (!quota) return '';
    const q = quota;
    const items = [
      { icon: '🎨', label: '图片', used: q.image?.used ?? 0, limit: q.image?.limit ?? 0 },
      { icon: '🎙️', label: '语音', used: q.speech?.used ?? 0, limit: q.speech?.limit ?? 0 },
      { icon: '🎵', label: '音乐', used: q.music?.used ?? 0, limit: q.music?.limit ?? 0 }
    ];
    return items.map(item => {
      const usedNum = Number(item.used) || 0;
      const limitNum = Number(item.limit) || 0;
      const pct = limitNum > 0 ? Math.min(Math.max((usedNum / limitNum) * 100, 0), 100) : 0;
      return `
      <div class="quota-item">
        <span class="quota-icon">${item.icon}</span>
        <span class="quota-label">${item.label}</span>
        <span class="quota-value">${Templates._esc(item.used)}/${Templates._esc(item.limit)}</span>
        <div class="quota-bar">
          <div class="quota-fill" style="width: ${pct}%"></div>
        </div>
      </div>
    `;
    }).join('');
  }

  static imageResult(images, metadata) {
    const imageCount = images.length;
    let html = `<div class="result-header">`;
    html += `<span class="result-title">🖼️ 生成结果（${imageCount} 张）</span>`;
    html += `<div class="result-actions">`;
    if (metadata) {
      html += `<span class="result-action-btn">成功: ${Templates._esc(metadata.success_count ?? imageCount)}</span>`;
      if (metadata.failed_count > 0) {
        html += `<span class="result-action-btn" style="color:var(--error)">失败: ${Templates._esc(metadata.failed_count)}</span>`;
      }
    }
    html += `</div></div>`;
    html += `<div class="image-grid">`;
    images.forEach((url, i) => {
      const source = Templates._esc(url).replaceAll('"', '&quot;');
      const extension = url.startsWith('data:image/jpeg;') ? 'jpg' : 'png';
      html += `<div class="image-card">
        <img src="${source}" alt="生成图片 ${i + 1}" loading="lazy">
        <div class="image-card-actions">
          <button class="result-action-btn" data-lightbox-index="${i}">🔍 查看</button>
          <a class="result-action-btn" href="${source}" download="minimax_image_${i + 1}.${extension}" target="_blank" rel="noreferrer">💾 下载</a>
        </div>
      </div>`;
    });
    html += `</div>`;
    return html;
  }

  static audioResult(audioFormat, modelType, info, remote) {
    let html = `<div class="result-header">`;
    html += `<span class="result-title">${modelType === 'speech' ? '🎙️' : '🎵'} 生成结果</span>`;
    html += `<div class="result-actions">`;
    html += remote
      ? '<a class="result-action-btn audio-download" target="_blank" rel="noreferrer">打开音频</a>'
      : `<a class="result-action-btn audio-download" download="minimax_${modelType}.${audioFormat}">💾 下载</a>`;
    html += `</div></div>`;
    html += `<div class="audio-result">`;
    html += '<audio class="audio-player" controls></audio>';
    html += '<div class="audio-playback-status" role="status"></div>';

    if (Object.keys(info).length > 0) {
      html += `<div class="audio-info">`;
      const infoFields = [
        { key: 'audio_length', label: '时长', format: v => Utils.formatTime(v) },
        { key: 'audio_sample_rate', label: '采样率', format: v => `${v} Hz` },
        { key: 'audio_size', label: '文件大小', format: v => Utils.formatFileSize(v) },
        { key: 'bitrate', label: '比特率', format: v => `${Math.round(v / 1000)} kbps` },
        { key: 'audio_format', label: '格式', format: v => String(v).toUpperCase() },
        { key: 'usage_characters', label: '计费字符', format: v => v },
        { key: 'music_duration', label: '音乐时长', format: v => Utils.formatTime(v) }
      ];
      infoFields.forEach(({ key, label, format }) => {
        if (info[key] != null) {
          html += `<div class="audio-info-item"><span class="audio-info-label">${label}</span><span class="audio-info-value">${Templates._esc(format(info[key]))}</span></div>`;
        }
      });
      html += `</div>`;
    }
    html += `</div>`;
    return html;
  }

  static chatResult(result, chatHistory) {
    let html = `<div class="result-header">`;
    html += `<span class="result-title">💬 对话结果</span>`;
    html += `<div class="result-actions">`;
    html += `<button class="result-action-btn" id="copy-chat-btn">📋 复制</button>`;
    html += `<button class="result-action-btn" id="clear-chat-btn">🗑️ 清空对话</button>`;
    html += `</div></div>`;
    html += `<div class="chat-result">`;
    if (chatHistory && chatHistory.length > 0) {
      chatHistory.forEach(msg => {
        const isUser = msg.role === 'user';
        html += `<div class="chat-message ${isUser ? 'chat-user' : 'chat-assistant'}">`;
        html += `<div class="chat-avatar">${isUser ? '👤' : '🤖'}</div>`;
        html += `<div class="chat-bubble">${Templates._esc(msg.content).replace(/\n/g, '<br>')}</div>`;
        html += `</div>`;
      });
    }
    if (result && result.content) {
      html += `<div class="chat-message chat-assistant">`;
      html += `<div class="chat-avatar">🤖</div>`;
      html += `<div class="chat-bubble">${Templates._esc(result.content).replace(/\n/g, '<br>')}</div>`;
      html += `</div>`;
    }
    if (result && result.usage) {
      html += `<div class="chat-usage">`;
      html += `<span>模型: ${Templates._esc(result.model || 'M2.7')}</span>`;
      if (result.usage.total_tokens) html += `<span>Tokens: ${Templates._esc(result.usage.total_tokens)}</span>`;
      html += `</div>`;
    }
    html += `</div>`;
    return html;
  }

  static lyricsResult(result) {
    let html = `<div class="result-header">`;
    html += `<span class="result-title">✍️ 歌词生成结果</span>`;
    html += `<div class="result-actions">`;
    html += `<button class="result-action-btn" id="send-lyrics-to-music-btn">🎵 用此歌词生成音乐</button>`;
    html += `<button class="result-action-btn" id="copy-lyrics-btn">📋 复制歌词</button>`;
    html += `</div></div>`;
    html += `<div class="lyrics-result">`;
    if (result.title || result.styleTags) {
      html += `<div class="lyrics-meta">`;
      if (result.title) {
        html += `<span class="lyrics-tag">🎵 ${Templates._esc(result.title)}</span>`;
      }
      if (result.styleTags) {
        result.styleTags.split(',').forEach(tag => {
          html += `<span class="lyrics-tag">${Templates._esc(tag.trim())}</span>`;
        });
      }
      html += `</div>`;
    }
    html += `<div class="lyrics-content" id="lyrics-output">${Templates._esc(result.lyrics)}</div>`;
    html += `</div>`;
    return html;
  }

  static errorResult(message) {
    const hints = [
      { pattern: /鉴权|API Key|api key/i, hint: '请检查服务器 API Key 配置。' },
      { pattern: /限流|rate/i, hint: '已达到用量上限，请稍后重试或等待额度恢复。' },
      { pattern: /余额/, hint: '账户余额不足，请联系管理员。' },
      { pattern: /敏感/, hint: '输入内容涉及敏感信息，请修改后重试。' },
      { pattern: /参数/, hint: '请检查输入参数是否符合要求。' },
      { pattern: /Failed to fetch|NetworkError/, hint: '网络连接失败，请检查网络。' },
      { pattern: /未配置/, hint: '服务器未配置 MiniMax API Key，请联系管理员。' },
      { pattern: /超时|timeout/i, hint: '请求超时，AI 服务响应较慢，请重试。' },
      { pattern: /禁用|disabled/i, hint: '账户已被禁用，请联系管理员。' },
      { pattern: /锁定|locked/i, hint: '账户因多次失败尝试被锁定，请稍后再试。' }
    ];
    const match = hints.find(h => h.pattern.test(message));
    const hint = match ? match.hint : '';

    return `
      <div class="error-result">
        <div class="error-icon">❌</div>
        <div class="error-message">${Templates._esc(message)}</div>
        ${hint ? `<div class="error-hint">${hint}</div>` : ''}
      </div>
    `;
  }

  static quotaErrorResult(error) {
    const q = error.quota || {};
    return `
      <div class="error-result">
        <div class="error-icon">⚠️</div>
        <div class="error-message">${Templates._esc(error.message)}</div>
        <div class="quota-error-detail">
          <p>今日已使用：${Templates._esc(q.used ?? 0)} / ${Templates._esc(q.limit ?? 0)} ${Templates._esc(q.unit ?? '')}</p>
          <p>额度将在明日重置</p>
        </div>
      </div>
    `;
  }

  static worksList(works) {
    return `
      <div class="works-filter">
        <select id="works-type-filter">
          <option value="">全部类型</option>
          ${Object.entries(WORK_TYPE_LABELS).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}
        </select>
        <input type="text" id="works-search" placeholder="搜索作品...">
      </div>
      <div class="works-list" id="works-list">${Templates.worksItems(works)}</div>
    `;
  }

  static worksItems(works) {
    if (!works || works.length === 0) {
      return `
        <div class="works-empty">
          <span class="works-empty-icon">📁</span>
          <p>暂无作品</p>
        </div>
      `;
    }

    const typeIcons = { image: '🎨', speech: '🎙️', music: '🎵', lyrics: '✍️', chat: '💬' };
    return `
        ${works.map(work => `
          <div class="work-item" data-id="${encodeURIComponent(work.id)}">
            <div class="work-icon">${Object.hasOwn(typeIcons, work.work_type) ? typeIcons[work.work_type] : '📄'}</div>
            <div class="work-info">
              <div class="work-title">${Templates._esc(work.title || (work.prompt ? work.prompt.substring(0, 50) : '未命名'))}</div>
              <div class="work-meta">
                <span>${Templates._esc(Object.hasOwn(WORK_TYPE_LABELS, work.work_type) ? WORK_TYPE_LABELS[work.work_type] : work.work_type)}</span>
                ${work.created_at != null && Number.isFinite(new Date(work.created_at).getTime()) ? `<span>${new Date(work.created_at).toLocaleDateString('zh-CN')}</span>` : ''}
                ${work.is_favorite ? '<span class="work-favorite-badge">⭐ 收藏</span>' : ''}
              </div>
            </div>
            <div class="work-actions">
              <button class="work-action-btn" data-work-action="favorite" data-favorite="${!work.is_favorite}" aria-label="${work.is_favorite ? '取消收藏' : '收藏'}">${work.is_favorite ? '⭐' : '☆'}</button>
              <button class="work-action-btn" data-work-action="view">查看</button>
              <button class="work-action-btn delete" data-work-action="delete">删除</button>
            </div>
          </div>
        `).join('')}
    `;
  }

  static configPanel(params, advancedKeys) {
    const paramEntries = Object.entries(params);
    const basicParams = [];
    const advancedParams = [];

    paramEntries.forEach(([key, param]) => {
      if (advancedKeys.includes(key)) {
        advancedParams.push([key, param]);
      } else {
        basicParams.push([key, param]);
      }
    });

    let html = '<div class="config-section">';
    html += '<div class="config-section-title">基本参数</div>';
    html += Templates._renderParamGroup(basicParams);
    html += '</div>';

    if (advancedParams.length > 0) {
      html += '<div class="config-section">';
      html += '<div class="config-section-title">高级参数</div>';
      html += Templates._renderParamGroup(advancedParams);
      html += '</div>';
    }

    return html;
  }

  static _renderParamGroup(paramEntries) {
    let html = '';
    let inRow = false;

    paramEntries.forEach(([key, param], index) => {
      const isSmall = ['select', 'checkbox', 'range'].includes(param.type);
      const nextIsSmall = paramEntries[index + 1] && ['select', 'checkbox', 'range'].includes(paramEntries[index + 1][1].type);

      if (isSmall && nextIsSmall && !inRow) {
        html += '<div class="config-row">';
        inRow = true;
      }

      html += inRow ? `<div>${Templates._renderParam(key, param)}</div>` : `<div class="config-row full">${Templates._renderParam(key, param)}</div>`;

      if (inRow && (!nextIsSmall || index === paramEntries.length - 1)) {
        html += '</div>';
        inRow = false;
      }
    });

    return html;
  }

  static _renderParam(key, param) {
    const safeKey = Templates._esc(key);
    const conditionAttr = param.condition ? `data-condition-field="${Templates._esc(param.condition.field)}" data-condition-value="${Templates._esc(param.condition.value)}"` : '';
    const hiddenClass = param.condition ? 'hidden' : '';
    let html = `<div class="param-group ${hiddenClass}" ${conditionAttr} data-param="${safeKey}">`;

    html += `<label class="param-label">${Templates._esc(param.label)}`;
    if (param.required) html += `<span class="required">*</span>`;
    if (param.optional) html += `<span class="optional">（可选）</span>`;
    html += `</label>`;

    switch (param.type) {
      case 'text':
        html += `<input type="text" class="param-input" data-key="${safeKey}" placeholder="${Templates._esc(param.placeholder ?? '')}" value="${Templates._esc(param.default ?? '')}">`;
        break;
      case 'textarea': {
        const tallClass = param.maxLength > 1000 ? 'tall' : '';
        html += `<textarea class="param-textarea ${tallClass}" data-key="${safeKey}" placeholder="${Templates._esc(param.placeholder ?? '')}" maxlength="${Templates._esc(param.maxLength ?? '')}">${Templates._esc(param.default ?? '')}</textarea>`;
        if (param.maxLength) {
          html += `<div class="char-count" data-count-for="${safeKey}">0 / ${Templates._esc(param.maxLength)}</div>`;
        }
        break;
      }
      case 'select':
        html += `<select class="param-select" data-key="${safeKey}">`;
        (param.options || []).forEach(opt => {
          const selected = opt.value === (param.default ?? '') ? 'selected' : '';
          html += `<option value="${Templates._esc(opt.value)}" ${selected}>${Templates._esc(opt.label)}</option>`;
        });
        html += `</select>`;
        break;
      case 'number':
        html += `<input type="number" class="param-input" data-key="${safeKey}" value="${Templates._esc(param.default ?? '')}" min="${Templates._esc(param.min ?? '')}" max="${Templates._esc(param.max ?? '')}" step="${Templates._esc(param.step ?? 1)}">`;
        break;
      case 'range':
        html += `<div class="param-range-group">`;
        html += `<input type="range" class="param-range" data-key="${safeKey}" value="${Templates._esc(param.default ?? 0)}" min="${Templates._esc(param.min ?? 0)}" max="${Templates._esc(param.max ?? 100)}" step="${Templates._esc(param.step ?? 1)}">`;
        html += `<span class="param-range-value" data-range-display="${safeKey}">${Templates._esc(param.default ?? 0)}</span>`;
        html += `</div>`;
        break;
      case 'checkbox':
        html += `<label class="param-checkbox">`;
        html += `<input type="checkbox" data-key="${safeKey}" ${param.default ? 'checked' : ''}>`;
        html += `<span class="checkbox-custom"></span>`;
        html += `<span class="checkbox-label">${Templates._esc(param.description ?? param.label)}</span>`;
        html += `</label>`;
        break;
      case 'file':
        html += `<div class="file-upload">`;
        html += `<input type="file" class="file-upload-input" data-key="${safeKey}" accept="${Templates._esc(param.accept || '*')}">`;
        html += `<div class="file-upload-area" data-upload-area="${safeKey}">`;
        html += `<span class="file-upload-icon">📁</span>`;
        html += `<span class="file-upload-text">点击或拖拽上传图片</span>`;
        html += `</div>`;
        html += `</div>`;
        break;
    }

    html += '</div>';
    return html;
  }

  static generationProgress(modelType) {
    const messages = {
      image: '正在生成图片...',
      speech: '正在合成语音...',
      music: '正在生成音乐（可能需要较长时间）...',
      lyrics: '正在生成歌词...',
      chat: '正在思考回复...'
    };
    return messages[modelType] || '生成中...';
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = Templates;
}
