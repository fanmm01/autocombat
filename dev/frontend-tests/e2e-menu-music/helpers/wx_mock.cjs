const { createCanvas2DSpy, createVirtualCanvas2DContext } = require('./canvas_spy.cjs');

/**
 * Self-contained factory executed in either Node or Browser context.
 * All external helpers are passed in or serialized cleanly.
 */
function buildWxMockRuntime(opts, spyFactory, virtualCtxFactory) {
  const cfg = opts || {};
  const winWidth = cfg.windowWidth || 1280;
  const winHeight = cfg.windowHeight || 720;
  const pixelRatio = cfg.pixelRatio || 1;
  const storage = new Map();
  if (cfg.initialStorage && typeof cfg.initialStorage === 'object') {
    for (const [k, v] of Object.entries(cfg.initialStorage)) {
      storage.set(k, v);
    }
  }

  let nextAudioId = 1;
  let nextTouchId = 100;
  const isAuthenticated = cfg.authenticated !== false;
  const defaultAccount = cfg.account || {
    id: 'acc_e2e_1',
    username: 'e2e_commander',
    display_name: '星序测试官',
    wx_bound: true,
    token_overrides: {},
    created_at: 1700000000,
    stats: { wins: 3, games: 6, top2: 3, top4: 5, pve_clears: 2, best_round: 12 },
    ranked: {
      total_lp: 120,
      peak_lp: 120,
      silver_floor_unlocked: true,
      win_streak: 1,
      best_win_streak: 2,
      shield_cards: 1,
      shield_card_cap: 3,
      games: 6,
      wins: 3,
      firsts: 2,
      coins: 500,
      history: [],
      rank_info: { tier_id: 'gold', full_label: '黄金 III', points: 320, total_lp: 120 },
    },
    ranked_half_hs: {
      total_lp: 100,
      peak_lp: 100,
      silver_floor_unlocked: false,
      win_streak: 0,
      best_win_streak: 1,
      shield_cards: 0,
      shield_card_cap: 3,
      games: 3,
      wins: 1,
      firsts: 1,
      coins: 200,
      history: [],
      rank_info: { tier_id: 'silver', full_label: '白银 I', points: 140, total_lp: 100 },
    },
  };

  const defaultCatalog = cfg.catalog || {
    ruleset: 'standard',
    arenas: [
      { id: 'star_arena', name: '星序竞技场', description: '标准星序试炼棋盘' },
      { id: 'moon_sanctum', name: '霜月圣殿', description: '月辉共振棋盘' },
    ],
    characters: [
      {
        serial: 'Y1',
        name: '星焰先锋',
        cost: 1,
        role: '近战 · 先锋',
        traits: ['星序'],
        color: '#f3a06b',
        emblem: 'star',
        attrs: {},
        spells: [],
        skills: [],
        passives: [],
        basic: '',
        portrait: '',
        avatar: '',
      },
      {
        serial: 'Y2',
        name: '霜月守卫',
        cost: 2,
        role: '远程 · 法术',
        traits: ['霜月'],
        color: '#89d6f5',
        emblem: 'moon',
        attrs: {},
        spells: [],
        skills: [],
        passives: [],
        basic: '',
        portrait: '',
        avatar: '',
      },
    ],
    units: [
      { serial: 'Y1', name: '星焰先锋', cost: 1, role: 'tank', traits: ['星序'], range: 1 },
      { serial: 'Y2', name: '霜月守卫', cost: 2, role: 'mage', traits: ['霜月'], range: 3 },
    ],
    synergies: [],
    augments: [],
    summon_templates: {},
    item_templates: {},
  };

  const makeMatch = (mode = 'pve12', ruleset = 'standard') => ({
    id: `m_e2e_${mode}`,
    motion_protocol: 1,
    mode,
    ruleset,
    arena_name: '星序竞技场',
    arena_preset: 'star_arena',
    round_num: 1,
    phase: 'prep',
    watching_cid: defaultAccount.id,
    lineup: null,
    prep_deadline: 0,
    winner_id: null,
    combat_frames: [],
    map: {
      width: 10,
      height: 7,
      terrain: { C2: 'wall' },
      deploy_cols: { Y: [0, 1, 2], X: [7, 8, 9] },
    },
    player: {
      id: defaultAccount.id,
      name: defaultAccount.display_name,
      hp: 100,
      max_hp: 100,
      gold: 20,
      level: 3,
      xp: 0,
      xp_to_next: 4,
      max_pop: 3,
      max_interest: 5,
      free_rerolls: 1,
      streak: 0,
      shop_locked: false,
      shop: [
        { slot_index: 0, serial: 'Y1', name: '星焰先锋', cost: 1, bought: false, role: 'tank', traits: ['星序'] },
        { slot_index: 1, serial: 'Y2', name: '霜月守卫', cost: 2, bought: false, role: 'mage', traits: ['霜月'] },
        null,
        null,
        null,
      ],
      board: [
        {
          id: 'u_board_1',
          serial: 'Y1',
          name: '星焰先锋',
          cost: 1,
          role: 'tank',
          traits: ['星序'],
          range: 1,
          tag: '',
          star: 1,
          location: 'board',
          bench_idx: null,
          coord: 'A1',
          stance: 'balanced',
        },
      ],
      bench: [],
      bench_capacity: 6,
      synergies: [],
      augments: [],
      pending_augments: [],
      placement: null,
    },
    commanders: [
      { id: defaultAccount.id, name: defaultAccount.display_name, hp: 100, is_human: true, eliminated: false },
      { id: 'ai_1', name: '幻象星灵', hp: 100, is_human: false, eliminated: false },
    ],
    last_round_report: null,
    logs: [],
  });

  const makeClassicRoom = () => ({
    code: 'classic-e2e',
    me: defaultAccount.id,
    revision: 0,
    running: true,
    speed: 1,
    controls: {},
    classic: { started: true, side: 'Y', sandbox: true },
    history: [],
    snapshot: {
      state: { phase: 'active', round: 1 },
      map: { width: 10, height: 8, obstacles: {}, occupants: {} },
      units: [
        {
          uid: 'a',
          serial: 'Y1',
          name: '星焰先锋',
          team: 'Y',
          coord: 'B3',
          hp: 100,
          hp_max: 100,
          mp: 30,
          mp_max: 40,
          san: 60,
          life_state: 'active',
          summon: false,
          representative: 'a',
          group_count: 1,
          statuses: [],
          buffs: [],
          inventory: [],
          controller: 'ai',
          actions: {},
          phase: 1,
          reaction_choices: ['dodge', 'counter'],
        },
        {
          uid: 'b',
          serial: 'Y2',
          name: '霜月守卫',
          team: 'X',
          coord: 'H3',
          hp: 100,
          hp_max: 100,
          mp: 30,
          mp_max: 40,
          san: 60,
          life_state: 'active',
          summon: false,
          representative: 'b',
          group_count: 1,
          statuses: [],
          buffs: [],
          inventory: [],
          controller: 'ai',
          actions: {},
          phase: 1,
          reaction_choices: ['dodge', 'counter'],
        },
      ],
      initiative: [],
      turn: { uid: 'a', controller: 'ai', skills: [] },
      effects: [],
      graveyard: [],
      reaction: null,
      result: null,
    },
  });

  const state = {
    audioContexts: [],
    audioEvents: [],
    subpackagesLoaded: [],
    toasts: [],
    modals: [],
    vibrations: [],
    networkRequests: [],
    canvases: [],
    mainCanvasSpy: null,
    failSrcPattern: cfg.failSrcPattern || null,
    failSubpackages: cfg.failSubpackages || false,
    autoConfirmModal: cfg.autoConfirmModal !== false,
    handlers: {
      touchStart: [],
      touchMove: [],
      touchEnd: [],
      touchCancel: [],
      show: [],
      hide: [],
      audioInterruptBegin: [],
      audioInterruptEnd: [],
      resize: [],
      share: [],
    },
    activeMatch: makeMatch('lobby4', 'standard'),
    activeClassicRoom: makeClassicRoom(),
    rooms: [
      {
        code: 'R12345',
        name: '星序联机测试房',
        status: 'waiting',
        mode: 'pvp_room',
        ruleset: 'standard',
        arena_preset: 'star_arena',
        max_players: 4,
        fill_bots: true,
        prep_duration: 30,
        auto_step: false,
        member_count: 1,
        host_name: defaultAccount.display_name,
        host_id: defaultAccount.id,
        host_account_id: defaultAccount.id,
        my_account_id: defaultAccount.id,
        my_commander_id: null,
        is_host: true,
        is_member: true,
        invite_urls: [],
        updated_at: 1700000000,
        match: null,
        members: [
          {
            account_id: defaultAccount.id,
            username: defaultAccount.username,
            display_name: defaultAccount.display_name,
            id: defaultAccount.id,
            name: defaultAccount.display_name,
            ready: true,
            is_host: true,
            is_ai: false,
          },
        ],
      },
    ],
    routeOverrides: cfg.routeOverrides || {},
  };

  let isMainCanvas = true;

  const resolveRoute = (reqPath, method, data) => {
    const cleanPath = String(reqPath || '').split('?')[0];
    if (typeof state.routeOverrides[cleanPath] === 'function') {
      return state.routeOverrides[cleanPath](reqPath, method, data);
    }
    if (cleanPath in state.routeOverrides) {
      return state.routeOverrides[cleanPath];
    }
    if (cleanPath === '/api/pvp/ping') return { ok: true };
    if (cleanPath === '/api/ui/session') return { ok: true, session_id: 'sess_e2e' };
    if (cleanPath === '/api/ui/settings') return {};
    if (cleanPath === '/api/ui/catalog') return defaultCatalog;
    if (cleanPath === '/api/ui/autochess/auth/me' || cleanPath === '/api/ui/auth/me') {
      return isAuthenticated
        ? { ok: true, authenticated: true, account: defaultAccount }
        : { ok: true, authenticated: false, account: null };
    }
    if (cleanPath === '/api/ui/autochess/auth/wechat') {
      return {
        ok: true,
        authenticated: true,
        account: defaultAccount,
        auth_token: 'mock_wx_token',
        created: false,
      };
    }
    if (cleanPath === '/api/ui/autochess/catalog') return defaultCatalog;
    if (cleanPath === '/api/ui/autochess/leaderboard' || cleanPath === '/api/ui/autochess/ranked/leaderboard') {
      const entries = [
        { rank: 1, account_id: 'acc_king', username: 'king_ace', display_name: '星穹王者', total_lp: 2560, peak_lp: 2560, rank_info: { tier_id: 'king', full_label: '王者 ★3', division_label: '', king_level: 3 }, games: 32, wins: 25, firsts: 14, win_rate: 78.1 },
        { rank: 2, account_id: 'acc_dia', username: 'dia_mage', display_name: '幻月星使', total_lp: 1890, peak_lp: 1920, rank_info: { tier_id: 'diamond', full_label: '钻石 II', division_label: 'II', king_level: null }, games: 24, wins: 17, firsts: 7, win_rate: 70.8 },
        { rank: 3, account_id: 'acc_plat', username: 'plat_tact', display_name: '绯樱棋手', total_lp: 1380, peak_lp: 1410, rank_info: { tier_id: 'platinum', full_label: '铂金 II', division_label: 'II', king_level: null }, games: 20, wins: 13, firsts: 5, win_rate: 65.0 },
        { rank: 4, account_id: 'acc_e2e_1', username: 'e2e_commander', display_name: '星序测试官', total_lp: 920, peak_lp: 960, rank_info: { tier_id: 'gold', full_label: '黄金 III', division_label: 'III', king_level: null }, games: 12, wins: 7, firsts: 3, win_rate: 58.3 },
        { rank: 5, account_id: 'acc_sil', username: 'silver_wing', display_name: '晨曦翼卫', total_lp: 540, peak_lp: 580, rank_info: { tier_id: 'silver', full_label: '白银 III', division_label: 'III', king_level: null }, games: 10, wins: 5, firsts: 1, win_rate: 50.0 },
      ];
      return { items: entries, entries, total_players: 42, filtered_total: entries.length, my_rank: 4, my_entry: entries[3], tier_distribution: {} };
    }
    if (cleanPath === '/api/ui/autochess/ranked/matches' && method === 'POST') {
      state.activeMatch = makeMatch('ranked', data?.ruleset || 'standard');
      return { ok: true, resumed: false, match: state.activeMatch };
    }
    if (cleanPath === '/api/ui/autochess/matches' && method === 'GET') {
      return { matches: [] };
    }
    if (cleanPath === '/api/ui/autochess/matches' && method === 'POST') {
      state.activeMatch = makeMatch(data?.mode || 'lobby4', data?.ruleset || 'standard');
      return { ok: true, match: state.activeMatch };
    }
    if (/^\/api\/ui\/autochess\/matches\/[^/]+$/.test(cleanPath)) {
      return { ok: true, match: state.activeMatch };
    }
    if (/^\/api\/ui\/autochess\/matches\/[^/]+\/action$/.test(cleanPath)) {
      const action = data?.action;
      if (action === 'start_combat' || action === 'ready_combat') {
        const combatSnap = {
          round: 1,
          width: 10,
          height: 7,
          terrain: {},
          deploy_cols: {},
          units: [
            {
              uid: 'u_board_1',
              serial: 'Y1',
              name: '星焰先锋',
              team: 'Y',
              coord: 'B2',
              hp: 100,
              max_hp: 100,
              shield: 0,
              life_state: 'active',
            },
            {
              uid: 'enemy_1',
              serial: 'Y2',
              name: '幻象守卫',
              team: 'X',
              coord: 'H2',
              hp: 80,
              max_hp: 100,
              shield: 0,
              life_state: 'active',
            },
          ],
        };
        state.activeMatch = {
          ...state.activeMatch,
          phase: 'combat',
          live_snapshot: combatSnap,
          combat_frames: [
            {
              seq: 1,
              round: 1,
              actor_uid: 'u_board_1',
              team: 'Y',
              cmd: '',
              reason: '',
              lines: [],
              snapshot: combatSnap,
              presentation: [{ kind: 'move', uid: 'u_board_1', origin: 'A1', coord: 'B2', path: ['A1', 'B2'] }],
              vfx_events: [],
            },
          ],
        };
      } else if (action === 'resolve_combat') {
        state.activeMatch = {
          ...state.activeMatch,
          phase: 'prep',
          round_num: state.activeMatch.round_num + 1,
        };
      }
      return { ok: true, match: state.activeMatch, ui_events: [] };
    }
    if (cleanPath === '/api/ui/autochess/rooms' && method === 'GET') {
      return { rooms: state.rooms };
    }
    if (cleanPath === '/api/ui/autochess/rooms' && method === 'POST') {
      return { ok: true, room: state.rooms[0] };
    }
    if (cleanPath.startsWith('/api/ui/autochess/rooms/')) {
      return { ok: true, room: state.rooms[0] };
    }
    if (cleanPath === '/api/ui/classic/profile') {
      return { coins: 400, unlocked: ['Y1', 'Y2'], starters: ['Y1'], prices: {} };
    }
    if (cleanPath === '/api/ui/classic/catalog') return defaultCatalog;
    if (cleanPath === '/api/ui/classic/matches' && method === 'GET') return { matches: [] };
    if (cleanPath === '/api/ui/classic/matches' && method === 'POST') {
      state.activeClassicRoom = makeClassicRoom();
      return state.activeClassicRoom;
    }
    if (cleanPath === '/api/ui/tournaments') return { tournaments: [] };
    if (cleanPath.startsWith('/api/ui/classic/rooms/') || cleanPath.startsWith('/api/ui/rooms/')) {
      if (cleanPath.endsWith('/events')) {
        return {
          events: [],
          reset: false,
          running: true,
          speed: 1,
          controls: {},
          classic: state.activeClassicRoom.classic,
        };
      }
      return state.activeClassicRoom;
    }
    return { ok: true };
  };

  const wx = {
    getWindowInfo: () => ({
      windowWidth: winWidth,
      windowHeight: winHeight,
      pixelRatio,
      safeArea: {
        left: 0,
        right: winWidth,
        top: 0,
        bottom: winHeight,
        width: winWidth,
        height: winHeight,
      },
    }),
    getSystemInfoSync: () => ({
      windowWidth: winWidth,
      windowHeight: winHeight,
      pixelRatio,
      platform: 'devtools',
      safeArea: {
        left: 0,
        right: winWidth,
        top: 0,
        bottom: winHeight,
        width: winWidth,
        height: winHeight,
      },
    }),
    getMenuButtonBoundingClientRect: () => ({
      left: Math.max(0, winWidth - 100),
      right: Math.max(90, winWidth - 10),
      top: 8,
      bottom: 40,
      width: 90,
      height: 32,
    }),
    getLaunchOptionsSync: () => ({
      scene: 1001,
      query: cfg.launchQuery || {},
    }),
    createCanvas() {
      let canvas;
      if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
        canvas = document.createElement('canvas');
        canvas.width = winWidth;
        canvas.height = winHeight;
        if (isMainCanvas && document.body) {
          document.body.appendChild(canvas);
        }
      } else {
        const vctx = virtualCtxFactory();
        canvas = {
          width: winWidth,
          height: winHeight,
          getContext: (type) => (type === '2d' ? vctx : null),
        };
      }
      const origGetContext = canvas.getContext.bind(canvas);
      let wrappedCtx = null;
      canvas.getContext = function getSpiedContext(type) {
        if (type !== '2d') return origGetContext(type);
        if (!wrappedCtx) {
          const raw = origGetContext('2d');
          const { ctx, spy } = spyFactory(raw, { dpr: pixelRatio });
          wrappedCtx = ctx;
          if (!state.mainCanvasSpy) {
            state.mainCanvasSpy = spy;
          }
        }
        return wrappedCtx;
      };
      if (isMainCanvas) isMainCanvas = false;
      state.canvases.push(canvas);
      return canvas;
    },
    createImage() {
      const img =
        typeof document !== 'undefined' && typeof document.createElement === 'function'
          ? Object.assign(document.createElement('canvas'), { width: 64, height: 64 })
          : { width: 64, height: 64 };
      img._src = '';
      img.onload = null;
      img.onerror = null;
      Object.defineProperty(img, 'src', {
        configurable: true,
        get() {
          return this._src;
        },
        set(val) {
          this._src = String(val || '');
          if (typeof queueMicrotask === 'function') {
            queueMicrotask(() => {
              if (!cfg.failImages) this.onload?.();
              else this.onerror?.(new Error('mock image fail'));
            });
          }
        },
      });
      return img;
    },
    getStorageSync(key) {
      return storage.has(key) ? storage.get(key) : '';
    },
    setStorageSync(key, value) {
      storage.set(key, value);
    },
    removeStorageSync(key) {
      storage.delete(key);
    },
    onTouchStart: (cb) => {
      if (typeof cb === 'function') state.handlers.touchStart.push(cb);
    },
    onTouchMove: (cb) => {
      if (typeof cb === 'function') state.handlers.touchMove.push(cb);
    },
    onTouchEnd: (cb) => {
      if (typeof cb === 'function') state.handlers.touchEnd.push(cb);
    },
    onTouchCancel: (cb) => {
      if (typeof cb === 'function') state.handlers.touchCancel.push(cb);
    },
    onShow: (cb) => {
      if (typeof cb === 'function') state.handlers.show.push(cb);
    },
    onHide: (cb) => {
      if (typeof cb === 'function') state.handlers.hide.push(cb);
    },
    onAudioInterruptionBegin: (cb) => {
      if (typeof cb === 'function') state.handlers.audioInterruptBegin.push(cb);
    },
    onAudioInterruptionEnd: (cb) => {
      if (typeof cb === 'function') state.handlers.audioInterruptEnd.push(cb);
    },
    onWindowResize: (cb) => {
      if (typeof cb === 'function') state.handlers.resize.push(cb);
    },
    showShareMenu: () => {},
    onShareAppMessage: (cb) => {
      if (typeof cb === 'function') state.handlers.share.push(cb);
    },
    createInnerAudioContext() {
      const id = nextAudioId++;
      const canplayCbs = [];
      const errorCbs = [];
      const endedCbs = [];
      const playCbs = [];
      const pauseCbs = [];
      const stopCbs = [];
      const ctxObj = {
        id,
        _src: '',
        _volume: 1,
        autoplay: false,
        loop: false,
        obeyMuteSwitch: true,
        paused: true,
        destroyed: false,
        currentTime: 0,
        duration: 120,
        playCount: 0,
        pauseCount: 0,
        stopCount: 0,
        get src() {
          return this._src;
        },
        set src(val) {
          this._src = String(val || '');
          state.audioEvents.push({
            type: 'src',
            id: this.id,
            src: this._src,
            volume: this._volume,
            loop: this.loop,
            t: Date.now(),
          });
          const pat = state.failSrcPattern;
          const matchesFail =
            pat &&
            (pat instanceof RegExp
              ? pat.test(this._src)
              : typeof pat === 'object' && pat.source
                ? new RegExp(pat.source, pat.flags || '').test(this._src)
                : this._src.includes(String(pat)));
          queueMicrotask(() => {
            if (this.destroyed) return;
            if (matchesFail) {
              for (const fn of errorCbs) fn({ errMsg: 'mock audio error', errCode: -1 });
            } else {
              for (const fn of canplayCbs) fn();
              if (this.autoplay) this.play();
            }
          });
        },
        get volume() {
          return this._volume;
        },
        set volume(v) {
          this._volume = Number(v);
          state.audioEvents.push({
            type: 'volume',
            id: this.id,
            src: this._src,
            volume: this._volume,
            loop: this.loop,
            t: Date.now(),
          });
        },
        onCanplay: (fn) => canplayCbs.push(fn),
        offCanplay: (fn) => {
          const i = canplayCbs.indexOf(fn);
          if (i >= 0) canplayCbs.splice(i, 1);
        },
        onError: (fn) => errorCbs.push(fn),
        offError: (fn) => {
          const i = errorCbs.indexOf(fn);
          if (i >= 0) errorCbs.splice(i, 1);
        },
        onEnded: (fn) => endedCbs.push(fn),
        triggerEnded() {
          if (this.destroyed) return;
          this.paused = true;
          state.audioEvents.push({
            type: 'ended',
            id: this.id,
            src: this._src,
            volume: this._volume,
            loop: this.loop,
            t: Date.now(),
          });
          for (const fn of endedCbs) fn();
        },
        onPlay: (fn) => playCbs.push(fn),
        onPause: (fn) => pauseCbs.push(fn),
        onStop: (fn) => stopCbs.push(fn),
        play() {
          if (this.destroyed) return;
          this.paused = false;
          this.playCount += 1;
          state.audioEvents.push({
            type: 'play',
            id: this.id,
            src: this._src,
            volume: this._volume,
            loop: this.loop,
            t: Date.now(),
          });
          for (const fn of playCbs) fn();
        },
        pause() {
          this.paused = true;
          this.pauseCount += 1;
          state.audioEvents.push({
            type: 'pause',
            id: this.id,
            src: this._src,
            volume: this._volume,
            loop: this.loop,
            t: Date.now(),
          });
          for (const fn of pauseCbs) fn();
        },
        stop() {
          this.paused = true;
          this.currentTime = 0;
          this.stopCount += 1;
          state.audioEvents.push({
            type: 'stop',
            id: this.id,
            src: this._src,
            volume: this._volume,
            loop: this.loop,
            t: Date.now(),
          });
          for (const fn of stopCbs) fn();
        },
        seek(pos) {
          this.currentTime = Number(pos) || 0;
        },
        destroy() {
          this.destroyed = true;
          this.paused = true;
          state.audioEvents.push({
            type: 'destroy',
            id: this.id,
            src: this._src,
            volume: this._volume,
            loop: this.loop,
            t: Date.now(),
          });
        },
      };
      state.audioContexts.push(ctxObj);
      state.audioEvents.push({ type: 'create', id, src: '', volume: 1, loop: false, t: Date.now() });
      return ctxObj;
    },
    loadSubpackage(options) {
      const name = options?.name || options?.root || '';
      state.subpackagesLoaded.push({ name, root: options?.root || name, t: Date.now() });
      const shouldFail =
        state.failSubpackages === true ||
        (Array.isArray(state.failSubpackages) && state.failSubpackages.includes(name));
      queueMicrotask(() => {
        if (shouldFail) {
          options?.fail?.({ errMsg: `loadSubpackage:fail ${name}` });
        } else {
          options?.success?.({ errMsg: `loadSubpackage:ok ${name}` });
        }
        options?.complete?.();
      });
      return { onProgressUpdate: () => {} };
    },
    showModal(options) {
      state.modals.push({ title: options?.title || '', content: options?.content || '' });
      queueMicrotask(() => {
        options?.success?.({ confirm: Boolean(state.autoConfirmModal), cancel: !state.autoConfirmModal });
      });
    },
    showToast(options) {
      state.toasts.push(options?.title || '');
      options?.success?.({});
    },
    vibrateShort(options) {
      state.vibrations.push(options?.type || 'light');
      options?.success?.({});
    },
    login(options) {
      queueMicrotask(() => options?.success?.({ code: 'mock_wx_code' }));
    },
    request(options) {
      const url = String(options?.url || '');
      const method = String(options?.method || 'GET').toUpperCase();
      state.networkRequests.push({ transport: 'request', url, method, data: options?.data });
      queueMicrotask(() => {
        let reqPath = url;
        try {
          if (url.startsWith('http')) reqPath = new URL(url).pathname;
        } catch {
          /* keep raw */
        }
        const data = resolveRoute(reqPath, method, options?.data);
        options?.success?.({ statusCode: 200, data });
      });
    },
    cloud: {
      DYNAMIC_CURRENT_ENV: 'mock-env',
      init() {},
      callContainer(options) {
        const reqPath = String(options?.path || '');
        const method = String(options?.method || 'GET').toUpperCase();
        state.networkRequests.push({ transport: 'callContainer', path: reqPath, method, data: options?.data });
        queueMicrotask(() => {
          const data = resolveRoute(reqPath, method, options?.data);
          options?.success?.({ statusCode: 200, data });
        });
      },
    },
  };

  const makeTouch = (id, x, y) => ({
    changedTouches: [{ identifier: id, clientX: x, clientY: y, pageX: x, pageY: y }],
    touches: [{ identifier: id, clientX: x, clientY: y, pageX: x, pageY: y }],
    timeStamp: Date.now(),
  });

  const controller = {
    state,
    storage,
    tap(x, y) {
      const id = nextTouchId++;
      const evt = makeTouch(id, x, y);
      for (const fn of state.handlers.touchStart) fn(evt);
      for (const fn of state.handlers.touchEnd) fn(evt);
    },
    hold(x, y, durationMs = 500) {
      const id = nextTouchId++;
      const evt = makeTouch(id, x, y);
      for (const fn of state.handlers.touchStart) fn(evt);
      return new Promise((resolve) => {
        setTimeout(() => {
          for (const fn of state.handlers.touchEnd) fn(evt);
          resolve();
        }, durationMs);
      });
    },
    async holdText(matcher, durationMs = 500) {
      const spy = state.mainCanvasSpy;
      if (!spy) throw new Error('No mainCanvasSpy attached');
      const hit = spy.findText(matcher);
      if (!hit) {
        const available = spy.getFrameTexts().map((t) => t.text).slice(-40);
        throw new Error(`Label ${String(matcher)} not rendered on canvas. Sample: ${JSON.stringify(available)}`);
      }
      await controller.hold(hit.clientX, hit.clientY, durationMs);
      return hit;
    },
    drag(x0, y0, x1, y1, steps = 4) {
      const id = nextTouchId++;
      const startEvt = makeTouch(id, x0, y0);
      for (const fn of state.handlers.touchStart) fn(startEvt);
      for (let i = 1; i <= steps; i++) {
        const px = x0 + ((x1 - x0) * i) / steps;
        const py = y0 + ((y1 - y0) * i) / steps;
        const mv = makeTouch(id, px, py);
        for (const fn of state.handlers.touchMove) fn(mv);
      }
      const endEvt = makeTouch(id, x1, y1);
      for (const fn of state.handlers.touchEnd) fn(endEvt);
    },
    tapText(matcher) {
      const spy = state.mainCanvasSpy;
      if (!spy) throw new Error('No mainCanvasSpy attached');
      const hit = spy.findText(matcher);
      if (!hit) {
        const available = spy
          .getFrameTexts()
          .map((t) => t.text)
          .slice(-40);
        throw new Error(`Label ${String(matcher)} not rendered on canvas. Sample: ${JSON.stringify(available)}`);
      }
      controller.tap(hit.clientX, hit.clientY);
      return hit;
    },
    tapRowButton(labelMatcher) {
      const spy = state.mainCanvasSpy;
      if (!spy) throw new Error('No mainCanvasSpy attached');
      const label = spy.findText(labelMatcher);
      if (!label) {
        const available = spy.getFrameTexts().map((t) => t.text).slice(-40);
        throw new Error(`Row label ${String(labelMatcher)} not rendered on canvas. Sample: ${JSON.stringify(available)}`);
      }
      const list = spy.getFrameTexts();
      const labelIdx = list.lastIndexOf(label);
      const afterLabel = labelIdx >= 0 ? list.slice(labelIdx + 1) : list;
      const matchesRowBtn = (item) =>
        item !== label &&
        Math.abs(item.clientY - label.clientY) <= 18 &&
        item.clientX > label.clientX + 40;
      const btnText = afterLabel.find(matchesRowBtn) || [...list].reverse().find(matchesRowBtn);
      const tx = btnText ? btnText.clientX : 778;
      const ty = btnText ? btnText.clientY : label.clientY;
      controller.tap(tx, ty);
      return { label, buttonText: btnText?.text || null, x: tx, y: ty };
    },
    emitHide() {
      for (const fn of state.handlers.hide) fn();
    },
    emitShow(query = {}) {
      for (const fn of state.handlers.show) fn({ scene: 1001, query });
    },
    emitAudioInterruptBegin() {
      for (const fn of state.handlers.audioInterruptBegin) fn();
    },
    emitAudioInterruptEnd() {
      for (const fn of state.handlers.audioInterruptEnd) fn();
    },
    emitBgmEnded() {
      const bgm = state.audioContexts.find((c) => c.src.includes('.mp3'));
      if (bgm && typeof bgm.triggerEnded === 'function') {
        bgm.triggerEnded();
      }
    },
    emitResize(w, h) {
      for (const fn of state.handlers.resize) fn({ windowWidth: w, windowHeight: h });
    },
  };

  return { wx, controller };
}

