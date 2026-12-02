import { useEffect, useState } from 'react';
import { Check, Heart, Sparkles, Users, X } from 'lucide-react';
import type { AutoChessRuleset } from './types';

export type PracticePlayerCount = 4 | 6 | 8 | 10;

interface PracticeOption {
  count: PracticePlayerCount;
  badge: string;
  title: string;
  hp: number;
  poolNote: string;
  desc: string;
  accent: 'violet' | 'emerald' | 'amber' | 'rose';
}

const PRACTICE_OPTIONS: PracticeOption[] = [
  {
    count: 4,
    badge: '快节奏',
    title: '4 人演习',
    hp: 58,
    poolNote: '标准紧凑池',
    desc: '1 玩家 + 3 名经典策略 AI，快速试阵与追三星',
    accent: 'violet',
  },
  {
    count: 6,
    badge: '中规模',
    title: '6 人演习',
    hp: 60,
    poolNote: '中等扩容池',
    desc: '1 玩家 + 5 名流派 AI，兼顾运营节奏与卡池博弈',
    accent: 'emerald',
  },
  {
    count: 8,
    badge: '排位同规',
    title: '8 人演习',
    hp: 62,
    poolNote: '排位同款池',
    desc: '1 玩家 + 7 名差异化流派 AI，完整模拟排位赛体验',
    accent: 'amber',
  },
  {
    count: 10,
    badge: '大混战',
    title: '10 人演习',
    hp: 65,
    poolNote: '高容量大池',
    desc: '1 玩家 + 9 名流派 AI 同台角逐，长线后期极限构筑',
    accent: 'rose',
  },
];

interface Props {
  open: boolean;
  ruleset: AutoChessRuleset;
  arenaName: string;
  aiStrength: number;
  busy: boolean;
  onAiStrengthChange: (strength: number) => void;
  onClose: () => void;
  onConfirm: (playerCount: PracticePlayerCount) => void;
  onCue?: (cue: 'menu_hover' | 'menu_tab' | 'menu_close') => void;
}

export function AutoChessPracticeModal({
  open,
  ruleset,
  arenaName,
  aiStrength,
  busy,
  onAiStrengthChange,
  onClose,
  onConfirm,
  onCue,
}: Props) {
  const [selectedCount, setSelectedCount] = useState<PracticePlayerCount | null>(null);

  useEffect(() => {
    if (!open) return;
    setSelectedCount(null);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onCue?.('menu_close');
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onClose, onCue]);

  if (!open) return null;

  const isHalfHs = ruleset === 'half_hs';

  return (
    <div
      className="ac-modal-backdrop ac-practice-backdrop"
      onClick={() => {
        if (busy) return;
        onCue?.('menu_close');
        onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="选择演习人数"
    >
      <div className="ac-modal ac-practice-modal" onClick={e => e.stopPropagation()}>
        <div className="ac-practice-hero">
          <div className="ac-practice-hero-main">
            <div className="ac-practice-eyebrow">
              <span className={`ac-practice-ruleset-pill ${isHalfHs ? 'half-hs' : ''}`}>
                {isHalfHs ? '半变身规则' : '标准规则'}
              </span>
              <span className="ac-practice-arena-pill">{arenaName}</span>
            </div>
            <h3>
              <Users size={18} style={{ verticalAlign: '-3px', marginRight: 7 }} />
              {isHalfHs ? '选择半变身演习人数' : '选择 AI 演习大厅人数'}
            </h3>
            <p>人数未预先锁定，请选择本局规模后立即开战；共享卡池与初始血量将随人数自动适配。</p>
          </div>
          <button
            type="button"
            className="ac-practice-close"
            aria-label="关闭选择人数窗口"
            disabled={busy}
            onClick={() => {
              onCue?.('menu_close');
              onClose();
            }}
          >
            <X size={16} />
          </button>
        </div>

        <div className="ac-practice-grid" role="radiogroup" aria-label="对局人数">
          {PRACTICE_OPTIONS.map(opt => {
            const active = selectedCount === opt.count;
            return (
              <button
                key={opt.count}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={busy}
                className={`ac-practice-card ac-practice-accent-${opt.accent}${active ? ' active' : ''}`}
                onMouseEnter={() => onCue?.('menu_hover')}
                onClick={() => {
                  onCue?.('menu_tab');
                  setSelectedCount(opt.count);
                }}
              >
                <div className="ac-practice-card-top">
                  <div className="ac-practice-num-wrap">
                    <span className="ac-practice-num">{opt.count}</span>
                    <span className="ac-practice-unit">人局</span>
                  </div>
                  <span className="ac-practice-tag">{opt.badge}</span>
                </div>
                <p className="ac-practice-desc">{opt.desc}</p>
                <div className="ac-practice-meta">
                  <span>
                    <Heart size={12} style={{ verticalAlign: '-2px', marginRight: 3 }} />
                    {opt.hp} HP
                  </span>
                  <span>{opt.poolNote}</span>
                </div>
                <span className="ac-practice-check" aria-hidden="true">
                  {active && <Check size={13} strokeWidth={3} />}
                </span>
              </button>
            );
          })}
        </div>

        <div className="ac-practice-strength">
          <div className="ac-practice-strength-head">
            <span>对手运营水平</span>
            <strong>{aiStrength} / 100</strong>
          </div>
          <input
            aria-label="演习对手运营水平"
            type="range"
            min={0}
            max={100}
            step={5}
            value={aiStrength}
            disabled={busy}
            onChange={e => onAiStrengthChange(Number(e.target.value))}
          />
          <small>各档棋子使用相同的行动 AI，差异来自经济、升人口与阵容构筑决策。</small>
        </div>

        <div className="ac-practice-footer">
          <span className="ac-practice-hint">
            {selectedCount
              ? `已选定 ${selectedCount} 人演习 · 前 ${selectedCount / 2} 名计入前半段战绩`
              : '请先点击上方卡片选择 4 / 6 / 8 / 10 人'}
          </span>
          <div className="ac-practice-actions">
            <button
              type="button"
              className="button subtle"
              disabled={busy}
              onClick={() => {
                onCue?.('menu_close');
                onClose();
              }}
            >
              取消
            </button>
            <button
              type="button"
              className="button primary ac-practice-confirm-btn"
              disabled={busy || selectedCount === null}
              onClick={() => {
                if (selectedCount !== null) onConfirm(selectedCount);
              }}
            >
              <Sparkles size={15} />
              {selectedCount ? `开启 ${selectedCount} 人演习` : '请选择人数'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
