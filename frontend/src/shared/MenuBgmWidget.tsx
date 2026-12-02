import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Music, RefreshCw, SkipForward, Volume2, VolumeX } from 'lucide-react';
import { BGM_TRACKS, getBgmTrack } from './bgm';
import { useAppAudio } from './browserAudio';

export interface MenuBgmWidgetProps {
  variant: 'classic' | 'autochess';
}

export function MenuBgmWidget({ variant }: MenuBgmWidgetProps) {
  const audio = useAppAudio();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const activeTrack = getBgmTrack(audio.activeTrackId);
  const shortTitle = activeTrack.title.replace(/（Inst\.）/g, '');
  const awaitingUnlock = audio.prefs.enabled && audio.prefs.volume > 0 && !audio.playing;
  const isPlaying = audio.prefs.enabled && audio.prefs.volume > 0 && audio.playing;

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

  const handleTogglePopover = () => {
    audio.playMenuCue(open ? 'menu_close' : 'menu_open');
    setOpen(v => !v);
  };

  const handleCycle = () => {
    audio.playMenuCue('menu_tab');
    audio.cycleTrack();
  };

  const isClassic = variant === 'classic';
  const toggleBtnClass = isClassic
    ? `button subtle compact-button bgm-quick-toggle ${audio.prefs.enabled ? 'active' : ''} ${awaitingUnlock ? 'awaiting' : ''}`
    : `button subtle compact-button ac-topbar-bgm-btn ${audio.prefs.enabled ? 'active' : ''} ${awaitingUnlock ? 'awaiting' : ''}`;
  const nextBtnClass = isClassic
    ? 'icon-button bgm-quick-next'
    : 'button subtle compact-button ac-topbar-bgm-next';
  const menuBtnClass = isClassic
    ? `icon-button bgm-quick-menu ${open ? 'open' : ''}`
    : `button subtle compact-button ac-topbar-bgm-menu ${open ? 'open' : ''}`;

  const toggleTitle = !audio.prefs.enabled
    ? '开启背景音乐'
    : awaitingUnlock
      ? `点击开启星序原声：${activeTrack.title}`
      : `静音背景音乐（当前：${activeTrack.title}）`;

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
        onClick={handlePrimaryToggle}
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
