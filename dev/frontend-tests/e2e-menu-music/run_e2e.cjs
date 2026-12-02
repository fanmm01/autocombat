#!/usr/bin/env node
/**
 * Unified Opaque-Box E2E Runner for Menu Motion, SFX & The100daysFinale Music Integration.
 * Usage:
 *   node dev/frontend-tests/e2e-menu-music/run_e2e.cjs [--mode full|self-check] [--tier 1|2|3|4] [--with-wechatide] [--report-dir <dir>]
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { REPO_ROOT, startFlaskServer } = require('./helpers/web_harness.cjs');

function parseArgs(argv) {
  const args = {
    mode: 'full',
    tier: null,
    withWechatide: false,
    reportDir: process.env.E2E_REPORT_DIR || path.join(REPO_ROOT, '.tmpwork', 'e2e-menu-music'),
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--mode' && argv[i + 1]) {
      args.mode = argv[++i];
    } else if (a.startsWith('--mode=')) {
      args.mode = a.split('=')[1];
    } else if (a === '--tier' && argv[i + 1]) {
      args.tier = Number(argv[++i]);
    } else if (a.startsWith('--tier=')) {
      args.tier = Number(a.split('=')[1]);
    } else if (a === '--with-wechatide') {
      args.withWechatide = true;
    } else if (a === '--report-dir' && argv[i + 1]) {
      args.reportDir = path.resolve(argv[++i]);
    } else if (a.startsWith('--report-dir=')) {
      args.reportDir = path.resolve(a.split('=')[1]);
    }
  }
  return args;
}

function runPythonTier1Assets() {
  const pythonExe = process.env.PYTHON || 'python';
  const script = path.join(__dirname, 'tier1_assets.py');
  const proc = spawnSync(pythonExe, [script, REPO_ROOT], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  let parsed = null;
  try {
    parsed = JSON.parse(proc.stdout || '{}');
  } catch {
    parsed = {
      tier: 1,
      suite: 'assets',
      passed: 0,
      failed: 1,
      total: 1,
      ok: false,
      tests: [
        {
          id: 'T1.A.ERR',
          name: 'tier1_assets.py execution',
          ok: false,
          status: 'FAIL',
          durationMs: 0,
          errors: [proc.stderr || proc.stdout || `rc=${proc.status}`],
          details: {},
        },
      ],
    };
  }
  parsed.tests = (parsed.tests || []).map((t) => ({
    ...t,
    status: t.status || (t.ok ? 'PASS' : 'FAIL'),
    durationMs: t.durationMs || 0,
  }));
  return parsed;
}

function formatMarkdownReport(report) {
  const lines = [
    `# E2E Menu Motion, SFX & Music Report (${report.mode})`,
    '',
    `- Timestamp: ${report.timestamp}`,
    `- Overall OK: ${report.ok}`,
    `- Totals: ${report.summary.passed} passed, ${report.summary.failed} failed, ${report.summary.skipped} skipped (${report.summary.total} total)`,
    '',
  ];
  for (const suite of report.suites) {
    lines.push(`## Tier ${suite.tier ?? '-'} — ${suite.suite || suite.mode}`);
    for (const t of suite.tests || []) {
      const icon = t.status === 'PASS' ? 'PASS' : t.status === 'SKIPPED' ? 'SKIPPED' : 'FAIL';
      lines.push(`- **[${icon}] ${t.id}**: ${t.name} (${t.durationMs || 0}ms)`);
      if (t.errors && t.errors.length > 0) {
        for (const e of t.errors) {
          lines.push(`  - Error: \`${String(e).replace(/\r?\n/g, ' ')}\``);
        }
      }
      if (t.status === 'SKIPPED' && t.details?.reason) {
        lines.push(`  - Reason: ${t.details.reason}`);
      }
    }
    lines.push('');
  }
  return lines.join('\n');
}

function printSummary(report) {
  console.log(`\n=== E2E Menu & Music Runner (mode=${report.mode}) ===`);
  for (const suite of report.suites) {
    console.log(`\n[Tier ${suite.tier ?? '-'} / ${suite.suite || suite.mode}]`);
    for (const t of suite.tests || []) {
      const tag = t.status === 'PASS' ? 'PASS' : t.status === 'SKIPPED' ? 'SKIP' : 'FAIL';
      console.log(`  [${tag}] ${t.id} - ${t.name} (${t.durationMs || 0}ms)`);
      if (t.errors && t.errors.length > 0) {
        for (const e of t.errors) {
          console.log(`         -> ${e}`);
        }
      }
      if (t.status === 'SKIPPED' && t.details?.reason) {
        console.log(`         -> skipped: ${t.details.reason}`);
      }
    }
  }
  console.log(
    `\nSummary: ${report.summary.passed} PASS, ${report.summary.failed} FAIL, ${report.summary.skipped} SKIPPED (total=${report.summary.total}) | overall=${report.ok ? 'PASS' : 'FAIL'}\n`
  );
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  fs.mkdirSync(args.reportDir, { recursive: true });

  const suites = [];
  if (args.mode === 'self-check') {
    const selfCheck = require('./self_check.cjs');
    suites.push(await selfCheck.run());
  } else if (args.mode === 'full') {
    const wantedTiers = args.tier ? [args.tier] : [1, 2, 3, 4];
    const needsServer = wantedTiers.some((t) => [1, 2, 3, 4].includes(t));
    const sharedServer = needsServer ? await startFlaskServer({ repoRoot: REPO_ROOT }) : null;

    try {
      if (wantedTiers.includes(1)) {
        suites.push(runPythonTier1Assets());
        const t1wm = require('./tier1_web_minigame.cjs');
        suites.push(await t1wm.run({ baseUrl: sharedServer.baseUrl }));
      }
      if (wantedTiers.includes(2)) {
        const t2 = require('./tier2_boundaries.cjs');
        suites.push(await t2.run({ baseUrl: sharedServer.baseUrl }));
      }
      if (wantedTiers.includes(3)) {
        const t3 = require('./tier3_pairwise.cjs');
        suites.push(await t3.run({ baseUrl: sharedServer.baseUrl }));
      }
      if (wantedTiers.includes(4)) {
        const t4 = require('./tier4_journeys.cjs');
        suites.push(
          await t4.run({
            baseUrl: sharedServer.baseUrl,
            withWechatide: args.withWechatide,
            reportDir: args.reportDir,
          })
        );
      }
    } finally {
      if (sharedServer) await sharedServer.stop();
    }
  } else {
    throw new Error(`Unknown --mode '${args.mode}'. Expected 'full' or 'self-check'.`);
  }

  let passed = 0;
  let failed = 0;
  let skipped = 0;
  let total = 0;
  for (const s of suites) {
    for (const t of s.tests || []) {
      total += 1;
      if (t.status === 'SKIPPED') skipped += 1;
      else if (t.ok) passed += 1;
      else failed += 1;
    }
  }

  const report = {
    mode: args.mode,
    tier: args.tier,
    timestamp: new Date().toISOString(),
    ok: failed === 0 && total > 0 && passed > 0,
    summary: { passed, failed, skipped, total },
    suites,
  };

  fs.writeFileSync(path.join(args.reportDir, 'e2e-report.json'), JSON.stringify(report, null, 2), 'utf8');
  fs.writeFileSync(path.join(args.reportDir, 'e2e-report.md'), formatMarkdownReport(report), 'utf8');

  printSummary(report);
  process.exitCode = report.ok ? 0 : 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
