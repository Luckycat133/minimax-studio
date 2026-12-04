// Pure helpers for Legacy My Works filtering, persistence payloads, and multimodal result normalization.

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

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    filterWorksCollection,
    applyWorkFavorite,
    removeWorkById,
    buildSavedWorkPayload,
    parseStoredWorkPayload,
    normalizeImageSources,
    resolveAudioPlayback,
    validateLyricsPayload
  };
}
