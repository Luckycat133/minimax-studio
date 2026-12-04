// Declarative multimodal catalog & error code definitions for MiniMax Studio.

const _MODEL_ADAPTERS = typeof optionsFromPairs === 'function'
  ? {
      LOCAL_WORKBENCH_MODELS,
      AVAILABLE_MODELS,
      ADVANCED_PARAM_KEYS,
      optionsFromPairs,
      selectField,
      audioOutputFormatField,
      audioFormatField,
      audioSampleRateField,
      audioBitrateField,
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
    }
  : require('./model-adapters.js');

const IMAGE_MODELS = _MODEL_ADAPTERS.optionsFromPairs([
  ['image-01', 'image-01（标准）'],
  ['image-01-live', 'image-01-live（画风）']
]);

const IMAGE_MODES = _MODEL_ADAPTERS.optionsFromPairs([
  ['t2i', '文生图'],
  ['i2i', '图生图']
]);

const IMAGE_ASPECT_RATIOS = _MODEL_ADAPTERS.optionsFromPairs([
  ['1:1', '1:1 (1024×1024)'],
  ['16:9', '16:9 (1280×720)'],
  ['4:3', '4:3 (1152×864)'],
  ['3:2', '3:2 (1248×832)'],
  ['2:3', '2:3 (832×1248)'],
  ['3:4', '3:4 (864×1152)'],
  ['9:16', '9:16 (720×1280)'],
  ['21:9', '21:9 (1344×576)']
]);

const IMAGE_STYLES = _MODEL_ADAPTERS.optionsFromPairs([
  ['', '不设置'],
  ['anime', '动漫 anime'],
  ['photorealistic', '写实 photorealistic'],
  ['3d', '3D 3d'],
  ['illustration', '插画 illustration'],
  ['watercolor', '水彩 watercolor']
]);

const SPEECH_MODELS = _MODEL_ADAPTERS.optionsFromPairs([
  ['speech-2.8-hd', 'speech-2.8-hd（高清）'],
  ['speech-2.8-turbo', 'speech-2.8-turbo（快速）'],
  ['speech-2.6-hd', 'speech-2.6-hd'],
  ['speech-2.6-turbo', 'speech-2.6-turbo']
]);

const SPEECH_VOICES = _MODEL_ADAPTERS.optionsFromPairs([
  ['male-qn-qingse', '青涩青年'],
  ['male-qn-jingying', '精英青年'],
  ['male-qn-badao', '霸道青年'],
  ['male-qn-daxuesheng', '青年大学生'],
  ['female-shaonv', '少女'],
  ['female-yujie', '御姐'],
  ['female-chengshu', '成熟女性'],
  ['female-tianmei', '甜美女性'],
  ['clever_boy', '聪明男童'],
  ['cute_boy', '可爱男童'],
  ['lovely_girl', '萌萌女童'],
  ['Chinese (Mandarin)_News_Anchor', '新闻女声'],
  ['Chinese (Mandarin)_Gentleman', '温润男声'],
  ['Chinese (Mandarin)_Warm_Bestie', '温暖闺蜜'],
  ['Chinese (Mandarin)_Sweet_Lady', '甜美女声'],
  ['Chinese (Mandarin)_Lyrical_Voice', '抒情男声'],
  ['English_Graceful_Lady', 'Graceful Lady (英文)'],
  ['English_Persuasive_Man', 'Persuasive Man (英文)'],
  ['English_Lucky_Robot', 'Lucky Robot (英文)'],
  ['Japanese_Whisper_Belle', 'Whisper Belle (日文)']
]);

const SPEECH_EMOTIONS = _MODEL_ADAPTERS.optionsFromPairs([
  ['', '自动'],
  ['happy', '高兴'],
  ['sad', '悲伤'],
  ['angry', '愤怒'],
  ['fearful', '害怕'],
  ['disgusted', '厌恶'],
  ['surprised', '惊讶'],
  ['calm', '中性'],
  ['fluent', '生动'],
  ['whisper', '低语']
]);

const LANGUAGE_BOOST_OPTIONS = _MODEL_ADAPTERS.optionsFromPairs([
  ['', '不设置'],
  ['anime', '动漫 anime'],
  ['auto', '自动'],
  ['Chinese', '中文'],
  ['English', '英文'],
  ['Japanese', '日文'],
  ['Korean', '韩文']
]);

const MUSIC_MODELS = _MODEL_ADAPTERS.optionsFromPairs([
  ['music-2.6', '🎵 music-2.6（推荐）']
]);

const CHAT_MODELS = _MODEL_ADAPTERS.optionsFromPairs([
  ['MiniMax-M2.7', 'MiniMax-M2.7（推荐）'],
  ['MiniMax-Text-01', 'MiniMax-Text-01'],
  ['abab6.5s-chat', 'abab6.5s-chat']
]);

