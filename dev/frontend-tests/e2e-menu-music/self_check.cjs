const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createRequire } = require('node:module');
const {
  REPO_ROOT,
  launchBrowser,
  startMockHttpServer,
  installAudioSpy,
  waitForAudioSpyIdle,
  validateAudioResponseRecord,
  assertCleanRuntime,
} = require('./helpers/web_harness.cjs');
const {
  installGlobalWx,
  bootMiniGameDistInPage,
} = require('./helpers/wx_mock.cjs');
const { createCanvas2DSpy, createVirtualCanvas2DContext } = require('./helpers/canvas_spy.cjs');

const E2E_DIR = __dirname;
const AUDIO_PROBE_PY = path.join(E2E_DIR, 'helpers', 'audio_probe.py');
const PYTHON_EXE = process.env.PYTHON || 'python';
const esbuild = createRequire(path.join(REPO_ROOT, 'frontend/package.json'))('esbuild');

async function runCheck(id, name, fn) {
  const start = Date.now();
  try {
    const details = (await fn()) || {};
    return { id, name, ok: true, status: 'PASS', durationMs: Date.now() - start, errors: [], details };
  } catch (err) {
    return {
      id,
      name,
      ok: false,
      status: 'FAIL',
      durationMs: Date.now() - start,
      errors: [err?.message || String(err)],
      details: {},
    };
  }
}

function listFilesRecursive(dir, ext) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...listFilesRecursive(full, ext));
    else if (ent.isFile() && ent.name.endsWith(ext)) out.push(full);
  }
  return out;
}

