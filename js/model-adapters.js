// Pure request builders, response parsers, and parameter validators for MiniMax Studio modalities.

const LOCAL_WORKBENCH_MODELS = new Set(['image', 'speech', 'music', 'lyrics', 'chat', 'video']);
const AVAILABLE_MODELS = new Set(['image', 'speech', 'music', 'lyrics']);

const ADVANCED_PARAM_KEYS = Object.freeze([
  'seed',
  'prompt_optimizer',
  'aigc_watermark',
  'style_type',
  'style_weight',
  'language_boost',
  'output_format',
  'subtitle_enable',
  'lyrics_optimizer',
  'is_instrumental',
  'bitrate',
  'sample_rate',
  'audio_format',
  'response_format',
  'subject_reference_image'
]);

function optionsFromPairs(pairs) {
  return pairs.map(([value, label]) => ({ value, label }));
}

function selectField(label, defaultValue, options, extra = {}) {
  return {
    type: 'select',
    label,
    default: defaultValue,
    options,
    ...extra
  };
}

function audioOutputFormatField() {
  return selectField('输出格式', 'url', optionsFromPairs([
    ['url', 'URL'],
    ['hex', 'Hex']
  ]));
}

function audioFormatField(formats) {
  return selectField(
    '音频格式',
    'mp3',
    formats.map(format => ({ value: format, label: format.toUpperCase() }))
  );
}

function audioSampleRateField(defaultRate, rates) {
  return selectField(
    '采样率',
    String(defaultRate),
    rates.map(rate => ({ value: String(rate), label: `${rate} Hz` }))
  );
}

function audioBitrateField(defaultBitrate) {
  return selectField(
    '比特率',
    String(defaultBitrate),
    [32000, 64000, 128000, 256000].map(bps => ({
      value: String(bps),
      label: `${bps / 1000} kbps`
    }))
  );
}

