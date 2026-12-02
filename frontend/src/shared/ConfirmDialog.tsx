import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, HelpCircle, Trash2, X } from 'lucide-react';
import { browserAudio } from './browserAudio';
import { IconButton } from './ui';

export type ConfirmTone = 'default' | 'warning' | 'danger';

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: ConfirmTone;
}

export type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

interface PendingConfirm extends ConfirmOptions {
  resolve: (value: boolean) => void;
}

const ConfirmContext = createContext<ConfirmFn>(() => Promise.resolve(false));

export function ConfirmDialogProvider({ children }: { children: ReactNode }) {
  const activeRef = useRef<PendingConfirm | null>(null);
  const queueRef = useRef<PendingConfirm[]>([]);
  const [current, setCurrent] = useState<PendingConfirm | null>(null);
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const confirmBtnRef = useRef<HTMLButtonElement | null>(null);

  const confirm = useCallback<ConfirmFn>(options => {
    return new Promise<boolean>(resolve => {
      const entry: PendingConfirm = { ...options, resolve };
      if (activeRef.current) {
        queueRef.current.push(entry);
        return;
      }
      activeRef.current = entry;
      setCurrent(entry);
      browserAudio.playMenuCue('menu_open');
    });
  }, []);

  const settle = useCallback((accepted: boolean) => {
    const active = activeRef.current;
    if (!active) return;
    const next = queueRef.current.shift() ?? null;
    activeRef.current = next;
    setCurrent(next);
    browserAudio.playMenuCue(accepted ? 'menu_tab' : 'menu_close');
    active.resolve(accepted);
    if (next) {
      browserAudio.playMenuCue('menu_open');
    }
  }, []);

  useEffect(() => {
    if (!current) return;
    const tone = current.tone ?? 'default';
    const focusTarget = tone === 'danger' ? cancelBtnRef.current : confirmBtnRef.current;
    focusTarget?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        settle(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [current, settle]);

  useEffect(() => {
    return () => {
      if (activeRef.current) {
        activeRef.current.resolve(false);
        activeRef.current = null;
      }
      for (const item of queueRef.current) {
        item.resolve(false);
      }
      queueRef.current = [];
    };
  }, []);

  const tone = current?.tone ?? 'default';
  const ToneIcon = tone === 'danger' ? Trash2 : tone === 'warning' ? AlertTriangle : HelpCircle;

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {current && (
        <div
          className="modal-scrim confirm-scrim"
          onClick={() => settle(false)}
        >
          <section
            className={`modal confirm-modal confirm-tone-${tone}`}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-dialog-title"
            aria-describedby="confirm-dialog-message"
            onClick={e => e.stopPropagation()}
          >
            <header>
              <div className="confirm-title-group">
                <span className="confirm-icon" aria-hidden="true">
                  <ToneIcon size={18} />
                </span>
                <h2 id="confirm-dialog-title">{current.title}</h2>
              </div>
              <IconButton
                className="modal-close-btn"
                title="关闭"
                onClick={() => settle(false)}
              >
                <X size={19} />
              </IconButton>
            </header>
            <p id="confirm-dialog-message" className="confirm-message">
              {current.message}
            </p>
            <div className="modal-actions">
              <button
                ref={cancelBtnRef}
                type="button"
                className="button"
                onClick={() => settle(false)}
              >
                {current.cancelLabel ?? '取消'}
              </button>
              <button
                ref={confirmBtnRef}
                type="button"
                className={`button ${tone === 'danger' ? 'danger' : 'primary'}`}
                onClick={() => settle(true)}
              >
                {current.confirmLabel ?? '确认'}
              </button>
            </div>
          </section>
        </div>
      )}
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): ConfirmFn {
  return useContext(ConfirmContext);
}