function installGlobalWx(options = {}) {
  const { wx, controller } = buildWxMockRuntime(
    options,
    createCanvas2DSpy,
    createVirtualCanvas2DContext
  );
  global.wx = wx;
  global.__wxMock = controller;
  return { wx, controller };
}

function getBrowserWxInitScript(options = {}) {
  const serializedOpts = JSON.stringify({
    windowWidth: options.windowWidth || 1280,
    windowHeight: options.windowHeight || 720,
    pixelRatio: options.pixelRatio || 1,
    initialStorage: options.initialStorage || {},
    failSrcPattern:
      options.failSrcPattern instanceof RegExp
        ? { source: options.failSrcPattern.source, flags: options.failSrcPattern.flags }
        : options.failSrcPattern || null,
    failSubpackages: options.failSubpackages || false,
    autoConfirmModal: options.autoConfirmModal !== false,
    launchQuery: options.launchQuery || {},
    account: options.account || null,
    authenticated: options.authenticated !== false,
    routeOverrides: options.routeOverrides || {},
  });
  return `(() => {
    const createCanvas2DSpy = ${createCanvas2DSpy.toString()};
    const createVirtualCanvas2DContext = ${createVirtualCanvas2DContext.toString()};
    const buildWxMockRuntime = ${buildWxMockRuntime.toString()};
    const rawOpts = ${serializedOpts};
    const { wx, controller } = buildWxMockRuntime(rawOpts, createCanvas2DSpy, createVirtualCanvas2DContext);
    window.wx = wx;
    window.__wxMock = controller;
    window.__rafCallbacks = 0;
    const origRaf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => {
      window.__rafCallbacks += 1;
      return origRaf(cb);
    };
  })();`;
}

async function bootMiniGameDistInPage(page, repoRoot, wxOptions = {}) {
  const fs = require('node:fs');
  const path = require('node:path');
  const distPath = path.join(repoRoot, 'minigame', 'dist', 'game.js');
  if (!fs.existsSync(distPath)) {
    throw new Error(`Missing built MiniGame bundle: ${distPath}. Run npm --prefix minigame run build.`);
  }
  const distCode = fs.readFileSync(distPath, 'utf8');
  const errors = [];
  const consoleErrors = [];
  page.on('pageerror', (err) => errors.push(err?.message || String(err)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  await page.setContent('<style>body{margin:0;background:#0e1120}canvas{display:block}</style>');
  await page.evaluate(getBrowserWxInitScript(wxOptions));
  await page.addScriptTag({ content: distCode });
  await page.waitForFunction(
    () => Boolean(window.__wxMock?.state?.mainCanvasSpy?.frameCount >= 1),
    null,
    { timeout: 10000 }
  );
  return { errors, consoleErrors };
}

module.exports = {
  buildWxMockRuntime,
  installGlobalWx,
  getBrowserWxInitScript,
  bootMiniGameDistInPage,
};
