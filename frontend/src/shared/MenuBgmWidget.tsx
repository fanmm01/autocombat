import { useEffect, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Check,
  ChevronDown,
  Music,
  RefreshCw,
  Repeat,
  Repeat1,
  Shuffle,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  BGM_LOOP_MODE_LABELS,
  BGM_TRACKS,
  getBgmTrack,
  type BgmLoopMode,
} from './bgm';
import { useAppAudio } from './browserAudio';

const BGM_LONG_PRESS_MS = 450;
const BGM_LONG_PRESS_MOVE_PX = 10;

function LoopModeIcon({ mode, size = 14 }: { mode: BgmLoopMode; size?: number }) {
  if (mode === 'single') return <Repeat1 size={size} />;
  if (mode === 'shuffle') return <Shuffle size={size} />;
  return <Repeat size={size} />;
}

export interface MenuBgmWidgetProps {
  variant: 'classic' | 'autochess';
}

export function MenuBgmWidget({ variant }: MenuBgmWidgetProps) {
  const audio = useAppAudio();
  const [open, setOpen] = useState(false);
  const [holding, setHolding] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdOriginRef = useRef<{ x: number; y: number } | null>(null);
  const longPressHandledRef = useRef(false);
  const activeTrack = getBgmTrack(audio.activeTrackId);
  const shortTitle = activeTrack.title.replace(/（Inst\.）/g, '');
  const awaitingUnlock = audio.prefs.enabled && audio.prefs.volume > 0 && !audio.playing;
  const isPlaying = audio.prefs.enabled && audio.prefs.volume > 0 && audio.playing;

  const clearHold = () => {
    if (holdTimerRef.current !== null) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    holdOriginRef.current = null;
    setHolding(false);
  };

  useEffect(() => () => clearHold(), []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        audio.playMenuCue('menu_close');
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        audio.playMenuCue('menu_close');
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, audio]);

  const handlePrimaryToggle = () => {
    audio.playMenuCue('menu_tab');
    if (awaitingUnlock || audio.wasJustUnlocked()) {
      audio.setEnabled(true);
      return;
    }
    audio.toggleEnabled();
  };

  const handlePrimaryPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    clearHold();
    longPressHandledRef.current = false;
    holdOriginRef.current = { x: e.clientX, y: e.clientY };
    setHolding(true);
    holdTimerRef.current = setTimeout(() => {
      holdTimerRef.current = null;
      holdOriginRef.current = null;
      longPressHandledRef.current = true;
      setHolding(false);
      audio.playMenuCue('menu_open');
      setOpen(true);
    }, BGM_LONG_PRESS_MS);
  };

  const handlePrimaryPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const origin = holdOriginRef.current;
    if (!origin) return;
    if (Math.hypot(e.clientX - origin.x, e.clientY - origin.y) > BGM_LONG_PRESS_MOVE_PX) {
      clearHold();
    }
  };

  const handlePrimaryClick = (e: MouseEvent<HTMLButtonElement>) => {
    if (longPressHandledRef.current) {
      longPressHandledRef.current = false;
      e.preventDefault();
      return;
    }
    handlePrimaryToggle();
  };

  const handlePrimaryContextMenu = (e: MouseEvent<HTMLButtonElement>) => {
    if (holding || longPressHandledRef.current) {
      e.preventDefault();
    }
  };

  const handleTogglePopover = () => {
    audio.playMenuCue(open ? 'menu_close' : 'menu_open');
    setOpen(v => !v);
  };

  const handleCycle = () => {
    audio.playMenuCue('menu_tab');
    audio.cycleTrack();
  };

  const handleCycleLoopMode = () => {
    audio.playMenuCue('menu_tab');
    audio.cycleLoopMode();
  };

  const loopModeLabel = BGM_LOOP_MODE_LABELS[audio.prefs.loopMode];
  const isClassic = variant === 'classic';
  const toggleBtnClass = isClassic
    ? `button subtle compact-button bgm-quick-toggle ${audio.prefs.enabled ? 'active' : ''} ${awaitingUnlock ? 'awaiting' : ''} ${holding ? 'holding' : ''}`
    : `button subtle compact-button ac-topbar-bgm-btn ${audio.prefs.enabled ? 'active' : ''} ${awaitingUnlock ? 'awaiting' : ''} ${holding ? 'holding' : ''}`;
  const modeBtnClass = isClassic
    ? `icon-button bgm-quick-mode ${audio.prefs.loopMode !== 'sequence' ? 'active' : ''}`
    : `button subtle compact-button ac-topbar-bgm-mode ${audio.prefs.loopMode !== 'sequence' ? 'active' : ''}`;
  const nextBtnClass = isClassic
    ? 'icon-button bgm-quick-next'
    : 'button subtle compact-button ac-topbar-bgm-next';
  const menuBtnClass = isClassic
    ? `icon-button bgm-quick-menu ${open ? 'open' : ''}`
    : `button subtle compact-button ac-topbar-bgm-menu ${open ? 'open' : ''}`;

  const toggleTitle = !audio.prefs.enabled
    ? '开启背景音乐（长按展开 BGM 列表）'
    : awaitingUnlock
      ? `点击开启星序原声：${activeTrack.title}（长按展开 BGM 列表）`
      : `静音背景音乐（当前：${activeTrack.title} · 长按展开 BGM 列表）`;

  const toggleAriaLabel = !audio.prefs.enabled
    ? '开启背景音乐'
    : awaitingUnlock
      ? '开启背景音乐'
      : '静音背景音乐';

  const labelText = !audio.prefs.enabled
    ? isClassic
      ? 'BGM 静音'
      : 'BGM：关'
    : awaitingUnlock
      ? isClassic
        ? '轻触开原声'
        : 'BGM：待开启'
      : isClassic
        ? shortTitle
        : `BGM：${shortTitle}`;

  return (
    <div
      ref={rootRef}
      className={`bgm-quick-group bgm-widget-${variant} ${open ? 'popover-open' : ''}`}
      role="group"
      aria-label="背景音乐快捷控制"
    >
      <button
        type="button"
        className={toggleBtnClass}
        onMouseEnter={() => audio.playMenuCue('menu_hover')}
        onPointerDown={handlePrimaryPointerDown}
        onPointerMove={handlePrimaryPointerMove}
        onPointerUp={clearHold}
        onPointerCancel={clearHold}
        onPointerLeave={clearHold}
        onContextMenu={handlePrimaryContextMenu}
        onClick={handlePrimaryClick}
        title={toggleTitle}
        aria-label={toggleAriaLabel}
      >
        {isPlaying ? (
          <span className="bgm-eq" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
        ) : awaitingUnlock ? (
          <span className="bgm-ready-dot" aria-hidden="true">
            <Volume2 size={14} />
          </span>
        ) : (
          <VolumeX size={15} />
        )}
        <span>{labelText}</span>
      </button>

      <button
        type="button"
        className={modeBtnClass}
        onMouseEnter={() => audio.playMenuCue('menu_hover')}
        onClick={handleCycleLoopMode}
        title={`播放模式：${loopModeLabel}（点击切换顺序播放 / 单曲循环 / 随机播放）`}
        aria-label={`播放模式：${loopModeLabel}`}
        data-loop-mode={audio.prefs.loopMode}
      >
        <LoopModeIcon mode={audio.prefs.loopMode} size={14} />
      </button>

      <button
        type="button"
        className={nextBtnClass}
        onMouseEnter={() => audio.playMenuCue('menu_hover')}
        onClick={handleCycle}
        title={`切换下一首背景音乐（当前：${activeTrack.title}）`}
        aria-label="切换下一首背景音乐"
      >
        <SkipForward size={14} />
      </button>

      <button
        type="button"
        className={menuBtnClass}
        onMouseEnter={() => audio.playMenuCue('menu_hover')}
        onClick={handleTogglePopover}
        title="展开星序原声点歌台"
        aria-label="展开星序原声点歌台"
        aria-expanded={open}
        aria-haspopup="dialog"
      >
        <ChevronDown size={14} />
      </button>

      {open && (
        <div className="bgm-popover" role="dialog" aria-label="星序原声点歌台">
          <div className="bgm-popover-head">
            <div className="bgm-popover-title">
              <Music size={14} />
              <strong>星序原声</strong>
              <small>{audio.prefs.mode === 'auto' ? '随场景自动切换' : '已固定播放'}</small>
            </div>
            <div className="bgm-popover-pills">
              <button
                type="button"
                className={`bgm-mode-pill ${audio.prefs.loopMode !== 'sequence' ? 'active' : ''}`}
                onMouseEnter={() => audio.playMenuCue('menu_hover')}
                onClick={handleCycleLoopMode}
                title={`当前：${loopModeLabel}，点击切换播放模式`}
                aria-label={`切换播放模式（当前：${loopModeLabel}）`}
              >
                <LoopModeIcon mode={audio.prefs.loopMode} size={11} />
                <span>{loopModeLabel}</span>
              </button>
              <button
                type="button"
                className={`bgm-mode-pill ${audio.prefs.mode === 'auto' ? 'active' : ''}`}
                onMouseEnter={() => audio.playMenuCue('menu_hover')}
                onClick={() => {
                  audio.playMenuCue('menu_tab');
                  if (audio.prefs.mode === 'auto') {
                    audio.setMode('manual');
                  } else {
                    audio.setAutoMode();
                  }
                }}
                title={audio.prefs.mode === 'auto' ? '当前随菜单与战斗场景自动切换原声' : '点击恢复随场景自动切换'}
              >
                <RefreshCw size={11} />
                <span>{audio.prefs.mode === 'auto' ? '自动场景' : '恢复自动'}</span>
              </button>
            </div>
          </div>

          <div className="bgm-track-list" role="listbox" aria-label="星序原声清单">
            {BGM_TRACKS.map(track => {
              const selected = audio.activeTrackId === track.id;
              return (
                <button
                  key={track.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className={`bgm-track-row ${selected ? 'active' : ''}`}
                  onMouseEnter={() => audio.playMenuCue('menu_hover')}
                  onClick={() => {
                    audio.playMenuCue('menu_tab');
                    audio.updatePrefs({ mode: 'manual', trackId: track.id, enabled: true });
                  }}
                >
                  <span className="bgm-track-indicator" aria-hidden="true">
                    {selected && isPlaying ? (
                      <span className="bgm-eq compact">
                        <i />
                        <i />
                        <i />
                      </span>
                    ) : selected ? (
                      <Check size={13} />
                    ) : (
                      <Music size={12} />
                    )}
                  </span>
                  <span className="bgm-track-copy">
                    <strong>{track.title}</strong>
                    <small>{track.style}</small>
                  </span>
                </button>
              );
            })}
          </div>

          <label className="bgm-popover-volume">
            <span>音量 {Math.round(audio.prefs.volume * 100)}%</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              aria-label="快捷音乐音量"
              value={audio.prefs.volume}
              onChange={e => audio.setVolume(Number(e.target.value))}
            />
          </label>
        </div>
      )}
    </div>
  );
}
