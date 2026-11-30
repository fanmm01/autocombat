import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Modal } from '../shared/ui';

const compactBattleQuery = '(max-width: 750px), (max-width: 1024px) and (max-height: 580px)';

export function useCompactBattle() {
  const [compact, setCompact] = useState(() => window.matchMedia(compactBattleQuery).matches);
  useEffect(() => {
    const media = window.matchMedia(compactBattleQuery);
    const update = () => setCompact(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return compact;
}

export function MobileBattlePanel({compact, open, title, onClose, children}: {
  compact: boolean;
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!compact || !open) return;
    const previous = document.activeElement;
    const dialog = host.current?.querySelector<HTMLElement>('[role="dialog"]');
    if (!dialog) return;
    dialog.querySelector<HTMLElement>('header button')?.focus({preventScroll: true});
    function trap(event: KeyboardEvent) {
      if (event.key !== 'Tab' || !dialog) return;
      const items = [...dialog.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href], summary, [tabindex="0"]',
      )].filter(item => item.getClientRects().length);
      const first = items[0], last = items.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }
    dialog.addEventListener('keydown', trap);
    return () => {
      dialog.removeEventListener('keydown', trap);
      if (previous instanceof HTMLElement && previous.isConnected && document.activeElement === document.body) {
        previous.focus({preventScroll: true});
      }
    };
  }, [compact, open]);
  if (!compact) return children;
  if (!open) return null;
  return <div className="classic-mobile-panel-host" ref={host}>
    <Modal title={title} onClose={onClose} className="classic-mobile-panel">{children}</Modal>
  </div>;
}
