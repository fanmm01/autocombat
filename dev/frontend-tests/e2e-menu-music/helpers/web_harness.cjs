const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { createRequire } = require('node:module');

const REPO_ROOT = path.resolve(__dirname, '../../../..');
const requireFrontend = createRequire(path.join(REPO_ROOT, 'frontend/package.json'));
const { chromium } = requireFrontend('playwright');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function httpGetStatus(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      res.resume();
      resolve(res.statusCode || 0);
    });
    req.on('error', () => resolve(0));
    req.setTimeout(1500, () => {
      req.destroy();
      resolve(0);
    });
  });
}

async function startFlaskServer({ repoRoot = REPO_ROOT, runtimeDir } = {}) {
  if (process.env.UI_BASE_URL) {
    return {
      baseUrl: process.env.UI_BASE_URL.replace(/\/$/, ''),
      owned: false,
      stop: async () => {},
    };
  }

  const ownedRuntime = !runtimeDir;
  const tmpRoot = process.env.E2E_TEMP_DIR
    ? path.resolve(process.env.E2E_TEMP_DIR)
    : path.join(repoRoot, '.tmpwork');
  fs.mkdirSync(tmpRoot, { recursive: true });
  const effectiveRuntimeDir =
    runtimeDir ||
    fs.mkdtempSync(path.join(tmpRoot, 'e2e-runtime-'));
  fs.mkdirSync(effectiveRuntimeDir, { recursive: true });

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const pyCode = `from battle_http_server import app; app.run(host="127.0.0.1", port=${port}, threaded=True, use_reloader=False)`;
  const pythonExe = process.env.PYTHON || 'python';
  const env = {
    ...process.env,
    PYTHONPATH: path.join(repoRoot, 'backend'),
    PYTHONIOENCODING: 'utf-8',
    AUTOCOMBAT_RUNTIME_DIR: effectiveRuntimeDir,
    AUTOCOMBAT_NO_FILE_LOG: '1',
    AUTOCOMBAT_PRIMARY_ADMIN_USERNAME: 'test_operator',
    AUTOCOMBAT_PRIMARY_ADMIN_PASSWORD: 'isolated-test-password',
    AUTOCOMBAT_PLUGIN_API_TOKEN: 'isolated-plugin-test-token',
    UI_ADMIN_USERNAME: 'test_operator',
    UI_ADMIN_PASSWORD: 'isolated-test-password',
  };

  let stderrBuf = '';
  const child = spawn(pythonExe, ['-c', pyCode], {
    cwd: repoRoot,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr.on('data', (chunk) => {
    stderrBuf += chunk.toString();
    if (stderrBuf.length > 8192) stderrBuf = stderrBuf.slice(-8192);
  });

  let ready = false;
  for (let i = 0; i < 150; i++) {
    if (child.exitCode !== null) {
      throw new Error(
        `Flask server exited prematurely with code ${child.exitCode}: ${stderrBuf}`
      );
    }
    const status = await httpGetStatus(`${baseUrl}/api/pvp/ping`);
    if (status === 200) {
      ready = true;
      break;
    }
    await new Promise((r) => setTimeout(r, 200));
  }

  if (!ready) {
    child.kill('SIGKILL');
    throw new Error(`Flask server failed to become ready at ${baseUrl}: ${stderrBuf}`);
  }

  return {
    baseUrl,
    owned: true,
    stop: async () => {
      if (child.exitCode === null) {
        if (process.platform === 'win32' && child.pid) {
          try {
            spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
          } catch {
            /* ignore */
          }
        } else {
          try {
            child.kill('SIGTERM');
          } catch {
            /* ignore */
          }
        }
        await new Promise((resolve) => {
          const timer = setTimeout(() => {
            try {
              child.kill('SIGKILL');
            } catch {
              /* ignore */
            }
            resolve();
          }, 3000);
          child.once('exit', () => {
            clearTimeout(timer);
            resolve();
          });
          if (child.exitCode !== null) {
            clearTimeout(timer);
            resolve();
          }
        });
        await new Promise((r) => setTimeout(r, 150));
      }
      if (ownedRuntime) {
        try {
          fs.rmSync(effectiveRuntimeDir, {
            recursive: true,
            force: true,
            maxRetries: 6,
            retryDelay: 150,
          });
        } catch {
          /* Ignore transient Windows file lock on temp runtime dir */
        }
      }
    },
  };
}

async function startMockHttpServer(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    stop: async () => {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

async function launchBrowser({ headless = true } = {}) {
  return chromium.launch({
    channel: process.env.UI_BROWSER_CHANNEL || 'msedge',
    headless,
  });
}

function classifyMagic(buf, url) {
  if (!buf || buf.length === 0) return 'empty';
  const ascii4 = buf.subarray(0, 4).toString('ascii');
  if (ascii4 === 'RIFF') return 'wav';
  if (buf.subarray(0, 3).toString('ascii') === 'ID3') return 'mp3-id3';
  if (buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return 'mp3-sync';
  const trimmed = buf.toString('utf8').trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      JSON.parse(trimmed);
      return 'json';
    } catch {
      /* not valid json */
    }
  }
  if (trimmed.startsWith('<') || url.endsWith('.html')) return 'html';
  return `unknown:${buf.subarray(0, 4).toString('hex')}`;
}

const PORTRAIT_PATH_RE = /\/ui\/portraits\/.+\.(webp|png|jpg|jpeg|svg)(\?|$)/i;

function isOptionalPortrait404(errRec) {
  return Boolean(errRec && errRec.status === 404 && PORTRAIT_PATH_RE.test(String(errRec.url || '')));
}

async function installAudioSpy(page) {
  const collector = {
    pageErrors: [],
    consoleErrors: [],
    consoleErrorEntries: [],
    audioResponses: [],
    failedRequests: [],
    allHttpErrors: [],
    httpErrors: [],
    pendingAudioPromises: [],
  };

  page.on('pageerror', (err) => {
    collector.pageErrors.push(err?.message || String(err));
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      const url = msg.location()?.url || '';
      collector.consoleErrors.push(text);
      collector.consoleErrorEntries.push({ text, url });
    }
  });
  page.on('requestfailed', (req) => {
    const url = req.url();
    if (url.includes('autochess-audio')) {
      const failure = req.failure()?.errorText || 'failed';
      // Media elements routinely abort in-flight range fetches when switching tracks or seeking.
      if (failure === 'net::ERR_ABORTED' && req.resourceType() === 'media') {
        return;
      }
      collector.failedRequests.push({
        url,
        failure,
      });
    }
  });
  page.on('response', (res) => {
    const url = res.url();
    const status = res.status();
    if (status >= 400) {
      const errRec = { url, status };
      collector.allHttpErrors.push(errRec);
      if (!isOptionalPortrait404(errRec)) {
        collector.httpErrors.push(errRec);
      }
    }
    if (!url.includes('autochess-audio')) return;
    const headers = res.headers();
    const contentType = headers['content-type'] || '';
    const contentRange = headers['content-range'] || '';
    const p = (async () => {
      let byteLength = 0;
      let magic = 'unread';
      let bodyAborted = false;
      try {
        const body = await res.body();
        byteLength = body.length;
        magic = classifyMagic(body, url);
      } catch {
        byteLength = Number(headers['content-length'] || 0);
        if (status === 206) {
          bodyAborted = true;
          magic = 'aborted-range';
        }
      }
      collector.audioResponses.push({
        url,
        status,
        contentType,
        contentRange,
        byteLength,
        magic,
        bodyAborted,
        isHtmlFallback:
          contentType.toLowerCase().includes('text/html') || magic === 'html',
      });
    })();
    collector.pendingAudioPromises.push(p);
  });

  await page.addInitScript(() => {
    window.__audioEvents = [];
    window.__audioElements = [];
    let nextId = 1;
    const elementIds = new WeakMap();

    const ensureTracked = (el) => {
      if (!el || typeof el !== 'object') return 0;
      let id = elementIds.get(el);
      if (!id) {
        id = nextId++;
        elementIds.set(el, id);
        window.__audioElements.push(el);
      }
      return id;
    };

    const record = (op, el, extra) => {
      const id = ensureTracked(el);
      window.__audioEvents.push({
        op,
        id,
        src: el?.getAttribute?.('src') || el?.src || '',
        currentSrc: el?.currentSrc || el?.src || '',
        volume: typeof el?.volume === 'number' ? el.volume : null,
        loop: Boolean(el?.loop),
        muted: Boolean(el?.muted),
        paused: Boolean(el?.paused),
        readyState: typeof el?.readyState === 'number' ? el.readyState : 0,
        ts: Date.now(),
        ...(extra || {}),
      });
    };

    const OrigAudio = window.Audio;
    window.Audio = function SpyAudio(src) {
      const el = src !== undefined ? new OrigAudio(src) : new OrigAudio();
      record('construct', el, { argSrc: src || '' });
      return el;
    };
    window.Audio.prototype = OrigAudio.prototype;

    const origPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function spyPlay() {
      record('play', this);
      try {
        const res = origPlay.apply(this, arguments);
        if (res && typeof res.catch === 'function') {
          return res.catch((err) => {
            record('play_rejected', this, { error: err?.name || String(err) });
            throw err;
          });
        }
        return res;
      } catch (err) {
        record('play_threw', this, { error: err?.name || String(err) });
        throw err;
      }
    };

    const origPause = HTMLMediaElement.prototype.pause;
    HTMLMediaElement.prototype.pause = function spyPause() {
      record('pause', this);
      return origPause.apply(this, arguments);
    };

    const origLoad = HTMLMediaElement.prototype.load;
    HTMLMediaElement.prototype.load = function spyLoad() {
      record('load', this);
      return origLoad.apply(this, arguments);
    };

    try {
      const volDesc = Object.getOwnPropertyDescriptor(
        HTMLMediaElement.prototype,
        'volume'
      );
      if (volDesc && volDesc.configurable && volDesc.set && volDesc.get) {
        Object.defineProperty(HTMLMediaElement.prototype, 'volume', {
          configurable: true,
          enumerable: volDesc.enumerable,
          get() {
            return volDesc.get.call(this);
          },
          set(val) {
            volDesc.set.call(this, val);
            record('volume', this, { volume: val });
          },
        });
      }
    } catch {
      /* Ignore non-configurable environments */
    }
  });

  return collector;
}

function validateAudioResponseRecord(rec) {
  const errors = [];
  const allowedStatus = rec.status === 200 || rec.status === 206 || rec.status === 304;
  if (!allowedStatus) {
    errors.push(`Audio HTTP ${rec.status} for ${rec.url}`);
  }
  if (rec.isHtmlFallback) {
    errors.push(`SPA text/html fallback detected for ${rec.url} (contentType=${rec.contentType}, magic=${rec.magic})`);
  }
  if (rec.status === 304) {
    return errors;
  }
  if (rec.status === 206 && rec.magic === 'aborted-range') {
    return errors;
  }
  if (rec.byteLength <= 0) {
    errors.push(`Empty audio body for ${rec.url}`);
  }
  const isInitialSlice = rec.status === 200 || !rec.contentRange || /^bytes\s+0-/i.test(rec.contentRange);
  const cleanUrl = rec.url.split('?')[0].toLowerCase();
  if (isInitialSlice) {
    if (cleanUrl.endsWith('.wav') && rec.magic !== 'wav') {
      errors.push(`Expected RIFF WAV magic for ${rec.url}, got ${rec.magic}`);
    }
    if (cleanUrl.endsWith('.mp3') && rec.magic !== 'mp3-id3' && rec.magic !== 'mp3-sync') {
      errors.push(`Expected MP3 ID3/sync magic for ${rec.url}, got ${rec.magic}`);
    }
    if (cleanUrl.endsWith('.json') && rec.magic !== 'json') {
      errors.push(`Expected valid JSON for ${rec.url}, got ${rec.magic}`);
    }
  }
  return errors;
}

async function waitForAudioSpyIdle(collector) {
  if (!collector || !Array.isArray(collector.pendingAudioPromises)) return;
  while (collector.pendingAudioPromises.length > 0) {
    const batch = collector.pendingAudioPromises.splice(0, collector.pendingAudioPromises.length);
    await Promise.allSettled(batch);
  }
}

function assertCleanRuntime(collector, { allowConsoleAudioErrors = false } = {}) {
  assert.deepEqual(
    collector.pageErrors,
    [],
    `Unexpected pageerror(s): ${JSON.stringify(collector.pageErrors)}`
  );
  const httpErrors = Array.isArray(collector.httpErrors) ? collector.httpErrors : [];
  assert.deepEqual(
    httpErrors,
    [],
    `Unexpected HTTP error(s): ${JSON.stringify(httpErrors)}`
  );
  const allHttpErrors = Array.isArray(collector.allHttpErrors) ? collector.allHttpErrors : [];
  const onlyPortrait404s = allHttpErrors.some(isOptionalPortrait404) && httpErrors.length === 0;
  let entries = Array.isArray(collector.consoleErrorEntries)
    ? collector.consoleErrorEntries
    : (collector.consoleErrors || []).map((text) => ({ text, url: '' }));
  if (allowConsoleAudioErrors) {
    entries = entries.filter((e) => !e.text.includes('autochess-audio'));
  }
  if (onlyPortrait404s) {
    entries = entries.filter((e) => {
      if (!/Failed to load resource: the server responded with a status of 404/i.test(e.text)) {
        return true;
      }
      if (e.url && PORTRAIT_PATH_RE.test(e.url)) {
        return false;
      }
      // Chromium may report empty location().url or the document URL for failed <img> subresources;
      // only suppress when all HTTP >=400s were optional portrait 404s and location isn't another asset URL.
      if (!e.url || (!/\.(wav|mp3|ogg|flac|json|js|css)(\?|$)/i.test(e.url) && !e.url.includes('autochess-audio'))) {
        return false;
      }
      return true;
    });
  }
  const consoleErrors = entries.map((e) => e.text);
  assert.deepEqual(
    consoleErrors,
    [],
    `Unexpected console error(s): ${JSON.stringify(consoleErrors)}`
  );
  assert.deepEqual(
    collector.failedRequests,
    [],
    `Failed audio requests: ${JSON.stringify(collector.failedRequests)}`
  );
  const badAudio = [];
  for (const rec of collector.audioResponses) {
    badAudio.push(...validateAudioResponseRecord(rec));
  }
  assert.deepEqual(badAudio, [], `Invalid audio responses: ${JSON.stringify(badAudio)}`);
}

async function ensurePrepReadyForCombat(page) {
  const augCard = page.locator('.ac-aug-card').first();
  if (await augCard.isVisible().catch(() => false)) {
    await augCard.click();
    await page.waitForTimeout(200);
  }
  const startBtn = page.getByRole('button', { name: /开始战斗|准备开战|开战/ }).first();
  if (await startBtn.isDisabled().catch(() => false)) {
    const shopCard = page.locator('button.ac-shop-card:not([disabled])').first();
    if (await shopCard.isVisible().catch(() => false)) {
      await shopCard.click();
      await page.waitForTimeout(250);
    }
  }
  return startBtn;
}

module.exports = {
  REPO_ROOT,
  launchBrowser,
  startFlaskServer,
  startMockHttpServer,
  installAudioSpy,
  waitForAudioSpyIdle,
  validateAudioResponseRecord,
  assertCleanRuntime,
  classifyMagic,
  ensurePrepReadyForCombat,
};
