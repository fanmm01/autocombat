// Run: node --test dev/tests/js_backend_mode_check.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '../../plugins/autocombat.js'), 'utf8');

function runtime() {
  const storage = new Map();
  const vars = new Map();
  const writes = [];
  const replies = [];
  const requests = [];
  const defaults = {};
  // Reuse an existing extension to cover hot reload and stale command entries.
  const ext = {
    cmdMap: { btaint: { solve() { throw Error('stale local handler'); } } },
    storageGet: key => storage.get(key) || '',
    storageSet: (key, value) => storage.set(key, value),
  };
  const configs = { '自动战斗模式': 1, pictmode: 0, 'AI暂停时长下限': 0 };
  const keyFor = (ctx, name) => `${ctx.group?.groupId || 'private'}:${name.startsWith('$g') && ctx.group ? '' : ctx.player.userId}:${name}`;
  const seal = {
    ext: {
      find: () => ext,
      registerStringConfig: () => {},
      registerIntConfig: (_, name, value) => {
        defaults[name] = value;
        if (!(name in configs)) configs[name] = value;
      },
      registerBoolConfig: () => {},
      getIntConfig: (_, name) => configs[name] || 0,
      getStringConfig: (_, name) => name === 'PvP战斗后端密钥' ? 'fixture-service-secret' : 'http://127.0.0.1:8889',
      newCmdItemInfo: () => ({}),
      newCmdExecuteResult: success => ({ success }),
    },
    gameSystem: { newTemplate: () => {} },
    vars: {
      intGet: (ctx, name) => [vars.get(keyFor(ctx, name)) || 0, vars.has(keyFor(ctx, name))],
      intSet: (ctx, name, value) => { writes.push([name, value, ctx.player.userId]); vars.set(keyFor(ctx, name), value); },
      strGet: () => ['', false],
    },
    getCtxProxyFirst: ctx => ctx,
    newMessage: () => ({ sender: {} }),
    createTempCtx: (endPoint, msg) => ({ endPoint,
      group: { groupId: msg.groupId }, player: { userId: msg.sender.userId } }),
    format: () => '测试玩家',
    replyToSender: (_, __, value) => replies.push(value),
  };
  let response = {};
  let offline = false;
  const sandbox = vm.createContext({
    seal, console: { log() {} }, setTimeout,
    fetch: async (url, options = {}) => {
      const data = options.body ? JSON.parse(options.body) : null;
      requests.push({ url, data, headers: options.headers || {} });
      if (offline) throw Error('offline');
      const result = typeof response === 'function' ? await response(url, data) : response;
      return { ok: true, json: async () => result };
    },
  });
  vm.runInContext(source, sandbox, { filename: 'autocombat.js' });
  const ctx = { group: { groupId: 'group' }, player: { userId: 'player' }, endPoint: { platform: 'QQ' } };
  async function run(command, args = '', actingCtx = ctx) {
    const tokens = args.split(/\s+/).filter(Boolean);
    await ext.cmdMap[command].solve(actingCtx, {}, {
      command, cleanArgs: args, at: [], getArgN: n => tokens[n - 1] || '',
    });
    // Most SealDice handlers return before their HTTP callbacks finish.
    await new Promise(resolve => setImmediate(resolve));
  }
  return { ext, storage, vars, writes, replies, requests, defaults, seal, sandbox, ctx, run,
    respond: value => { response = value; }, offline: () => { offline = true; } };
}

test('backend requests carry the service credential without exposing it to external URLs', async () => {
  const r = runtime();
  await r.sandbox.backendFetch('http://127.0.0.1:8889/api/sim', { headers: { 'Content-Type': 'application/json' } });
  assert.equal(r.requests.at(-1).headers.Authorization, 'Bearer fixture-service-secret');
  assert.equal(r.requests.at(-1).headers['Content-Type'], 'application/json');
  for (const url of ['https://example.test/api/render', 'http://127.0.0.1:8889.example.test/api/sim']) {
    await r.sandbox.backendFetch(url);
    assert.equal(r.requests.at(-1).headers.Authorization, undefined);
  }
});

