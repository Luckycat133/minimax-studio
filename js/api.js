const API_CREDENTIAL_REDACT_RE = /\b(?:Bearer\s+[A-Za-z0-9._~+/=-]{8,}|sk-[A-Za-z0-9_-]{12,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]{10,})?)\b/gi;

function redactApiCredentials(text) {
  if (typeof text !== 'string' || !text) return text;
  return text.replace(API_CREDENTIAL_REDACT_RE, match => (
    /^bearer\s+/i.test(match) ? 'Bearer [REDACTED]' : '[REDACTED]'
  ));
}

function createAbortError(cause) {
  const err = new Error('请求已取消', cause ? { cause } : undefined);
  err.name = 'AbortError';
  return err;
}

class MiniMaxAPI {
  constructor() {
    this.baseUrl = 'https://api.minimaxi.com';
    this.apiKey = '';
  }

  setApiKey(key) {
    this.apiKey = typeof key === 'string' ? key.trim() : '';
  }

  getApiKey() {
    return this.apiKey;
  }

  setBaseUrl(url) {
    if (typeof url !== 'string' || !url.trim()) {
      throw new Error('无效的 API 地址');
    }
    let parsed;
    try {
      parsed = new URL(url.trim());
    } catch {
      throw new Error('无效的 API 地址');
    }
    if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:')
        || parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new Error('无效的 API 地址');
    }
    this.baseUrl = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  }

  async request(path, body, options = {}) {
    if (!this.apiKey) {
      throw new Error('请先配置 API Key');
    }
    const externalSignal = options.signal;
    if (externalSignal?.aborted) {
      throw createAbortError(externalSignal.reason);
    }

    const controller = new AbortController();
    let timedOut = false;
    const timeout = Number.isFinite(options.timeout) && options.timeout > 0
      ? options.timeout
      : 120000;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeout);
    timeoutId.unref?.();

    const onExternalAbort = () => controller.abort();
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

    try {
      const normalizedPath = typeof path === 'string' && path.startsWith('/') ? path : `/${path || ''}`;
      const response = await fetch(`${this.baseUrl}${normalizedPath}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.apiKey}`
        },
        body: JSON.stringify(body),
        signal: controller.signal,
        redirect: 'error'
      });

      if (!response.ok) {
        const errorText = await response.text();
        let errorMsg = `HTTP ${response.status}`;
        try {
          const errorJson = JSON.parse(errorText);
          errorMsg = errorJson.base_resp?.status_msg || errorMsg;
        } catch {
          // Non-JSON upstream error payload falls back to HTTP status label.
        }
        throw new Error(redactApiCredentials(String(errorMsg)));
      }

      const data = await response.json().catch(error => {
        if (error.name !== 'SyntaxError') throw error;
        throw new Error('MiniMax 返回了无效的响应数据', { cause: error });
      });
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw new Error('MiniMax 返回了无效的响应数据');
      }
      return data;
    } catch (error) {
      if (timedOut) {
        throw new Error('请求超时，生成结果未知', { cause: error });
      }
      if (externalSignal?.aborted || error?.name === 'AbortError' || error?.code === 'ABORT_ERR') {
        if (error?.name === 'AbortError') throw error;
        throw createAbortError(error);
      }
      if (error instanceof Error && typeof error.message === 'string') {
        const sanitized = redactApiCredentials(error.message);
        if (sanitized !== error.message) {
          throw new Error(sanitized, { cause: error });
        }
      }
      throw error;
    } finally {
      clearTimeout(timeoutId);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }
  }

  async generateImage(params, options = {}) {
    const config = MODEL_CONFIGS.image;
    const body = config.buildRequest(params);
    const data = await this.request(config.apiPath, body, options);
    return config.parseResponse(data);
  }

  async synthesizeSpeech(params, options = {}) {
    const config = MODEL_CONFIGS.speech;
    const body = config.buildRequest(params);
    const data = await this.request(config.apiPath, body, options);
    return config.parseResponse(data);
  }

  async generateMusic(params, options = {}) {
    const config = MODEL_CONFIGS.music;
    const body = config.buildRequest(params);
    const data = await this.request(config.apiPath, body, { timeout: 180000, ...options });
    return config.parseResponse(data);
  }

  async generateLyrics(params, options = {}) {
    const config = MODEL_CONFIGS.lyrics;
    const body = config.buildRequest(params);
    const data = await this.request(config.apiPath, body, options);
    return config.parseResponse(data);
  }

  async generateChat(params, options = {}) {
    const config = MODEL_CONFIGS.chat;
    const body = config.buildRequest(params);
    const data = await this.request(config.apiPath, body, options);
    return config.parseResponse(data);
  }

  hexToBlob(hex, mimeType = 'audio/mpeg') {
    if (typeof hex !== 'string' || !hex.length || hex.length % 2 || /[^0-9a-f]/i.test(hex)) {
      throw new Error('响应中缺少有效音频数据');
    }
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < hex.length; i += 2) {
      bytes[i / 2] = parseInt(hex.slice(i, i + 2), 16);
    }
    return new Blob([bytes], { type: mimeType });
  }

  getMimeType(format) {
    const normalized = typeof format === 'string' ? format.toLowerCase() : '';
    return ['wav', 'flac', 'pcm'].includes(normalized) ? `audio/${normalized}` : 'audio/mpeg';
  }

  getMediaUrl(value) {
    if (typeof value !== 'string' || !/^(?:https?:\/\/|\/(?![\\/]))/i.test(value)) return null;
    const locOrigin = typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : (globalThis.location?.origin || null);
    if (value.startsWith('/') && !locOrigin) return null;
    try {
      const url = new URL(value, locOrigin || 'https://localhost');
      if (url.username || url.password) return null;
      return url.protocol === 'https:' || (url.protocol === 'http:' && Boolean(locOrigin) && url.origin === locOrigin)
        ? url.href
        : null;
    } catch {
      return null;
    }
  }

  downloadBlob(blob, filename) {
    const doc = typeof document !== 'undefined' ? document : null;
    if (!doc?.body) {
      throw new Error('当前环境不支持文件下载');
    }
    const url = URL.createObjectURL(blob);
    const a = doc.createElement('a');
    try {
      a.href = url;
      a.download = filename;
      doc.body.appendChild(a);
      a.click();
    } finally {
      if (a.parentNode) {
        a.parentNode.removeChild(a);
      }
      const timer = setTimeout(() => URL.revokeObjectURL(url), 0);
      timer.unref?.();
    }
  }
}

const api = new MiniMaxAPI();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { MiniMaxAPI, api, redactApiCredentials };
}