function finiteNumberOr(value, fallback, integer = false) {
  if (value === '' || value === null || value === undefined || typeof value === 'boolean') {
    return fallback;
  }
  const parsed = integer ? parseInt(value, 10) : parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseBaseResponseError(data) {
  if (data && data.base_resp && data.base_resp.status_code !== 0) {
    return { success: false, error: data.base_resp.status_msg || '请求失败' };
  }
  return null;
}

function parseAudioGenerationResponse(data, { includeSubtitle = false } = {}) {
  const baseError = parseBaseResponseError(data);
  if (baseError) return baseError;
  const result = {
    success: true,
    type: 'audio',
    audioHex: data.data?.audio || null,
    status: data.data?.status,
    extraInfo: data.extra_info || {},
    traceId: data.trace_id
  };
  if (includeSubtitle && data.data?.subtitle_file) {
    result.subtitleUrl = data.data.subtitle_file;
  }
  return result;
}

function buildImageRequest(params = {}) {
  const body = {
    model: params.model || 'image-01',
    prompt: params.prompt,
    aspect_ratio: params.aspect_ratio || '1:1',
    n: finiteNumberOr(params.n, 1, true),
    response_format: params.response_format || 'url',
    prompt_optimizer: Boolean(params.prompt_optimizer)
  };
  if (params.seed !== undefined && params.seed !== null && params.seed !== '' && Number.isFinite(Number(params.seed))) {
    body.seed = Number(params.seed);
  }
  if (params.model === 'image-01-live' && params.style_type) {
    body.style = {
      style_type: params.style_type,
      style_weight: finiteNumberOr(params.style_weight, 0.8)
    };
  }
  if (params.mode === 'i2i' && params.subject_reference_image) {
    body.subject_reference = [
      {
        type: 'character',
        image_file: params.subject_reference_image
      }
    ];
  }
  return body;
}

function parseImageResponse(data) {
  const baseError = parseBaseResponseError(data);
  if (baseError) return baseError;
  return {
    success: true,
    type: 'image',
    images: data.data?.image_urls || data.data?.image_base64 || [],
    metadata: data.metadata || {},
    taskId: data.id
  };
}

function buildSpeechRequestPayload(params = {}) {
  const body = {
    model: params.model || 'speech-2.8-hd',
    text: params.text,
    stream: false,
    voice_setting: {
      voice_id: params.voice_id || 'female-shaonv',
      speed: finiteNumberOr(params.speed, 1),
      vol: finiteNumberOr(params.vol, 1),
      pitch: finiteNumberOr(params.pitch, 0, true)
    },
    audio_setting: {
      sample_rate: finiteNumberOr(params.sample_rate, 32000, true),
      bitrate: finiteNumberOr(params.bitrate, 128000, true),
      format: params.audio_format || 'mp3',
      channel: 1
    },
    output_format: params.output_format || 'url'
  };
  if (params.emotion) body.voice_setting.emotion = params.emotion;
  if (params.language_boost) body.language_boost = params.language_boost;
  return body;
}

function buildMusicRequestPayload(params = {}) {
  const body = {
    model: params.model || 'music-2.6',
    prompt: params.prompt,
    is_instrumental: Boolean(params.is_instrumental),
    lyrics_optimizer: Boolean(params.lyrics_optimizer),
    stream: false,
    output_format: params.output_format || 'url',
    audio_setting: {
      sample_rate: finiteNumberOr(params.sample_rate, 44100, true),
      bitrate: finiteNumberOr(params.bitrate, 256000, true),
      format: params.audio_format || 'mp3'
    }
  };
  if (params.lyrics && !params.is_instrumental) {
    body.lyrics = params.lyrics;
  }
  return body;
}

function buildChatRequestPayload(params = {}) {
  const messages = [];
  if (Array.isArray(params._chatHistory) && params._chatHistory.length > 0) {
    messages.push(...params._chatHistory);
  }
  messages.push({ role: 'user', content: params.messages });
  return {
    model: params.model || 'MiniMax-M2.7',
    messages,
    temperature: finiteNumberOr(params.temperature, 0.7),
    top_p: finiteNumberOr(params.top_p, 0.95),
    max_tokens: finiteNumberOr(params.max_tokens, 4096, true)
  };
}

function parseChatResponse(data) {
  const baseError = parseBaseResponseError(data);
  if (baseError) return baseError;
  const choices = data.choices || [];
  const content = choices.length > 0 && choices[0].message ? choices[0].message.content : '';
  return {
    success: true,
    type: 'chat',
    content,
    model: data.model || '',
    usage: data.usage || {},
    choices
  };
}

function buildLyricsRequestPayload(params = {}) {
  const body = {
    mode: params.mode || 'write_full_song'
  };
  if (params.prompt) body.prompt = params.prompt;
  if (params.mode === 'edit' && params.lyrics) body.lyrics = params.lyrics;
  if (params.title) body.title = params.title;
  return body;
}

function parseLyricsResponse(data) {
  const baseError = parseBaseResponseError(data);
  if (baseError) return baseError;
  return {
    success: true,
    type: 'lyrics',
    title: data.song_title || '',
    styleTags: data.style_tags || '',
    lyrics: data.lyrics || ''
  };
}

function isModelSupported(modelId, hasLocalStudio = false) {
  return (hasLocalStudio ? LOCAL_WORKBENCH_MODELS : AVAILABLE_MODELS).has(modelId);
}

function isParamConditionMet(condition, values = {}) {
  if (!condition) return true;
  if (!values || !Object.hasOwn(values, condition.field)) return true;
  return String(values[condition.field]) === String(condition.value);
}

function coerceParamInputValue(type, rawValue, checked = false) {
  if (type === 'checkbox') return Boolean(checked);
  if (type === 'range') return parseFloat(rawValue);
  if (type === 'number') {
    if (rawValue === '' || rawValue === null || rawValue === undefined) return undefined;
    return Number(rawValue);
  }
  return rawValue;
}

function getResetParamValue(type, paramConfig = {}) {
  if (type === 'checkbox') return Boolean(paramConfig.default);
  if (type === 'range') return paramConfig.default ?? 0;
  if (type === 'file') return '';
  return paramConfig.default ?? '';
}

function validateGenerationParams(modelId, params = {}, { uploadedImageData = null, conditionValues = params, configs } = {}) {
  const catalog = configs || (typeof MODEL_CONFIGS !== 'undefined' ? MODEL_CONFIGS : null);
  const config = catalog?.[modelId];
  if (!config) return { valid: false, message: '不支持的模型类型' };

  for (const [key, param] of Object.entries(config.params)) {
    if (!param.required) continue;
    const val = params[key];
    if (val === undefined || val === null || val === '' || (typeof val === 'string' && !val.trim())) {
      if (!isParamConditionMet(param.condition, conditionValues)) continue;
      return { valid: false, message: `请填写必填参数：${param.label}` };
    }
  }

  if (modelId === 'lyrics') {
    const hasPrompt = typeof params.prompt === 'string' && params.prompt.trim().length > 0;
    const hasLyrics = typeof params.lyrics === 'string' && params.lyrics.trim().length > 0;
    if (params.mode === 'edit' ? (!hasLyrics && !hasPrompt) : !hasPrompt) {
      return {
        valid: false,
        message: params.mode === 'edit' ? '编辑模式请填写现有歌词或提示词' : '请填写必填参数：提示词'
      };
    }
  }

  if (params.mode === 'i2i' && !uploadedImageData && !params.subject_reference_image) {
    return { valid: false, message: '图生图模式需要上传参考图片' };
  }

  return { valid: true, message: '' };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    LOCAL_WORKBENCH_MODELS,
    AVAILABLE_MODELS,
    ADVANCED_PARAM_KEYS,
    optionsFromPairs,
    selectField,
    audioOutputFormatField,
    audioFormatField,
    audioSampleRateField,
    audioBitrateField,
    finiteNumberOr,
    parseBaseResponseError,
    parseAudioGenerationResponse,
    buildImageRequest,
    parseImageResponse,
    buildSpeechRequestPayload,
    buildMusicRequestPayload,
    buildChatRequestPayload,
    parseChatResponse,
    buildLyricsRequestPayload,
    parseLyricsResponse,
    isModelSupported,
    isParamConditionMet,
    coerceParamInputValue,
    getResetParamValue,
    validateGenerationParams
  };
}