test('old/invalid group modes migrate once, independently in groups and private chats', () => {
  for (const old of [undefined, 0, 1, 2, -1, 99]) {
    const r = runtime();
    if (old !== undefined) r.seal.vars.intSet(r.ctx, '$gAutoBattleMode', old);
    r.writes.length = 0;
    assert.equal(r.sandbox.getAutoMode(r.ctx), 2);
    assert.equal(r.sandbox.getAutoMode(r.ctx), 2);
    assert.equal(r.writes.length, old === 2 ? 0 : 1);
    const privateA = { player: { userId: 'A' } };
    const privateB = { player: { userId: 'B' } };
    r.sandbox.getAutoMode(privateA);
    assert.equal(r.seal.vars.intGet(privateB, '$gAutoBattleMode')[1], false);
  }
});

test('setab 0/1 are safe compatibility aliases; help only advertises backend mode', async () => {
  const r = runtime();
  assert.equal(r.defaults['自动战斗模式'], 2);
  for (const value of ['0', '1', '2']) {
    await r.run('setab', value);
    assert.equal(r.seal.vars.intGet(r.ctx, '$gAutoBattleMode')[0], 2);
  }
  assert.equal(r.ext.cmdMap.setab.help.includes('.setab 0'), false);
  assert.equal(r.ext.cmdMap.setab.help.includes('.setab 1'), false);
  await r.run('setab', '99');
  assert.match(r.replies.at(-1), /用法：.setab 2/);
  assert.equal(r.requests.length, 0);
});

test('reaction timing 0/1 and pre-battle bindings/preferences remain available', async () => {
  const r = runtime();
  for (const value of ['0', '1']) {
    await r.run('setrestim', value);
    assert.equal(r.storage.get('bta_restim_player'), value);
  }
  await r.run('as', 'Y1');
  assert.equal(JSON.parse(r.storage.get('bta_bind_group_player')).serial, 'Y1');
  await r.run('e', 'd 99#');
  assert.deepEqual(JSON.parse(r.storage.get('bta_react_count_group_Y1')),
    { type: 'dodge', remaining: 99 });
  assert.equal(r.requests.length, 0);
});

test('stale local battles cannot execute attacks, skills, turns or GM mutations', async () => {
  const r = runtime();
  for (const [key, value] of Object.entries({
    combat_state_group: { phase: 'active', round: 7, activeIndex: 0 },
    combat_initiative_group: [{ userId: 'player', name: '旧人物' }],
    combat_hp_group: { player: 1 },
    combat_map_group: { occupants: {} },
    pending_atk_group_player: { targetUserId: 'player' },
  })) r.storage.set(key, JSON.stringify(value));
  const before = [...r.storage];
  for (const [command, args] of [
    ['bta', '斗殴'], ['btab2', '斗殴'], ['e', 'c'], ['ep3', 'd'],
    ['s0', ''], ['s3', 'end'], ['c', 's1 Y1'], ['a', 'm A1'],
    ['i', 'end'], ['tlist', ''], ['btaend', ''], ['btaint', ''], ['g', '蛋糕'], ['stb', '-5'],
    ['bta', 'start'], ['bta', 'end'], ['bta', 'map 10*10'], ['bta', 'int'],
    ['bta', 'setreaction X1 d'], ['bta', 'import old'],
  ]) {
    await r.run(command, args);
    assert.deepEqual([...r.storage], before, `${command} ${args} mutated old storage`);
  }
  assert.equal(r.requests.length, 0);
  assert.equal(r.writes.some(([name]) => name !== '$gAutoBattleMode'), false);
});

test('old start commands route to the backend and migrate old modes', async () => {
  const r = runtime();
  assert.equal(r.ext.cmdMap.btastart, r.ext.cmdMap.btast);
  assert.equal(r.ext.cmdMap.btastartfull, r.ext.cmdMap.btast);
  for (const command of ['btastart', 'btastartfull']) {
    r.seal.vars.intSet(r.ctx, '$gAutoBattleMode', 0);
    r.respond({ error: true, message: 'backend validation' });
    await r.run(command, 'Y1 vs Y2');
    assert.match(r.requests.at(-1).url, /\/api\/pvp\/create$/);
    assert.equal(r.seal.vars.intGet(r.ctx, '$gAutoBattleMode')[0], 2);
  }
});

test('backend actions still route correctly with old mode settings', async () => {
  const r = runtime();
  r.storage.set('pvp_battle_group', 'battle');
  for (const [command, args, action] of [
    ['bta', '斗殴 Y2', '.s0'], ['s1', 'Y2', '.s1'],
    ['a', 'm A1', '.a m A1'], ['i', 'end', '.i end'],
  ]) {
    r.seal.vars.intSet(r.ctx, '$gAutoBattleMode', 1);
    await r.run(command, args);
    assert.match(r.requests.at(-1).url, /\/api\/pvp\/battle\/action$/);
    assert.equal(r.requests.at(-1).data.action, action);
    assert.equal(r.seal.vars.intGet(r.ctx, '$gAutoBattleMode')[0], 2);
  }
});

