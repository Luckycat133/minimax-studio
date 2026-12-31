import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import puppeteer from 'puppeteer';
import { syntheticToneWav } from './fixtures/dialogue-browser-provider.mjs';

const root = new URL('../', import.meta.url);
const temporary = await mkdtemp(join(tmpdir(), 'minimax-legacy-browser-'));
const fixture = syntheticToneWav();
const fixtureKey = 'browser-fixture-key';
const audio = fixture.toString('hex');
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jrpQAAAAASUVORK5CYII=';
const report = { browser: null, checks: [], pageErrors: [], unexpectedRequests: [], passed: false };
const quota = { image: { used: 0, limit: 1 }, speech: { used: 0, limit: 1 }, music: { used: 0, limit: 1 } };
const works = [
  { id: 1, title: '历史语音', work_type: 'speech', result_data: audio, params: { audio_format: 'wav' } },
  { id: 2, title: '历史音乐', work_type: 'music', result_url: '/fixture.wav', params: { audio_format: 'wav' } },
  { id: 3, title: '损坏的音频', work_type: 'music', result_data: '0z', params: { audio_format: 'wav' } },
  { id: 4, title: 'Gallery cloud', work_type: 'image' },
  { id: 5, prompt: 'Gallery cloud music', work_type: 'music' },
  { id: 6, work_type: 'lyrics' }
];
const calls = [];
let health = 'html';
let directReply = 'hex';
let logoutGate = null, favoriteGate = null;
const service = { service: 'minimax-studio-backend', status: 'ok' };
const json = (res, body) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
const data = (res, value) => json(res, { success: true, data: value });
const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://127.0.0.1');
  calls.push({ method: req.method, pathname, authorization: req.headers.authorization });
  if (pathname === '/api/health') {
    if (health === 'html') return res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html>');
    if (health === 'other') return json(res, { service: 'unrelated-service', status: 'ok' });
    if (health === 'redirect') return res.writeHead(302, { Location: '/fixture-health' }).end();
    if (health === 'slow') return res.writeHead(200, { 'Content-Type': 'application/json' }).write('{"service":');
    return json(res, service);
  }
  if (pathname === '/fixture-health') return json(res, service);
  if (pathname === '/api/auth/login') {
    return data(res, { accessToken: 'fixture-login', refreshToken: 'fixture-refresh', user: { username: 'fixture' } });
  }
  if (pathname === '/api/auth/logout') {
    if (logoutGate) await logoutGate;
    return data(res, {});
  }
  if (pathname === '/api/generate/image') return data(res, {images:[png]});
  if (pathname === '/api/generate/quota') return data(res, quota);
  if (pathname === '/api/works') return data(res, { works });
  const work = works.find(item => pathname === `/api/works/${item.id}`);
  if (work && req.method === 'PUT') {
    let body = '';
    for await (const chunk of req) body += chunk;
    if (favoriteGate) await favoriteGate;
    Object.assign(work, JSON.parse(body));
    return data(res, work);
  }
  if (work && req.method === 'DELETE') {
    works.splice(works.indexOf(work), 1);
    return data(res, {});
  }
  if (work) return data(res, work);
  if (pathname === '/fixture.wav') return res.writeHead(200, { 'Content-Type': 'audio/wav' }).end(fixture);
  if (pathname === '/v1/slow') return res.writeHead(200, { 'Content-Type': 'application/json' }).write('{');
  if (pathname === '/v1/image_generation') {
    return json(res, { base_resp: { status_code: 0 }, data: { image_base64: [png] } });
  }
  if (pathname === '/v1/t2a_v2') {
    if (directReply === 'empty') return json(res, null);
    return json(res, {
      base_resp: { status_code: 0 },
      data: { audio: directReply === 'hex' ? audio : `http://127.0.0.1:${server.address().port}/fixture.wav` },
      extra_info: { audio_format: 'wav' }
    });
  }
  if (!/^\/(?:index\.html|(?:css|js)\/[a-z-]+\.(?:css|js))$/.test(pathname)) {
    return res.writeHead(404).end();
  }
  try {
    const asset = await readFile(new URL(pathname.slice(1), root));
    const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
    res.writeHead(200, { 'Content-Type': types[extname(pathname)] }).end(asset);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

async function newPage(browser, experiment = false) {
  const context = await browser.createBrowserContext({ downloadBehavior: { policy: 'allow', downloadPath: temporary } });
  const page = await context.newPage();
  page.on('pageerror', error => report.pageErrors.push(error.message));
  await page.setViewport({ width: 1440, height: 1000 });
  await page.setRequestInterception(true);
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.origin === base || ['data:', 'blob:'].includes(url.protocol)) return void request.continue();
    if (!['fonts.googleapis.com', 'fonts.gstatic.com'].includes(url.hostname)) report.unexpectedRequests.push(url.origin);
    return void request.abort();
  });
  await page.goto(`${base}/index.html${experiment ? '?mode=direct-experiment' : ''}`, { waitUntil: 'domcontentloaded' });
  return { context, page };
}