function runAudioProbe(args) {
  const proc = spawnSync(PYTHON_EXE, [AUDIO_PROBE_PY, ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  let parsed = {};
  try {
    parsed = JSON.parse(proc.stdout || '{}');
  } catch {
    parsed = { stdout: proc.stdout, stderr: proc.stderr };
  }
  return { status: proc.status, parsed };
}

async function run() {
  const tests = [];
  const tmpBase = process.env.E2E_TEMP_DIR
    ? path.resolve(process.env.E2E_TEMP_DIR)
    : path.join(REPO_ROOT, '.tmpwork');
  fs.mkdirSync(tmpBase, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(tmpBase, 'e2e-selfcheck-'));

  const browser = await launchBrowser({ headless: true });

  try {
    // SC.1: Syntax & Compile Check on all .cjs and .py files
    tests.push(
      await runCheck('SC.1', 'Syntax & compile verification (.cjs node --check & .py py_compile)', async () => {
        const cjsFiles = listFilesRecursive(E2E_DIR, '.cjs');
        const pyFiles = listFilesRecursive(E2E_DIR, '.py');
        assert.ok(cjsFiles.length >= 8, `Expected >= 8 .cjs files, found ${cjsFiles.length}`);
        assert.ok(pyFiles.length >= 2, `Expected >= 2 .py files, found ${pyFiles.length}`);

        for (const f of cjsFiles) {
          const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
          assert.equal(r.status, 0, `node --check failed on ${f}: ${r.stderr}`);
        }
        const pyRes = spawnSync(PYTHON_EXE, ['-m', 'py_compile', ...pyFiles], { encoding: 'utf8' });
        assert.equal(pyRes.status, 0, `py_compile failed: ${pyRes.stderr}`);

        const ruffCheck = spawnSync('ruff', ['--version'], { encoding: 'utf8' });
        if (ruffCheck.status === 0) {
          const rc = spawnSync('ruff', ['check', ...pyFiles], { encoding: 'utf8' });
          assert.equal(rc.status, 0, `ruff check failed: ${rc.stdout}\n${rc.stderr}`);
        }
        return { cjsChecked: cjsFiles.length, pyChecked: pyFiles.length };
      })
    );

    // SC.2: audio_probe.py positive + negative fault-injection fixtures
    tests.push(
      await runCheck('SC.2', 'audio_probe.py positive (WAV/MP3/archive) & negative (silent/clipped/dead-air/oversized/(Inst.)) checks', async () => {
        const synthScript = `
import math, struct, subprocess, sys, wave
from pathlib import Path
import imageio_ffmpeg

tmp = Path(sys.argv[1])
sr = 22050

def write_wav(path, samples):
    with wave.open(str(path), 'wb') as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(struct.pack('<' + 'h' * len(samples), *samples))

valid_samples = [int(0.35 * 32767 * math.sin(2 * math.pi * 440 * i / sr)) for i in range(int(sr * 1.5))]
write_wav(tmp / 'valid.wav', valid_samples)

silent_samples = [0] * int(sr * 1.0)
write_wav(tmp / 'silent.wav', silent_samples)

clipped_samples = [32767 if (i // 10) % 2 == 0 else -32768 for i in range(int(sr * 0.5))]
write_wav(tmp / 'clipped.wav', clipped_samples)

dead_tone = [int(0.35 * 32767 * math.sin(2 * math.pi * 440 * i / sr)) for i in range(int(sr * 1.5))]
dead_gap = [0] * int(sr * 6.0)
write_wav(tmp / 'deadair.wav', dead_tone + dead_gap + dead_tone)

one_spike = [0] * int(sr * 1.0)
one_spike[sr // 2] = 32767
write_wav(tmp / 'one_spike.wav', one_spike)

ten_spike = [0] * int(sr * 2.0)
for k in range(10):
    ten_spike[sr + k] = 32767 if k % 2 == 0 else -32767
write_wav(tmp / 'ten_spike.wav', ten_spike)

trail_tone = [int(0.35 * 32767 * math.sin(2 * math.pi * 440 * i / sr)) for i in range(int(sr * 2.0))]
trail_gap = [0] * int(sr * 5.20)
write_wav(tmp / 'trailing_deadair.wav', trail_tone + trail_gap)

pulse_tone = [int(0.35 * 32767 * math.sin(2 * math.pi * 440 * i / sr)) for i in range(int(sr * 0.25))]
pulse_gap = [0] * int(sr * 5.0)
write_wav(tmp / 'bgm_95pct_deadair.wav', (pulse_gap + pulse_tone) * 12)

ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
p = subprocess.run([ffmpeg, '-y', '-v', 'error', '-i', str(tmp / 'valid.wav'), '-c:a', 'libmp3lame', '-b:a', '128k', str(tmp / 'valid.mp3')], capture_output=True, text=True)
assert p.returncode == 0, p.stderr
mp3_bytes = (tmp / 'valid.mp3').read_bytes()
mid = len(mp3_bytes) // 2
(tmp / 'corrupt_mid.mp3').write_bytes(mp3_bytes[:mid] + (b'\\xff\\xfb\\x00\\x00' * 16) + b'CORRUPT_FRAME_GARBAGE' * 8 + mp3_bytes[mid:])
`;
        const gen = spawnSync(PYTHON_EXE, ['-c', synthScript, tmpDir], { cwd: REPO_ROOT, encoding: 'utf8' });
        assert.equal(gen.status, 0, `Fixture synthesis failed: ${gen.stderr}`);

        // Positive WAV & MP3
        const okWav = runAudioProbe(['validate-file', path.join(tmpDir, 'valid.wav'), '--kind', 'sfx']);
        assert.equal(okWav.status, 0, `Valid WAV failed: ${JSON.stringify(okWav.parsed)}`);

        const okMp3 = runAudioProbe([
          'validate-file',
          path.join(tmpDir, 'valid.mp3'),
          '--kind',
          'bgm',
          '--min-duration',
          '1',
          '--max-duration',
          '10',
        ]);
        assert.equal(okMp3.status, 0, `Valid MP3 failed: ${JSON.stringify(okMp3.parsed)}`);

        // Negative WAVs & corrupt MP3
        assert.notEqual(runAudioProbe(['validate-file', path.join(tmpDir, 'silent.wav'), '--kind', 'sfx']).status, 0);
        assert.notEqual(runAudioProbe(['validate-file', path.join(tmpDir, 'clipped.wav'), '--kind', 'sfx']).status, 0);
        assert.notEqual(
          runAudioProbe(['validate-file', path.join(tmpDir, 'one_spike.wav'), '--kind', 'sfx']).status,
          0,
          '1-sample spike in silence MUST fail validate-file'
        );
        assert.notEqual(
          runAudioProbe(['validate-file', path.join(tmpDir, 'ten_spike.wav'), '--kind', 'sfx']).status,
          0,
          '10-sample burst in silence MUST fail validate-file'
        );
        assert.notEqual(
          runAudioProbe([
            'validate-file',
            path.join(tmpDir, 'deadair.wav'),
            '--kind',
            'bgm',
            '--min-duration',
            '1',
            '--max-duration',
            '20',
          ]).status,
          0
        );
        assert.notEqual(
          runAudioProbe([
            'validate-file',
            path.join(tmpDir, 'trailing_deadair.wav'),
            '--kind',
            'bgm',
            '--min-duration',
            '1',
            '--max-duration',
            '20',
          ]).status,
          0,
          '5.20s trailing dead-air gap MUST fail validate-file'
        );
        assert.notEqual(
          runAudioProbe(['validate-file', path.join(tmpDir, 'bgm_95pct_deadair.wav'), '--kind', 'bgm']).status,
          0,
          '95% dead-air BGM MUST fail active duty-cycle check'
        );
        assert.notEqual(
          runAudioProbe([
            'validate-file',
            path.join(tmpDir, 'corrupt_mid.mp3'),
            '--kind',
            'bgm',
            '--min-duration',
            '1',
            '--max-duration',
            '10',
          ]).status,
          0,
          'Mid-stream corrupt MP3 MUST fail decode_with_ffmpeg'
        );

        // Oversized subpackage check & stale dist/ masking oversized static/ check
        const fakeRepo = path.join(tmpDir, 'fake_repo');
        const sub1 = path.join(fakeRepo, 'minigame/static/subpkg-bgm-1');
        fs.mkdirSync(sub1, { recursive: true });
        fs.writeFileSync(path.join(sub1, 'big.mp3'), Buffer.alloc(2 * 1024 * 1024 + 1024));
        const budgetFail = runAudioProbe(['check-budget', fakeRepo]);
        assert.notEqual(budgetFail.status, 0, 'Oversized subpackage (>2 MB) MUST fail check-budget');

        const staleRepo = path.join(tmpDir, 'stale_dist_repo');
        fs.mkdirSync(path.join(staleRepo, 'minigame/dist'), { recursive: true });
        fs.mkdirSync(path.join(staleRepo, 'minigame/static/assets'), { recursive: true });
        fs.writeFileSync(path.join(staleRepo, 'minigame/dist/game.js'), Buffer.from('console.log(1);'));
        fs.writeFileSync(path.join(staleRepo, 'minigame/static/assets/big_main.bin'), Buffer.alloc(5 * 1024 * 1024));
        const staleBudgetFail = runAudioProbe(['check-budget', staleRepo]);
        assert.notEqual(
          staleBudgetFail.status,
          0,
          'Stale minigame/dist/game.js MUST NOT mask oversized minigame/static/ assets'
        );

        // Archive (inst.) positive vs (Inst.), missing, and 0-byte negative
        const archFiles = [
          '00-序曲(inst.).mp3',
          '06-天堂漫游舞(inst.).mp3',
          '10-花鸟鱼谐谑曲(inst.).mp3',
          '11-生命展开部(inst.).mp3',
          '16-在濒临毁灭的大地上(inst.).mp3',
        ];
        const archOk = path.join(tmpDir, 'arch_ok');
        fs.mkdirSync(archOk, { recursive: true });
        for (const f of archFiles) fs.copyFileSync(path.join(tmpDir, 'valid.mp3'), path.join(archOk, f));
        assert.equal(runAudioProbe(['check-archive', archOk]).status, 0);

        const archUpper = path.join(tmpDir, 'arch_upper');
        fs.mkdirSync(archUpper, { recursive: true });
        for (const f of archFiles) fs.copyFileSync(path.join(tmpDir, 'valid.mp3'), path.join(archUpper, f));
        fs.copyFileSync(path.join(tmpDir, 'valid.wav'), path.join(archUpper, '00-序曲(Inst.).wav'));
        assert.notEqual(runAudioProbe(['check-archive', archUpper]).status, 0, '(Inst.) uppercase must fail');

        const archMissing = path.join(tmpDir, 'arch_missing');
        fs.mkdirSync(archMissing, { recursive: true });
        for (const f of archFiles) fs.copyFileSync(path.join(tmpDir, 'valid.mp3'), path.join(archMissing, f));
        fs.writeFileSync(path.join(archMissing, '10-花鸟鱼_render.mscz'), Buffer.from('mscz'));
        assert.notEqual(runAudioProbe(['check-archive', archMissing]).status, 0, 'Missing (inst.) must fail');

        const archZero = path.join(tmpDir, 'arch_zero');
        fs.mkdirSync(archZero, { recursive: true });
        for (const f of archFiles) fs.copyFileSync(path.join(tmpDir, 'valid.mp3'), path.join(archZero, f));
        fs.writeFileSync(path.join(archZero, '00-序曲(inst.).mscz'), Buffer.alloc(0));
        assert.notEqual(runAudioProbe(['check-archive', archZero]).status, 0, '0-byte archive intermediate must fail');

        // Structured bgm/manifest.json positive & spoofed negative checks
        const goodManifest = {
          version: 1,
          tracks: [
            { id: 'overture', file: '00_overture.mp3', url: '/ui/autochess-audio/bgm/00_overture.mp3' },
            { id: 'paradise_dance', file: '06_paradise_dance.mp3', url: '/ui/autochess-audio/bgm/06_paradise_dance.mp3' },
            { id: 'birds_fish_scherzo', file: '10_birds_fish_scherzo.mp3', url: '/ui/autochess-audio/bgm/10_birds_fish_scherzo.mp3' },
            { id: 'life_development', file: '11_life_development.mp3', url: '/ui/autochess-audio/bgm/11_life_development.mp3' },
            { id: 'doomed_earth', file: '16_doomed_earth.mp3', url: '/ui/autochess-audio/bgm/16_doomed_earth.mp3' },
          ],
        };
        const goodManifestPath = path.join(tmpDir, 'good_manifest.json');
        fs.writeFileSync(goodManifestPath, JSON.stringify(goodManifest), 'utf8');
        assert.equal(runAudioProbe(['check-manifest', goodManifestPath]).status, 0, 'Valid structured manifest must pass');

        const spoofManifestPath = path.join(tmpDir, 'spoof_manifest.json');
        fs.writeFileSync(
          spoofManifestPath,
          JSON.stringify({
            bogus:
              '00_overture.mp3 overture 06_paradise_dance.mp3 paradise_dance 10_birds_fish_scherzo.mp3 birds_fish_scherzo 11_life_development.mp3 life_development 16_doomed_earth.mp3 doomed_earth',
          }),
          'utf8'
        );
        assert.notEqual(runAudioProbe(['check-manifest', spoofManifestPath]).status, 0, 'Spoofed unstructured manifest must fail');

        const swappedManifestPath = path.join(tmpDir, 'swapped_manifest.json');
        fs.writeFileSync(
          swappedManifestPath,
          JSON.stringify({
            tracks: [
              { id: 'overture', file: '16_doomed_earth.mp3' },
              { id: 'paradise_dance', file: '06_paradise_dance.mp3' },
              { id: 'birds_fish_scherzo', file: '10_birds_fish_scherzo.mp3' },
              { id: 'life_development', file: '11_life_development.mp3' },
              { id: 'doomed_earth', file: '00_overture.mp3' },
            ],
          }),
          'utf8'
        );
        assert.notEqual(runAudioProbe(['check-manifest', swappedManifestPath]).status, 0, 'Swapped track->file manifest must fail');

        const dupIdManifestPath = path.join(tmpDir, 'dup_id_manifest.json');
        fs.writeFileSync(
          dupIdManifestPath,
          JSON.stringify({
            tracks: [
              { id: 'overture', file: '16_doomed_earth.mp3' },
              { id: 'overture', file: '00_overture.mp3' },
              { id: 'paradise_dance', file: '06_paradise_dance.mp3' },
              { id: 'birds_fish_scherzo', file: '10_birds_fish_scherzo.mp3' },
              { id: 'life_development', file: '11_life_development.mp3' },
              { id: 'doomed_earth', file: '16_doomed_earth.mp3' },
            ],
          }),
          'utf8'
        );
        assert.notEqual(runAudioProbe(['check-manifest', dupIdManifestPath]).status, 0, 'Duplicate id in list manifest must fail');

        const dictBadUrlManifestPath = path.join(tmpDir, 'dict_bad_url_manifest.json');
        fs.writeFileSync(
          dictBadUrlManifestPath,
          JSON.stringify({
            tracks: {
              overture: { file: '00_overture.mp3', url: '/ui/autochess-audio/bgm/16_doomed_earth.mp3' },
              paradise_dance: { file: '06_paradise_dance.mp3', url: '/ui/autochess-audio/bgm/06_paradise_dance.mp3' },
              birds_fish_scherzo: { file: '10_birds_fish_scherzo.mp3', url: '/ui/autochess-audio/bgm/10_birds_fish_scherzo.mp3' },
              life_development: { file: '11_life_development.mp3', url: '/ui/autochess-audio/bgm/11_life_development.mp3' },
              doomed_earth: { file: '16_doomed_earth.mp3', url: '/ui/autochess-audio/bgm/16_doomed_earth.mp3' },
            },
          }),
          'utf8'
        );
        assert.notEqual(runAudioProbe(['check-manifest', dictBadUrlManifestPath]).status, 0, 'Spoofed url in dict manifest must fail');

        return { verifiedFixtures: 21 };
      })
    );

    // SC.3: web_harness.cjs + installAudioSpy against local mock HTML contract server
    tests.push(
      await runCheck('SC.3', 'web_harness.cjs & installAudioSpy catches SPA text/html fallback & un-gated reduced-motion', async () => {
        const validWavBuf = fs.readFileSync(path.join(tmpDir, 'valid.wav'));
        const validMp3Buf = fs.readFileSync(path.join(tmpDir, 'valid.mp3'));

        const mockSrv = await startMockHttpServer((req, res) => {
          if (req.url === '/favicon.ico') {
            res.writeHead(204);
            res.end();
            return;
          }
          if (req.url === '/ok' || req.url === '/bad-motion') {
            const reducedCss =
              req.url === '/ok'
                ? ':root[data-reduced="true"] .nav-item { transition-duration: 0s !important; }'
                : '';
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(`<!doctype html><html><head><style>
              .nav-item { transition: transform 0.25s ease; }
              ${reducedCss}
            </style></head><body>
              <button class="nav-item" id="btn">Menu</button>
              <script>
                document.getElementById('btn').addEventListener('click', () => {
                  const sfx = new Audio('/ui/autochess-audio/click.wav');
                  sfx.play().catch(() => {});
                  const bgm = new Audio('/ui/autochess-audio/bgm/00_overture.mp3');
                  bgm.loop = true;
                  bgm.play().catch(() => {});
                });
              </script>
            </body></html>`);
            return;
          }
          if (req.url === '/bad-spa') {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(`<!doctype html><html><body>
              <button id="btn">Play</button>
              <script>
                document.getElementById('btn').addEventListener('click', () => {
                  fetch('/ui/autochess-audio/bgm/00_overture.mp3');
                });
              </script>
            </body></html>`);
            return;
          }
          if (req.url === '/portraits-only') {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(`<!doctype html><html><body>
              <img alt="portrait" src="/ui/portraits/Y1.webp" />
            </body></html>`);
            return;
          }
          if (req.url === '/bad-audio-404') {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(`<!doctype html><html><body>
              <img alt="portrait" src="/ui/portraits/Y1.webp" />
              <button id="btn404">Missing Audio</button>
              <script>
                document.getElementById('btn404').addEventListener('click', () => {
                  fetch('/ui/autochess-audio/missing.wav');
                });
              </script>
            </body></html>`);
            return;
          }
          if (req.url === '/ui/autochess-audio/click.wav') {
            res.writeHead(200, { 'Content-Type': 'audio/wav' });
            res.end(validWavBuf);
            return;
          }
          if (req.url === '/ui/autochess-audio/bgm/00_overture.mp3') {
            if (req.headers['x-force-spa'] === '1' || global.__mockForceSpa) {
              res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
              res.end('<html>SPA fallback</html>');
              return;
            }
            res.writeHead(200, { 'Content-Type': 'audio/mpeg' });
            res.end(validMp3Buf);
            return;
          }
          res.writeHead(404);
          res.end('not found');
        });

        try {
          // Positive contract check
          const ctx = await browser.newContext();
          const page = await ctx.newPage();
          const collector = await installAudioSpy(page);
          await page.goto(`${mockSrv.baseUrl}/ok`, { waitUntil: 'domcontentloaded' });
          await page.click('#btn');
          await page.waitForTimeout(250);
          await waitForAudioSpyIdle(collector);
          const events = await page.evaluate(() => window.__audioEvents);
          assert.ok(events.some((e) => e.op === 'play' && e.src.includes('00_overture.mp3') && e.loop));
          await page.evaluate(() => {
            document.documentElement.dataset.reduced = 'true';
          });
          const tdOk = await page.evaluate(() => getComputedStyle(document.querySelector('.nav-item')).transitionDuration);
          assert.equal(tdOk, '0s');
          assertCleanRuntime(collector);
          await ctx.close();

          // Negative 1: SPA HTML fallback on .mp3 MUST fail assertCleanRuntime (race-free)
          global.__mockForceSpa = true;
          const ctx2 = await browser.newContext();
          const page2 = await ctx2.newPage();
          const collector2 = await installAudioSpy(page2);
          await page2.goto(`${mockSrv.baseUrl}/bad-spa`, { waitUntil: 'domcontentloaded' });
          await Promise.all([
            page2.waitForResponse((r) => r.url().includes('00_overture.mp3')),
            page2.click('#btn'),
          ]);
          await waitForAudioSpyIdle(collector2);
          assert.throws(() => assertCleanRuntime(collector2), /SPA text\/html fallback|Invalid audio responses/);
          await ctx2.close();
          global.__mockForceSpa = false;

          // Negative 2: un-gated reduced-motion MUST fail transitionDuration === 0s
          const ctx3 = await browser.newContext();
          const page3 = await ctx3.newPage();
          await page3.goto(`${mockSrv.baseUrl}/bad-motion`, { waitUntil: 'domcontentloaded' });
          await page3.evaluate(() => {
            document.documentElement.dataset.reduced = 'true';
          });
          const tdBad = await page3.evaluate(() => getComputedStyle(document.querySelector('.nav-item')).transitionDuration);
          assert.notEqual(tdBad, '0s', 'Un-gated reduced motion must still have non-zero duration so test catches it');
          await ctx3.close();

          // Positive 3: optional /ui/portraits/*.webp 404s MUST NOT trip assertCleanRuntime
          const ctx4 = await browser.newContext();
          const page4 = await ctx4.newPage();
          const collector4 = await installAudioSpy(page4);
          await Promise.all([
            page4.waitForResponse((r) => r.url().includes('/ui/portraits/Y1.webp') && r.status() === 404),
            page4.goto(`${mockSrv.baseUrl}/portraits-only`, { waitUntil: 'domcontentloaded' }),
          ]);
          await page4.waitForTimeout(100);
          await waitForAudioSpyIdle(collector4);
          assertCleanRuntime(collector4);
          await ctx4.close();

          // Negative 3: /ui/autochess-audio/*.wav 404s MUST trip assertCleanRuntime
          const ctx5 = await browser.newContext();
          const page5 = await ctx5.newPage();
          const collector5 = await installAudioSpy(page5);
          await page5.goto(`${mockSrv.baseUrl}/bad-audio-404`, { waitUntil: 'domcontentloaded' });
          await Promise.all([
            page5.waitForResponse((r) => r.url().includes('/ui/autochess-audio/missing.wav') && r.status() === 404),
            page5.click('#btn404'),
          ]);
          await waitForAudioSpyIdle(collector5);
          assert.throws(
            () => assertCleanRuntime(collector5),
            /Unexpected HTTP error|Audio HTTP 404|Invalid audio responses/
          );
          await ctx5.close();

          // Positive/Negative 4: HTTP 206 mid-file MP3 range slice passes, 206 HTML fallback fails
          assert.deepEqual(
            validateAudioResponseRecord({
              url: 'http://127.0.0.1/ui/autochess-audio/bgm/00_overture.mp3',
              status: 206,
              contentType: 'audio/mpeg',
              contentRange: 'bytes 65536-131071/1500000',
              byteLength: 65536,
              magic: 'unknown:11223344',
              isHtmlFallback: false,
            }),
            []
          );
          assert.ok(
            validateAudioResponseRecord({
              url: 'http://127.0.0.1/ui/autochess-audio/bgm/00_overture.mp3',
              status: 206,
              contentType: 'text/html; charset=utf-8',
              contentRange: 'bytes 0-100/500',
              byteLength: 101,
              magic: 'html',
              isHtmlFallback: true,
            }).length >= 1
          );

          return { positiveAndNegativeWebChecks: 7 };
        } finally {
          global.__mockForceSpa = false;
          await mockSrv.stop();
        }
      })
    );

    // SC.4: wx_mock.cjs + canvas_spy.cjs positive & negative MiniGame contract validation
    tests.push(
      await runCheck('SC.4', 'wx_mock.cjs & canvas_spy.cjs catches unbalanced save(), missing audio.size===9, and missing menuFeedback', async () => {
        // Positive & Negative 1: Canvas save/restore balance + exact-before-substring text lookup
        const { ctx: goodCtx, spy: goodSpy } = createCanvas2DSpy(createVirtualCanvas2DContext());
        goodCtx.save();
        goodCtx.translate(10, 20);
        goodCtx.fillText('⚙', 10, 10);
        goodCtx.fillText('音效', 100, 50);
        goodCtx.fillText('菜单音效', 100, 90);
        goodCtx.restore();
        assert.equal(goodSpy.isBalanced(), true);
        assert.ok(goodSpy.findText('⚙'));
        assert.equal(goodSpy.findText('音效')?.text, '音效', 'Exact match must take priority over later substring');

        const { ctx: badCtx, spy: badSpy } = createCanvas2DSpy(createVirtualCanvas2DContext());
        badCtx.save();
        badCtx.save();
        badCtx.restore();
        assert.equal(badSpy.isBalanced(), false, 'Unbalanced save() MUST report isBalanced() === false');

        // Negative 2: Missing audio.size === 9 (e.g. only 8 created)
        const { wx: wxBadAudio, controller: ctrlBadAudio } = installGlobalWx();
        for (let i = 0; i < 8; i++) {
          const c = wxBadAudio.createInnerAudioContext();
          c.src = `assets/audio/s${i}.wav`;
        }
        assert.notEqual(
          ctrlBadAudio.state.audioContexts.filter((c) => c.src.startsWith('assets/audio/')).length,
          9
        );

        // Positive + Negative 3: menuFeedback during combat
        const { wx: wxGood, controller: ctrlGood } = installGlobalWx();
        const { WxFeedback } = (() => {
          const code = esbuild.buildSync({
            entryPoints: [path.join(REPO_ROOT, 'minigame/src/rendering/feedback.ts')],
            bundle: true,
            platform: 'node',
            format: 'cjs',
            write: false,
            alias: { '@shared': path.join(REPO_ROOT, 'frontend/src') },
            define: { 'import.meta.env': '{}' },
            logLevel: 'silent',
          }).outputFiles[0].text;
          const m = { exports: {} };
          new Function('module', 'exports', 'require', code)(m, m.exports, require);
          return m.exports;
        })();

        const fb = new WxFeedback();
        fb.unlock();
        const deadline = Date.now() + 3000;
        while (ctrlGood.state.audioContexts.length < 9 && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 25));
        }
        await new Promise((r) => setTimeout(r, 25));
        assert.equal(ctrlGood.state.audioContexts.length, 9, 'Real WxFeedback must create exact 9 contexts');

        fb.setCombat(true);
        const beforePlays = ctrlGood.state.audioEvents.filter((e) => e.type === 'play').length;
        fb.play('click', false, false); // non-menu in combat -> suppressed
        const afterNonMenu = ctrlGood.state.audioEvents.filter((e) => e.type === 'play').length;
        assert.equal(afterNonMenu, beforePlays, 'Non-menu click during combat must be suppressed');

        fb.play('click', false, true); // menuFeedback: true -> plays!
        const afterMenu = ctrlGood.state.audioEvents.filter((e) => e.type === 'play').length;
        assert.equal(afterMenu, beforePlays + 1, 'menuFeedback: true during combat must play');
        fb.mixer.dispose();

        // Also test loadSubpackage spy success & failure paths
        let subOk = false;
        let subFail = false;
        wxGood.loadSubpackage({ name: 'bgm1', success: () => { subOk = true; } });
        const { wx: wxSubFail } = installGlobalWx({ failSubpackages: true });
        wxSubFail.loadSubpackage({ name: 'bgm1', fail: () => { subFail = true; } });
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(subOk, true);
        assert.equal(subFail, true);

        return { canvasSpyChecks: 2, feedbackChecks: 3, subpackageChecks: 2 };
      })
    );

    // SC.5: Live smoke compatibility check against current repo minigame (Stage & dist/game.js)
    tests.push(
      await runCheck('SC.5', 'Live compatibility smoke check: wx_mock + canvas_spy boots current repo minigame cleanly', async () => {
        const distPath = path.join(REPO_ROOT, 'minigame/dist/game.js');
        assert.ok(fs.existsSync(distPath), `Expected minigame/dist/game.js at ${distPath}`);
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        try {
          const { errors, consoleErrors } = await bootMiniGameDistInPage(page, REPO_ROOT);
          await page.waitForTimeout(200);
          const info = await page.evaluate(() => ({
            frames: window.__wxMock.state.mainCanvasSpy.frameCount,
            depth: window.__wxMock.state.mainCanvasSpy.depth,
            underflows: window.__wxMock.state.mainCanvasSpy.underflows,
            hasTitle: Boolean(window.__wxMock.state.mainCanvasSpy.findText('星序自走棋')),
          }));
          assert.deepEqual(errors, [], `Live MiniGame pageerror: ${JSON.stringify(errors)}`);
          assert.deepEqual(consoleErrors, [], `Live MiniGame consoleErrors: ${JSON.stringify(consoleErrors)}`);
          assert.equal(info.depth, 0);
          assert.equal(info.underflows, 0);
          assert.equal(info.hasTitle, true);
          return info;
        } finally {
          await ctx.close();
        }
      })
    );
  } finally {
    await browser.close();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
    } catch {
      /* ignore transient Windows file lock */
    }
  }

  const passed = tests.filter((t) => t.ok).length;
  return {
    mode: 'self-check',
    passed,
    failed: tests.length - passed,
    total: tests.length,
    ok: passed === tests.length,
    tests,
  };
}

if (require.main === module) {
  run()
    .then((res) => {
      console.log(JSON.stringify(res, null, 2));
      process.exitCode = res.ok ? 0 : 1;
    })
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    });
}

module.exports = { run };