test('network failure cannot fall back to local resolution or discard the battle', async () => {
  const r = runtime();
  r.storage.set('pvp_battle_group', 'battle');
  r.storage.set('combat_hp_group', '{"player":1}');
  const before = [...r.storage];
  r.offline();
  await r.run('s0');
  await r.run('btaend');
  for (const [key, value] of before) assert.equal(r.storage.get(key), value);
  assert.equal(JSON.parse(r.storage.get('pvp_settlement_group')).battle_id, 'battle');
  assert.match(r.replies.at(-1), /服务器无响应/);
});

test('backend reactions still route to the server and clear pending data on success', async () => {
  const r = runtime();
  r.seal.vars.intSet(r.ctx, '$gAutoBattleMode', 0);
  r.storage.set('pvp_battle_group', 'battle');
  r.storage.set('pvp_pending_group', JSON.stringify({ defender_id: 'player' }));
  await r.run('e', 'd');
  assert.match(r.requests.at(-1).url, /\/api\/pvp\/battle\/react$/);
  assert.equal(r.requests.at(-1).data.choice, 'dodge');
  assert.equal(r.storage.get('pvp_pending_group'), '');
  assert.equal(r.seal.vars.intGet(r.ctx, '$gAutoBattleMode')[0], 2);
});

const finalSnapshot = (characters, battleId = 'battle') => ({
  status: 'prepared', protocol: 1, battle_id: battleId, token: 'snapshot-token', characters,
});
const finalCharacter = (extra = {}) => ({ uid: 'backend-Y1', serial: 'Y1',
  player_ids: ['player'], hp: 0, mp: 0, san: 0, ...extra });

test('ending writes final HP/MP/SAN, including zero, before cleanup, without restoring old HP', async () => {
  const r = runtime();
  const privateCtx = { player: { userId: 'player' } };
  r.storage.set('pvp_battle_private_player', 'battle');
  r.storage.set('pvp_pending_private_player', 'pending');
  r.storage.set('combat_hp_private_player', '{"player":1}');
  r.respond({ error: true, message: 'cannot end' });
  await r.run('btaend', '', privateCtx);
  assert.equal(r.storage.get('pvp_battle_private_player'), 'battle');
  assert.equal(r.storage.get('pvp_pending_private_player'), 'pending');
  r.respond((url, data) => {
    if (url.endsWith('/settlement')) return finalSnapshot([finalCharacter()]);
    assert.equal(data.stage, 'commit');
    assert.equal(data.token, 'snapshot-token');
    for (const attr of ['体力', '魔力', '理智']) {
      assert.equal(r.seal.vars.intGet(privateCtx, attr)[0], 0);
      assert.equal(r.seal.vars.intGet(privateCtx, attr)[1], true);
    }
    return { status: 'ok' };
  });
  await r.run('btaend', '', privateCtx);
  assert.match(r.requests.at(-1).url, /\/api\/pvp\/battle\/end$/);
  assert.equal(r.storage.get('pvp_battle_private_player'), '');
  assert.equal(r.storage.get('pvp_pending_private_player'), '');
  assert.equal(r.storage.get('pvp_settlement_private_player'), '');
  assert.equal(r.storage.get('combat_hp_private_player'), '{"player":1}');
});

test('old or incomplete backend responses cannot write cards or call destructive end', async () => {
  for (const response of [{}, { error: true, message: '404; update backend' },
    finalSnapshot([finalCharacter({ san: undefined })])]) {
    const r = runtime();
    r.storage.set('pvp_battle_group', 'battle');
    r.respond(response);
    await r.run('btaend');
    assert.equal(r.storage.get('pvp_battle_group'), 'battle');
    assert.equal(r.requests.some(req => req.url.endsWith('/end')), false);
    assert.equal(r.writes.some(([name]) => !name.startsWith('$g')), false);
  }
});

