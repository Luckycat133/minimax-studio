// Controlled local multimodal workbench. This entry point never calls a provider.
import http from 'node:http';
import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  LOOPBACK_HTTP_OPTIONS,
  sendJson,
  isLoopbackHostValid,
  isSameLoopbackOrigin,
  readBoundedJson,
  hasDangerousKey,
  readSafeStaticFile,
  attachBadRequestHandler,
  listenLoopback,
  closeLoopback
} from './loopback-http.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const MAX_BODY = 8 * 1024 * 1024;
const MAX_OPERATIONS = 128;
const MIN_TTL = 30 * 60 * 1000;
const ID = '[0-9a-f]{32}';
const ASSETS = new Set([
  'index.html', 'dialogue.html', 'llms.txt', 'llms-full.txt',
  'css/dialogue.css', 'css/styles.css', 'css/components.css', 'css/themes.css',
  'js/polyfills.js', 'js/model-adapters.js', 'js/models.js', 'js/utils.js',
  'js/templates.js', 'js/api.js', 'js/backend-api.js', 'js/studio-operation-api.js', 'js/workbench-mode.js',
  'js/workbench-session.js', 'js/works-gallery.js', 'js/config-panel.js',
  'js/result-viewer.js', 'js/studio-runner.js', 'js/workbench-generation.js',
  'js/app.js', 'js/dialogue.mjs', 'js/dialogue-core.mjs', 'js/dialogue-state.mjs',
  'js/production-core.mjs', 'js/production-storage.mjs', 'js/production-queue.mjs',
]);
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
const inputField = Object.freeze({ chat: 'messages', image: 'prompt', video: 'prompt', speech: 'text', music: 'prompt', lyrics: 'prompt' });
const media = Object.freeze({
  image: ['preview.png', 'image/png'], video: ['preview.mp4', 'video/mp4'],
  speech: ['preview.wav', 'audio/wav'], music: ['preview.wav', 'audio/wav'],
});

const httpError = (status, message) => Object.assign(new Error(message), { status });
const fail = (res, status, error) => sendJson(res, status, { error });

function readJSON(req) {
  return readBoundedJson(req, {
    maxBytes: MAX_BODY,
    onUnsupportedMedia: () => httpError(415, 'Use uncompressed application/json.'),
    onTooLarge: () => httpError(413, 'Body too large.'),
    onInvalidJson: () => httpError(400, 'Invalid JSON.')
  });
}

function summarize(op, now) {
  if (op.status === 'pending' && now >= op.readyAt) op.status = 'completed';
  const state = { id: op.id, modality: op.modality, status: op.status };
  if (op.status !== 'completed') return state;
  const url = `/api/studio/operations/${op.id}/download`;
  const results = {
    image: { images: [url] }, video: { videoUrl: url }, speech: { audioUrl: url, extraInfo: { audio_format: 'wav' } },
    music: { audioUrl: url, extraInfo: { audio_format: 'wav' } }, chat: { content: '本地文本演示：未调用第三方模型。' },
    lyrics: { lyrics: '本地歌词演示：未调用第三方模型。', title: '本地演示' },
  };
  return { ...state, result: results[op.modality] };
}