const LYRICS_MODES = _MODEL_ADAPTERS.optionsFromPairs([
  ['write_full_song', '写完整歌曲'],
  ['edit', '编辑/续写歌词']
]);

const MODEL_CONFIGS = {
  image: {
    id: 'image',
    name: '图片生成',
    icon: '🎨',
    description: '使用 Image-01 模型生成图片',
    quota: '50 张/日',
    apiPath: '/v1/image_generation',
    method: 'POST',
    models: IMAGE_MODELS,
    modes: IMAGE_MODES,
    params: {
      prompt: {
        type: 'textarea',
        label: '图片描述',
        placeholder: '描述你想生成的图片内容，最长 1500 字符',
        required: true,
        maxLength: 1500
      },
      model: _MODEL_ADAPTERS.selectField('模型', 'image-01', IMAGE_MODELS, { required: true }),
      mode: _MODEL_ADAPTERS.selectField('生成模式', 't2i', IMAGE_MODES),
      subject_reference_image: {
        type: 'file',
        label: '参考图片（图生图）',
        accept: 'image/jpeg,image/png,image/jpg',
        condition: { field: 'mode', value: 'i2i' },
        maxSize: 10 * 1024 * 1024
      },
      aspect_ratio: _MODEL_ADAPTERS.selectField('宽高比', '1:1', IMAGE_ASPECT_RATIOS),
      n: { type: 'number', label: '生成数量', default: 1, min: 1, max: 9 },
      response_format: _MODEL_ADAPTERS.selectField('返回格式', 'url', _MODEL_ADAPTERS.optionsFromPairs([['url', 'URL'], ['base64', 'Base64']])),
      prompt_optimizer: { type: 'checkbox', label: '开启 Prompt 自动优化', default: false },
      style_type: _MODEL_ADAPTERS.selectField('画风风格（仅 image-01-live）', '', IMAGE_STYLES, { condition: { field: 'model', value: 'image-01-live' } }),
      style_weight: {
        type: 'range',
        label: '画风权重（仅 image-01-live）',
        default: 0.8,
        min: 0.01,
        max: 1,
        step: 0.01,
        condition: { field: 'model', value: 'image-01-live' }
      },
      seed: { type: 'number', label: '随机种子（可选）', min: 0, optional: true }
    },
    buildRequest: _MODEL_ADAPTERS.buildImageRequest,
    parseResponse: _MODEL_ADAPTERS.parseImageResponse
  },

  speech: {
    id: 'speech',
    name: '语音合成',
    icon: '🎙️',
    description: '使用 Speech 2.8 模型合成语音',
    quota: '4,000 字符/日',
    apiPath: '/v1/t2a_v2',
    method: 'POST',
    models: SPEECH_MODELS,
    params: {
      text: {
        type: 'textarea',
        label: '合成文本',
        placeholder: '输入需要合成语音的文本，最长 10000 字符。支持停顿标记 <#1.5#> 和语气词标签 (laughs)',
        required: true,
        maxLength: 10000
      },
      model: _MODEL_ADAPTERS.selectField('模型', 'speech-2.8-hd', SPEECH_MODELS, { required: true }),
      voice_id: _MODEL_ADAPTERS.selectField('音色', 'female-shaonv', SPEECH_VOICES, { required: true }),
      speed: { type: 'range', label: '语速', default: 1, min: 0.5, max: 2, step: 0.1 },
      vol: { type: 'range', label: '音量', default: 1, min: 0.1, max: 10, step: 0.1 },
      pitch: { type: 'range', label: '语调', default: 0, min: -12, max: 12, step: 1 },
      emotion: _MODEL_ADAPTERS.selectField('情绪', '', SPEECH_EMOTIONS),
      audio_format: _MODEL_ADAPTERS.audioFormatField(['mp3', 'wav', 'flac', 'pcm']),
      sample_rate: _MODEL_ADAPTERS.audioSampleRateField(32000, [8000, 16000, 22050, 24000, 32000, 44100]),
      bitrate: _MODEL_ADAPTERS.audioBitrateField(128000),
      language_boost: _MODEL_ADAPTERS.selectField('语言增强', '', LANGUAGE_BOOST_OPTIONS),
      output_format: _MODEL_ADAPTERS.audioOutputFormatField()
    },
    buildRequest: _MODEL_ADAPTERS.buildSpeechRequestPayload,
    parseResponse: data => _MODEL_ADAPTERS.parseAudioGenerationResponse(data, { includeSubtitle: true })
  },

  music: {
    id: 'music',
    name: '音乐生成',
    icon: '🎵',
    description: '使用 Music 2.6 模型生成音乐',
    quota: '100 首/天（限免）',
    apiPath: '/v1/music_generation',
    method: 'POST',
    models: MUSIC_MODELS,
    params: {
      prompt: {
        type: 'textarea',
        label: '音乐描述',
        placeholder: '描述音乐的风格、情绪和场景，如"流行音乐, 难过, 适合在下雨的晚上"',
        required: true,
        maxLength: 2000
      },
      model: _MODEL_ADAPTERS.selectField('模型', 'music-2.6', MUSIC_MODELS, { required: true }),
      lyrics: {
        type: 'textarea',
        label: '歌词',
        placeholder: '输入歌词内容，使用 \\n 分隔每行。支持结构标签：[Intro], [Verse], [Chorus], [Bridge], [Outro] 等',
        maxLength: 3500,
        optional: true
      },
      is_instrumental: { type: 'checkbox', label: '纯音乐（无人声）', default: false },
      lyrics_optimizer: { type: 'checkbox', label: '自动生成歌词（歌词为空时根据描述自动生成）', default: false },
      audio_format: _MODEL_ADAPTERS.audioFormatField(['mp3', 'wav', 'pcm']),
      sample_rate: _MODEL_ADAPTERS.audioSampleRateField(44100, [16000, 24000, 32000, 44100]),
      bitrate: _MODEL_ADAPTERS.audioBitrateField(256000),
      output_format: _MODEL_ADAPTERS.audioOutputFormatField()
    },
    buildRequest: _MODEL_ADAPTERS.buildMusicRequestPayload,
    parseResponse: data => _MODEL_ADAPTERS.parseAudioGenerationResponse(data)
  },

  chat: {
    id: 'chat',
    name: 'AI 对话',
    icon: '💬',
    description: '使用 MiniMax M2.7 模型进行智能对话',
    quota: '按量计费',
    apiPath: '/v1/text/chatcompletion_v2',
    method: 'POST',
    models: CHAT_MODELS,
    params: {
      messages: {
        type: 'textarea',
        label: '对话内容',
        placeholder: '输入你想说的话，支持多轮对话...',
        required: true,
        maxLength: 8000
      },
      model: _MODEL_ADAPTERS.selectField('模型', 'MiniMax-M2.7', CHAT_MODELS, { required: true }),
      temperature: { type: 'range', label: '温度 (Temperature)', default: 0.7, min: 0, max: 1, step: 0.1 },
      top_p: { type: 'range', label: 'Top P', default: 0.95, min: 0, max: 1, step: 0.05 },
      max_tokens: { type: 'number', label: '最大输出长度', default: 4096, min: 1, max: 32768 }
    },
    buildRequest: _MODEL_ADAPTERS.buildChatRequestPayload,
    parseResponse: _MODEL_ADAPTERS.parseChatResponse
  },

  video: {
    id: 'video',
    name: '视频生成',
    icon: '🎬',
    description: '本地后台视频流程演示（不调用 MiniMax）',
    params: {
      prompt: { type: 'textarea', label: '视频描述', required: true, maxLength: 4000 }
    }
  },

  lyrics: {
    id: 'lyrics',
    name: '歌词生成',
    icon: '✍️',
    description: '生成歌曲歌词，支持完整创作和编辑续写',
    quota: '辅助工具',
    apiPath: '/v1/lyrics_generation',
    method: 'POST',
    params: {
      mode: _MODEL_ADAPTERS.selectField('生成模式', 'write_full_song', LYRICS_MODES, { required: true }),
      prompt: {
        type: 'textarea',
        label: '提示词',
        placeholder: '描述歌曲主题、风格或编辑方向，如"一首关于夏日海边的轻快情歌"',
        maxLength: 2000
      },
      lyrics: {
        type: 'textarea',
        label: '现有歌词（仅编辑模式）',
        placeholder: '输入现有歌词内容，用于续写或修改',
        maxLength: 3500,
        condition: { field: 'mode', value: 'edit' }
      },
      title: {
        type: 'text',
        label: '歌曲标题（可选）',
        placeholder: '传入后输出将保持该标题不变',
        optional: true
      }
    },
    buildRequest: _MODEL_ADAPTERS.buildLyricsRequestPayload,
    parseResponse: _MODEL_ADAPTERS.parseLyricsResponse
  }
};

const ERROR_CODES = {
  0: '请求成功',
  1000: '未知错误',
  1001: '超时',
  1002: '触发限流，请稍后再试',
  1004: '账号鉴权失败，请检查 API Key',
  1008: '账号余额不足',
  1026: '内容涉及敏感信息',
  1039: '触发 TPM 限流',
  1042: '非法字符超过 10%',
  2013: '参数异常，请检查输入',
  2049: '无效的 API Key'
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    ..._MODEL_ADAPTERS,
    MODEL_CONFIGS,
    ERROR_CODES,
    validateGenerationParams: (modelId, params, opts = {}) =>
      _MODEL_ADAPTERS.validateGenerationParams(modelId, params, { ...opts, configs: opts.configs || MODEL_CONFIGS })
  };
}