test('shared control and multiple characters write separate players and serial prefixes', async () => {
  const r = runtime();
  r.storage.set('pvp_battle_group', 'battle');
  r.storage.set('bta_bind_group_player', JSON.stringify({ serial: 'Y2' }));
  r.respond(url => url.endsWith('/settlement') ? finalSnapshot([
    finalCharacter({ hp: 11, mp: 12, san: 13, player_ids: ['player', 'other'] }),
    finalCharacter({ uid: 'backend-Y2', serial: 'Y2', hp: 21, mp: 22, san: 23 }),
  ]) : { status: 'ok' });
  await r.run('btaend');
  const other = { group: r.ctx.group, player: { userId: 'other' } };
  for (const [attr, value] of [['体力', 21], ['魔力', 22], ['理智', 23]]) {
    assert.equal(r.seal.vars.intGet(r.ctx, attr)[0], value);
  }
  assert.equal(r.seal.vars.intGet(r.ctx, 'Y1_体力')[0], 11);
  assert.equal(r.seal.vars.intGet(r.ctx, 'Y2_体力')[0], 21);
  assert.equal(r.seal.vars.intGet(other, '体力')[0], 11);
  assert.equal(r.seal.vars.intGet(other, '理智')[0], 13);
});

test('write/readback failure preserves snapshot and battle for an idempotent retry', async () => {
  const r = runtime();
  r.storage.set('pvp_battle_group', 'battle');
  r.respond(url => url.endsWith('/settlement') ? finalSnapshot([finalCharacter({ hp: 7 })]) : { status: 'ok' });
  const originalSet = r.seal.vars.intSet;
  r.seal.vars.intSet = (ctx, key, value) => { if (!key.endsWith('魔力')) originalSet(ctx, key, value); };
  await r.run('btaend');
  assert.equal(r.storage.get('pvp_battle_group'), 'battle');
  assert.equal(r.requests.some(req => req.url.endsWith('/end')), false);
  assert.match(r.replies.at(-1), /核验失败/);
  await r.run('btast', 'Y1 vs Y2');
  assert.match(r.replies.at(-1), /先使用 .btaend/);
  r.seal.vars.intSet = originalSet;
  await r.run('btaend');
  assert.equal(r.storage.get('pvp_battle_group'), '');
  assert.equal(r.seal.vars.intGet(r.ctx, '体力')[0], 7);
  assert.equal(r.requests.filter(req => req.url.endsWith('/settlement')).length, 1);
});

test('failed commit retains snapshot and can be retried without obtaining another final state', async () => {
  const r = runtime();
  r.storage.set('pvp_battle_group', 'battle');
  let fail = true;
  r.respond(url => url.endsWith('/settlement') ? finalSnapshot([finalCharacter({ hp: 8 })]) :
    fail ? { error: true, message: 'lost commit' } : { status: 'ok' });
  await r.run('btaend');
  assert.equal(r.storage.get('pvp_battle_group'), 'battle');
  assert.equal(r.seal.vars.intGet(r.ctx, '体力')[0], 8);
  assert.ok(r.storage.get('pvp_settlement_group'));
  fail = false;
  await r.run('btaend');
  assert.equal(r.storage.get('pvp_battle_group'), '');
  assert.equal(r.requests.filter(req => req.url.endsWith('/settlement')).length, 1);
});

test('natural endings settle automatically, while preparation retains the battle', async () => {
  const r = runtime();
  r.storage.set('pvp_battle_group', 'battle');
  r.respond(url => url.endsWith('/settlement') ? finalSnapshot([finalCharacter({ hp: 6, mp: 3, san: 45 })]) : { status: 'ok' });
  await r.sandbox.renderBattleResponse('group', { state: { phase: 'preparation' } }, r.ctx, {});
  assert.equal(r.requests.length, 0);
  assert.equal(r.storage.get('pvp_battle_group'), 'battle');
  await r.sandbox.renderBattleResponse('group', { state: { phase: 'ended' }, hp_changes: { player: 99 } }, r.ctx, {});
  assert.equal(r.storage.get('pvp_battle_group'), '');
  assert.equal(r.seal.vars.intGet(r.ctx, '体力')[0], 6);
  assert.equal(r.seal.vars.intGet(r.ctx, '魔力')[0], 3);
  assert.equal(r.seal.vars.intGet(r.ctx, '理智')[0], 45);
});

test('duplicate simultaneous end commands share one prepare and commit', async () => {
  const r = runtime();
  r.storage.set('pvp_battle_group', 'battle');
  r.respond(url => url.endsWith('/settlement') ? finalSnapshot([finalCharacter()]) : { status: 'ok' });
  await Promise.all([r.run('btaend'), r.run('btaend')]);
  assert.equal(r.requests.filter(req => req.url.endsWith('/settlement')).length, 1);
  assert.equal(r.requests.filter(req => req.url.endsWith('/end')).length, 1);
});
