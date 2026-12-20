// Shared loopback-only HTTP security guards, bounded JSON reader, and symlink-safe static asset loader.
import { lstat, readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';

export const LOOPBACK_HTTP_OPTIONS = Object.freeze({
  maxHeaderSize: 8192,
  requestTimeout: 15000,
  headersTimeout: 10000,
  keepAliveTimeout: 1000
});

export function sendJson(res, status, body) {
  const encoded = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(encoded)
  });
  res.end(encoded);
}

export function hasUniqueHeader(req, headerName) {
  const target = headerName.toLowerCase();
  return req.rawHeaders.filter((value, index) => index % 2 === 0 && value.toLowerCase() === target).length === 1;
}

export function isLoopbackHostValid(req, canonical, { allowIpv4Mapped = false } = {}) {
  if (!hasUniqueHeader(req, 'host') || req.headers.host !== canonical) return false;
  return allowIpv4Mapped
    ? ['127.0.0.1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
    : req.socket.remoteAddress === '127.0.0.1';
}

export function isSameLoopbackOrigin(req, canonical, { checkSecFetchSite = true } = {}) {
  if (!hasUniqueHeader(req, 'origin') || req.headers.origin !== `http://${canonical}`) return false;
  if (checkSecFetchSite && req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') {
    return false;
  }
  return true;
}

export const DANGEROUS_KEYS = Object.freeze(['__proto__', 'constructor', 'prototype']);
const DANGEROUS_KEY_SET = new Set(DANGEROUS_KEYS);
const MAX_DANGEROUS_KEY_DEPTH = 32;

export function hasDangerousKey(value, ancestors = new Set(), depth = 0) {
  if (!value || typeof value !== 'object') return false;
  if (depth > MAX_DANGEROUS_KEY_DEPTH || ancestors.has(value)) return true;
  ancestors.add(value);
  try {
    if (Array.isArray(value)) return value.some(item => hasDangerousKey(item, ancestors, depth + 1));
    for (const key of Object.getOwnPropertyNames(value)) {
      if (DANGEROUS_KEY_SET.has(key) || hasDangerousKey(value[key], ancestors, depth + 1)) return true;
    }
    return false;
  } finally {
    ancestors.delete(value);
  }
}

export async function readBoundedJson(req, { maxBytes, onUnsupportedMedia, onTooLarge, onInvalidJson }) {
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] || '') || req.headers['content-encoding']) {
    throw onUnsupportedMedia();
  }
  const hasTransferEncoding = req.headers['transfer-encoding'] !== undefined;
  const contentLengthRaw = req.headers['content-length'];
  let expectedLength = null;
  if (contentLengthRaw !== undefined) {
    if (hasTransferEncoding || !hasUniqueHeader(req, 'content-length')) throw onInvalidJson();
    const trimmed = String(contentLengthRaw).trim();
    if (!/^\d+$/.test(trimmed)) throw onInvalidJson();
    const length = Number(trimmed);
    if (!Number.isSafeInteger(length)) throw onTooLarge();
    if (length > maxBytes) throw onTooLarge();
    expectedLength = length;
  }
  const parts = [];
  let size = 0;
  let oversized = false;
  for await (const part of req) {
    size += part.length;
    if (size > maxBytes) {
      oversized = true;
      if (size > maxBytes + 65536) throw onTooLarge();
      continue;
    }
    parts.push(part);
  }
  if (oversized) throw onTooLarge();
  if (expectedLength !== null && size !== expectedLength) throw onInvalidJson();
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts, size)));
  } catch {
    throw onInvalidJson();
  }
}

export function staticMimeType(relative) {
  if (relative.endsWith('.html')) return 'text/html';
  if (relative.endsWith('.css')) return 'text/css';
  if (relative.endsWith('.txt')) return 'text/plain';
  if (relative.endsWith('.json')) return 'application/json';
  if (relative.endsWith('.wav')) return 'audio/wav';
  if (relative.endsWith('.png')) return 'image/png';
  if (relative.endsWith('.mp4')) return 'video/mp4';
  return 'application/javascript';
}

export async function readSafeStaticFile(rootDir, relative, { maxBytes = Infinity, rethrowUnexpected = false } = {}) {
  try {
    const segments = String(relative).split('/');
    if (!segments.length || segments.some(seg => !seg || seg === '.' || seg === '..')) return null;
    const base = await realpath(rootDir);
    const candidate = join(base, relative);
    const resolved = await realpath(candidate);
    const stats = await lstat(candidate);
    if (resolved !== candidate || !stats.isFile() || stats.isSymbolicLink() || stats.size > maxBytes) {
      return null;
    }
    const content = await readFile(resolved);
    return { content, contentType: staticMimeType(relative) };
  } catch (error) {
    if (rethrowUnexpected && error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    return null;
  }
}

export function attachBadRequestHandler(server) {
  server.on('clientError', (_error, socket) => {
    if (!socket || socket.destroyed) return;
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  });
}

export async function listenLoopback(server, port) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('Invalid port or service already started.');
  }
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  return server.address().port;
}

export async function closeLoopback(server, { closeIdle = false } = {}) {
  if (!server.listening) return;
  await new Promise((resolve, reject) => {
    server.close(error => (error ? reject(error) : resolve()));
    if (closeIdle) server.closeIdleConnections?.();
  });
}