export function createStudioServer({ now = Date.now, delayMs = 300, rootDir = ROOT } = {}) {
  let canonical = '', started = false;
  const operations = new Map();
  const validOrigin = req => isSameLoopbackOrigin(req, canonical, { checkSecFetchSite: true });
  const server = http.createServer(LOOPBACK_HTTP_OPTIONS, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', CSP);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    try {
      if (!isLoopbackHostValid(req, canonical) || (req.headers.origin !== undefined && !validOrigin(req))) return fail(res, 403, 'Forbidden origin or host.');
      const rawUrl = req.url;
      if (typeof rawUrl !== 'string' || !rawUrl.startsWith('/') || /[\\\u0000-\u001f]/.test(rawUrl) || rawUrl.includes('#')) return fail(res, 404, 'Not found.');
      const queryIdx = rawUrl.indexOf('?');
      const path = queryIdx < 0 ? rawUrl : rawUrl.slice(0, queryIdx);
      if (path.includes('%') || path.includes('..')) return fail(res, 404, 'Not found.');
      if (path === '/api/health' && req.method === 'GET') return sendJson(res, 200, { service: 'minimax-studio-local', status: 'ok', mode: 'fixture', version: 1 });
      if (path === '/api/studio/operations' && req.method === 'POST') {
        if (!validOrigin(req)) return fail(res, 403, 'Generation requires same-origin access.');
        const body = await readJSON(req);
        if (!body || typeof body !== 'object' || Array.isArray(body) || hasDangerousKey(body)) {
          return fail(res, 400, 'Invalid operation ID, modality, or input.');
        }
        const { id, modality, params } = body;
        if (params !== undefined && (!params || typeof params !== 'object' || Array.isArray(params) || hasDangerousKey(params))) {
          return fail(res, 400, 'Invalid operation ID, modality, or input.');
        }
        const key = typeof modality === 'string' && Object.hasOwn(inputField, modality) ? inputField[modality] : undefined;
        const value = key && params && !Array.isArray(params)
          ? (modality === 'lyrics' && params.mode === 'edit' ? params.lyrics || params[key] : params[key]) : undefined;
        if (typeof id !== 'string' || !new RegExp(`^${ID}$`).test(id) || typeof value !== 'string' || !value.trim() || value.length > 16000) {
          return fail(res, 400, 'Invalid operation ID, modality, or input.');
        }
        const current = now();
        for (const [expired, op] of operations) if (current >= op.expiresAt) operations.delete(expired);
        const hash = createHash('sha256').update(JSON.stringify([modality, params])).digest('hex');
        if (operations.has(id)) {
          const op = operations.get(id);
          return op.hash === hash ? sendJson(res, 200, summarize(op, current)) : fail(res, 409, 'Operation ID already exists.');
        }
        if (operations.size >= MAX_OPERATIONS) return fail(res, 429, 'Local operation limit reached; wait for expiration.');
        const op = { id, modality, hash, status: 'pending', readyAt: current + delayMs, expiresAt: current + MIN_TTL };
        operations.set(id, op);
        return sendJson(res, 202, summarize(op, current));
      }
      const match = new RegExp(`^/api/studio/operations/(${ID})(/download)?$`).exec(path);
      if (match) {
        const [, id, download] = match, op = operations.get(id), current = now();
        if (!op || current >= op.expiresAt) return fail(res, 404, 'Operation not found or expired; not recreated.');
        if (req.method === 'DELETE' && !download) {
          if (!validOrigin(req)) return fail(res, 403, 'Cancellation requires same-origin access.');
          if (summarize(op, current).status === 'pending') op.status = 'cancelled';
          return sendJson(res, 200, summarize(op, current));
        }
        if (req.method !== 'GET') return fail(res, 405, 'Method not allowed.');
        const data = summarize(op, current);
        if (!download) return sendJson(res, 200, data);
        if (data.status !== 'completed' || !Object.hasOwn(media, op.modality)) return fail(res, 409, 'Download is not available.');
        const [name, type] = media[op.modality];
        const fixturesRoot = await realpath(resolve(rootDir, 'server', 'fixtures'));
        const candidate = resolve(fixturesRoot, name);
        let resolved;
        try {
          resolved = await realpath(candidate);
        } catch (error) {
          if (error?.code === 'ENOENT') return fail(res, 404, 'Not found.');
          throw error;
        }
        if (resolved !== candidate || (!resolved.startsWith(fixturesRoot + sep) && resolved !== fixturesRoot)) {
          return fail(res, 404, 'Not found.');
        }
        const bytes = await readFile(resolved);
        res.writeHead(200, { 'Content-Type': type, 'Content-Length': bytes.length });
        return res.end(bytes);
      }
      if (queryIdx >= 0) return fail(res, 404, 'Not found.');
      if (!['GET', 'HEAD'].includes(req.method)) return fail(res, 405, 'Method not allowed.');
      if (path.includes('?') || path.includes('%') || path.includes('..')) return fail(res, 404, 'Not found.');
      const relative = path === '/' ? 'index.html' : path.slice(1);
      if (!ASSETS.has(relative)) return fail(res, 404, 'Not found.');
      const asset = await readSafeStaticFile(rootDir, relative, { rethrowUnexpected: true });
      if (!asset) return fail(res, 404, 'Not found.');
      const contentType = /^(?:text\/|application\/(?:javascript|json))/.test(asset.contentType)
        ? `${asset.contentType}; charset=utf-8`
        : asset.contentType;
      res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': asset.content.length });
      res.end(req.method === 'HEAD' ? undefined : asset.content);
    } catch (error) {
      if (res.headersSent) return res.destroy();
      fail(res, error.status || 500, error.status >= 400 && error.status < 500 ? error.message : 'Controlled local service failed.');
    }
  });
  attachBadRequestHandler(server);
  return {
    async start(port = 4174) {
      if (started) throw new Error('Invalid port or service already started.');
      started = true;
      try {
        const boundPort = await listenLoopback(server, port);
        canonical = `127.0.0.1:${boundPort}`;
        return `http://${canonical}`;
      } catch (error) {
        started = false;
        throw error;
      }
    },
    async close() { await closeLoopback(server, { closeIdle: true }); }
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = process.argv[2] === undefined ? 4174 : /^\d+$/.test(process.argv[2]) ? Number(process.argv[2]) : NaN;
  createStudioServer().start(port).then(origin => console.log(`Local studio: ${origin} (fixtures only; zero provider calls)`)).catch(() => {
    console.error('Could not start the loopback studio. Pass an available numeric port.'); process.exitCode = 1;
  });
}