async function status(page, expected) {
  await page.waitForFunction(text => document.querySelector('#api-status').textContent.includes(text)
      && !document.querySelector('#generate-btn').disabled, { timeout: 6000 }, expected);
}

async function reloadWithoutStorage(page) {
  await page.evaluateOnNewDocument(() => {
    Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('Storage disabled for fixture', 'SecurityError'); }
    });
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  assert.deepEqual(report.pageErrors, []);
}

async function readyAudio(page, sourcePrefix) {
  await page.waitForFunction(prefix => {
    const player = document.querySelector('.audio-player');
    return player?.src.startsWith(prefix) && player.readyState >= 2 && player.duration === 1;
  }, { timeout: 8000 }, sourcePrefix);
  assert.equal(await page.$eval('.audio-player', el => el.error), null);
}

async function downloaded(path) {
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      return await readFile(path);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await delay(50);
    }
  }
  assert.fail('browser download did not complete');
}

function passed(check) {
  report.checks.push(check);
  console.log(`PASS ${check}`);
}

let browser;
try {
  browser = await puppeteer.launch({
    headless: true, executablePath: process.env.CHROME_PATH, userDataDir: join(temporary, 'profile'),
    args: ['--disable-background-networking', '--no-sandbox']
  });
  report.browser = await browser.version();
  let { context, page } = await newPage(browser,true);
  await status(page, '直连 · 未配置密钥');
  assert.equal(await page.$eval('#apikey-modal', el => el.classList.contains('open')), true);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'apikey-input');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'generate-btn');
  await page.click('#generate-btn');
  await page.type('#apikey-input', fixtureKey);
  await page.click('#apikey-form button[type=submit]');
  await status(page, '直连 · 本页已配置密钥');
  assert.equal(await page.$eval('#api-status .status-dot', el => el.classList.contains('connected')), false);
  assert.equal(await page.$eval('#my-works-btn', el => getComputedStyle(el).display), 'none');
  assert.equal(calls.filter(call => call.authorization).length, 0);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await status(page, '直连 · 未配置密钥');
  assert.equal(await page.evaluate(() => localStorage.getItem('minimax_api_key')), null);
  assert.equal(await page.$eval('#apikey-modal', el => el.classList.contains('open')), true);
  await reloadWithoutStorage(page);
  await status(page, '直连 · 未配置密钥');
  await page.type('#apikey-input', fixtureKey);
  await page.click('#apikey-form button[type=submit]');
  await status(page, '直连 · 本页已配置密钥');
  for (const model of ['chat', 'video']) {
    const button = `[data-model="${model}"]`;
    assert.equal(await page.$eval(button, el => el.disabled && el.textContent.includes('本地后台专用')), true);
    await page.$eval(button, el => el.click());
  }
  assert.equal(await page.$eval('.nav-item.active', el => el.dataset.model), 'image');
  passed('Explicit loopback experiment; key is memory-only across reload; Chat and video are disabled');

  await page.evaluate(url => api.setBaseUrl(url), base);
  await page.click('[data-model="speech"]');
  await page.type('[data-key="text"]', '合成测试');
  await page.click('#generate-btn');
  await readyAudio(page, 'blob:');
  const directBlobUrl = await page.$eval('.audio-player', el => el.src);
  await page.select('[data-key="output_format"]', 'url');
  await page.click('.audio-download');
  assert.deepEqual(await downloaded(join(temporary, 'minimax_speech.wav')), fixture);
  directReply = 'url';
  await page.click('#generate-btn');
  await readyAudio(page, `${base}/fixture.wav`);
  assert.equal(await page.$eval('.audio-download', el => el.textContent), '打开音频');
  assert.equal(await page.evaluate(async url => {
    try { await fetch(url); return false; } catch { return true; }
  }, directBlobUrl), true);
  assert.deepEqual(calls.filter(call => call.pathname === '/v1/t2a_v2').map(call => call.authorization), [
    `Bearer ${fixtureKey}`, `Bearer ${fixtureKey}`
  ]);
  passed('Direct speech plays synthetic WAV from hex and URL; native download matches original bytes; replaced blob is revoked');

  directReply = 'empty';
  await page.click('#generate-btn');
  await page.waitForSelector('.error-result');
  assert.match(await page.$eval('.error-result', el => el.textContent), /无效的响应数据/);
  assert.equal(await page.$('.audio-player'), null);
  const timeoutMessage = await page.evaluate(async () => {
    try {
      await api.request('/v1/slow', { text: 'fixture' }, { timeout: 400 });
      return '';
    } catch (error) { return error.message; }
  });
  assert.equal(timeoutMessage, '请求超时，生成结果未知');
  assert.equal(calls.filter(call => call.pathname === '/v1/slow').length, 1);
  passed('empty success is rejected and the response-body deadline aborts a partial POST without retrying');

  await page.click('[data-model="image"]');
  await page.type('[data-key="prompt"]', 'fixture image');
  await page.select('[data-key="response_format"]', 'base64');
  await page.click('#generate-btn');
  await page.waitForFunction(() => document.querySelector('.image-card img')?.naturalWidth === 1);
  passed('Direct audio and image generation work against loopback even when localStorage is denied');
  await context.close();

  for (const mode of ['other', 'redirect', 'slow']) {
    health = mode;
    ({ context, page } = await newPage(browser));
    await page.waitForFunction(() => document.querySelector('#api-status').textContent.includes('本地后台不可用'));
    assert.equal(await page.$eval('#generate-btn', el => el.disabled),true);
    assert.equal(await page.$eval('#apikey-modal', el => el.classList.contains('open')),false);
    await context.close();
  }
  assert.equal(calls.some(call => call.pathname === '/fixture-health'), false);
  passed('wrong JSON identity, redirects and incomplete health bodies fail closed');

  health = 'valid';
  ({ context, page } = await newPage(browser));
  await status(page, '后台模式 · 未登录');
  await page.type('#auth-email', 'fixture@example.invalid');
  await page.type('#auth-password', 'fixture-pass');
  await page.click('#auth-submit-btn');
  await status(page, '后台模式 · 已登录');
  for (const [id, prefix] of [[1, 'blob:'], [2, `${base}/fixture.wav`], [3, null]]) {
    await page.click('#user-menu-toggle');
    await page.waitForFunction(() => {
      const item = document.querySelector('#my-works-btn');
      const rect = item.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return hit && item.contains(hit);
    }, { timeout: 4000 });
    await page.click('#my-works-btn');
    assert.equal(await page.$eval('#works-modal', el => el.classList.contains('open')), true);
    const viewButton = `[data-id="${id}"] [data-work-action="view"]`;
    await page.waitForSelector(viewButton, { timeout: 5000 }).catch(async error => {
      error.message += ` — ${await page.$eval('#works-content', el => el.textContent.trim().slice(0, 160))}`;
      throw error;
    });
    await page.click(viewButton);
    if (prefix) await readyAudio(page, prefix);
    else {
      await page.waitForSelector('.error-result');
      assert.equal(await page.$('.audio-player'), null);
    }
  }
  assert.ok(calls.some(call => call.pathname === '/api/works/1' && call.authorization === 'Bearer fixture-login'));
  passed('identified backend routes to sign-in; historical WAV and URL audio open through My Works; invalid hex fails visibly');
  async function openGallery() {
    await page.click('#user-menu-toggle');
    await page.waitForFunction(() => {
      const item = document.querySelector('#my-works-btn');
      const rect = item.getBoundingClientRect();
      return item.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    });
    await page.click('#my-works-btn');
    await page.waitForSelector('#works-search');
  }
  const visibleWorkIds = () => page.$$eval('#works-list .work-item', items => items.map(item => Number(item.dataset.id)));
  async function searchGallery(query) {
    await page.click('#works-search');
    await page.$eval('#works-search', input => input.select());
    await page.keyboard.press('Backspace');
    await page.type('#works-search', query, { delay: 10 });
    assert.equal(await page.$eval('#works-search', input => input.value), query);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'works-search');
  }
  await openGallery();
  assert.deepEqual(await visibleWorkIds(), [1, 2, 3, 4, 5, 6]);
  await page.select('#works-type-filter', 'music');
  assert.equal(await page.$eval('#works-type-filter', input => input.value), 'music');
  assert.deepEqual(await visibleWorkIds(), [2, 3, 5]);
  await searchGallery('Gallery');
  assert.deepEqual(await visibleWorkIds(), [5]);
  await page.select('#works-type-filter', '');
  assert.deepEqual(await visibleWorkIds(), [4, 5]);
  await page.select('#works-type-filter', 'image');
  assert.deepEqual(await visibleWorkIds(), [4]);
  await searchGallery('no matching work');
  assert.deepEqual(await visibleWorkIds(), []);
  assert.match(await page.$eval('#works-list', element => element.textContent), /暂无作品/);
  await searchGallery('');
  assert.deepEqual(await visibleWorkIds(), [4]);
  await page.select('#works-type-filter', '');
  assert.deepEqual(await visibleWorkIds(), [1, 2, 3, 4, 5, 6]);
  assert.equal(await page.$eval('[data-id="6"] .work-title', element => element.textContent), '未命名');
  passed('Gallery combines type and query, keeps input focus through continuous typing and empty results, and restores unnamed works when cleared');

  await page.select('#works-type-filter', 'music');
  await searchGallery('gallery');
  await page.click('[data-id="5"] [data-work-action="favorite"]');
  await page.waitForSelector('[data-id="5"] .work-favorite-badge');
  assert.deepEqual(await visibleWorkIds(), [5]);
  assert.equal(await page.$eval('#works-type-filter', input => input.value), 'music');
  assert.equal(await page.$eval('#works-search', input => input.value), 'gallery');
  await page.click('[data-id="5"] [data-work-action="favorite"]');
  await page.waitForSelector('[data-id="5"] .work-favorite-badge', { hidden: true });
  page.once('dialog', dialog => dialog.accept());
  await page.click('[data-id="5"] [data-work-action="delete"]');
  await page.waitForSelector('[data-id="5"]', { hidden: true });
  assert.deepEqual(await visibleWorkIds(), []);
  assert.equal(await page.$eval('#works-type-filter', input => input.value), 'music');
  assert.equal(await page.$eval('#works-search', input => input.value), 'gallery');
  await searchGallery('');
  assert.deepEqual(await visibleWorkIds(), [2, 3]);
  await page.select('#works-type-filter', '');
  assert.deepEqual(await visibleWorkIds(), [1, 2, 3, 4, 6]);
  passed('Gallery favorite/unfavorite and confirmed delete preserve filters and retain unrelated source works');

  await page.select('#works-type-filter', 'music');
  await searchGallery('gallery');
  await page.click('#works-modal-close');
  works.push({ id: 7, title: 'Gallery refreshed', work_type: 'music' });
  await openGallery();
  assert.deepEqual(await visibleWorkIds(), [7]);
  assert.equal(await page.$eval('#works-type-filter', input => input.value), 'music');
  assert.equal(await page.$eval('#works-search', input => input.value), 'gallery');
  await page.click('#works-modal-close');
  works.splice(0);
  await openGallery();
  await searchGallery('');
  await page.select('#works-type-filter', '');
  assert.deepEqual(await visibleWorkIds(), []);
  assert.match(await page.$eval('#works-list', element => element.textContent), /暂无作品/);
  passed('Gallery reopening refreshes source works under the current filters and an empty collection retains usable controls');
  // Reproduce the logout-before-generation window with real loopback HTTP.
  // While logout hangs, the UI and its handler must reject new generation and
  // duplicate logout, even though the old credential has not cleared yet.
  await page.click('#works-modal-close');
  works.push({id:8,work_type:'speech',title:'OLD ACCOUNT AUDIO',result_data:audio,params:{audio_format:'wav'}});
  await openGallery();
  await page.click('[data-id="8"] [data-work-action="view"]');
  await readyAudio(page,'blob:');
  const oldUrl = await page.$eval('.audio-download',link=>link.href);
  await openGallery();
  let releaseFavorite;
  favoriteGate = new Promise(resolve=>{releaseFavorite=resolve;});
  // Observe the promise from the real gallery click, without substituting its behavior.
  await page.evaluate(()=>{
    const favorite=app.toggleFavorite.bind(app);
    app.toggleFavorite=(...args)=>(window.__oldFavorite=favorite(...args));
  });
  await page.click('[data-id="8"] [data-work-action="favorite"]');
  for(let i=0;i<100&&!calls.some(call=>call.pathname==='/api/works/8'&&call.method==='PUT');i++) await delay(10);
  assert.ok(calls.some(call=>call.pathname==='/api/works/8'&&call.method==='PUT'));
  await page.click('#works-modal-close');
  await page.type('[data-key="text"]','offline logout fixture');
  let releaseLogout;
  logoutGate = new Promise(resolve=>{releaseLogout=resolve;});
  const count = path => calls.filter(call=>call.pathname===path).length;
  const beforeLogout = count('/api/auth/logout');
  const beforeGeneration = count('/api/generate/speech');
  try {
    await page.click('#user-menu-toggle');
    await page.waitForFunction(() => {
      const item = document.querySelector('#logout-btn');
      const rect = item.getBoundingClientRect();
      return item.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    });
    await page.click('#logout-btn');
    for(let i=0;i<100&&count('/api/auth/logout')===beforeLogout;i++) await delay(10);
    assert.equal(count('/api/auth/logout'),beforeLogout+1);
    assert.equal(await page.$eval('#generate-btn',button=>button.disabled),true);
    await page.evaluate(() => Promise.all([app.handleGenerate(),app.handleLogout()]));
    assert.equal(count('/api/auth/logout'),beforeLogout+1);
    assert.equal(count('/api/generate/speech'),beforeGeneration);
    // Gallery operations cannot start on a departing account.
    const beforeWorks = count('/api/works/8');
    await page.evaluate(()=>Promise.all([app.viewWork('8'),app.deleteWork('8')]));
    assert.equal(count('/api/works/8'),beforeWorks);
  } finally {
    releaseLogout();
    logoutGate = null;
  }
  await page.waitForFunction(()=>document.querySelector('#auth-modal').classList.contains('open') &&
    !document.querySelector('#generate-btn').disabled);
  assert.equal(await page.evaluate(()=>app.user),null);
  assert.equal(await page.$eval('[data-key="text"]', input => input.value), '');
  assert.equal(await page.$eval('#user-name', el => el.textContent), '');
  passed('real delayed logout blocks duplicate logout and provider generation until sign-in is requested');
  assert.equal(await page.$eval('#works-content',el=>el.textContent),'');
  assert.equal(await page.$('.audio-download'),null);
  assert.equal(await page.evaluate(async url=>{
    try { await fetch(url); return false; } catch { return true; }
  },oldUrl),true);
  // The replacement account may have the same numeric work ID. Its fresh
  // list must not be painted by the old account's delayed favorite response.
  try {
    works.splice(0,works.length,{id:8,work_type:'speech',title:'NEW ACCOUNT AUDIO',is_favorite:false});
    await page.type('#auth-email','fixture@example.test');
    await page.type('#auth-password','fixture-password');
    await page.click('#auth-submit-btn');
    await status(page,'已登录');
    await openGallery();
    releaseFavorite();
    favoriteGate = null;
    await page.evaluate(()=>window.__oldFavorite);
    assert.deepEqual(await visibleWorkIds(),[8]);
    assert.equal(await page.$eval('[data-id="8"] .work-title',el=>el.textContent),'NEW ACCOUNT AUDIO');
    assert.equal(await page.$('[data-id="8"] .work-favorite-badge'),null);
  } finally {
    releaseFavorite();
    favoriteGate=null;
  }
  passed('account-switch gallery drops delayed writes, clears historical audio and revokes its Blob URL');
  await reloadWithoutStorage(page);
  await status(page, '后台模式 · 未登录');
  await page.type('#auth-email', 'fixture@example.invalid');
  await page.type('#auth-password', 'fixture-pass');
  await page.click('#auth-submit-btn');
  await status(page, '后台模式 · 已登录');
  assert.equal(await page.$eval('#auth-password', el => el.value), '');
  await openGallery();
  assert.deepEqual(await visibleWorkIds(), [8]);
  await page.click('#works-modal-close');
  await page.evaluate(() => app.handleLogout());
  await status(page, '后台模式 · 未登录');
  assert.equal(await page.evaluate(() => backendApi.isAuthenticated()), false);
  passed('denied browser storage permits an in-memory legacy session and local logout');
  assert.deepEqual(report.pageErrors, []);
  assert.deepEqual(report.unexpectedRequests, []);
  report.passed = true;
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await rm(temporary, { recursive: true, force: true });
  if (process.env.LEGACY_QA_REPORT) {
    await writeFile(process.env.LEGACY_QA_REPORT, JSON.stringify(report, null, 2) + '\n');
  }
}
