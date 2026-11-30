import { useEffect, useRef } from 'react';
import type { AutoChessUiEvent, AutoChessUiSource } from './types';
import { UiMotion } from './playback/UiMotion';

/** UI event sources are captured before React removes consumed pieces. */
export function usePrepMotion(reduced: boolean, merge: () => void) {
  const motion = useRef(new UiMotion());
  const mergeRef = useRef(merge);
  mergeRef.current = merge;
  const clear = () => {
    motion.current.clear();
    document.querySelectorAll<HTMLElement | SVGElement>('[data-ac-owned-id]').forEach((el) => {
      el.style.visibility = '';
    });
  };
  useEffect(() => {
    const canvas = document.createElement('canvas');
    canvas.className = 'ac-prep-motion-canvas';
    Object.assign(canvas.style, {
      position: 'fixed',
      inset: '0',
      pointerEvents: 'none',
      zIndex: '120',
      width: '100vw',
      height: '100vh',
    });
    document.body.appendChild(canvas);
    const ctx = canvas.getContext('2d');
    let raf = 0;
    const draw = (now: number) => {
      if (ctx) {
        const dpr = Math.min(2, devicePixelRatio || 1),
          w = innerWidth,
          h = innerHeight;
        if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
          canvas.width = Math.round(w * dpr);
          canvas.height = Math.round(h * dpr);
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);
        if (!reduced && !document.hidden)
          motion.current.render(
            ctx,
            now,
            (serial, x, y, scale) => {
              ctx.save();
              ctx.fillStyle = '#403260';
              ctx.strokeStyle = '#f4c86a';
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.arc(x, y, 19 * scale, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
              ctx.fillStyle = '#fff2cc';
              ctx.font = '700 11px sans-serif';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(serial, x, y);
              ctx.restore();
            },
            () => mergeRef.current(),
          );
        document.querySelectorAll<HTMLElement | SVGElement>('[data-ac-owned-id]').forEach((el) => {
          el.style.visibility =
            !reduced && motion.current.hidden(el.dataset.acOwnedId ?? '', now) ? 'hidden' : '';
        });
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    document.addEventListener('visibilitychange', clear);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', clear);
      clear();
      canvas.remove();
    };
  }, [reduced]);
  const center = (selector: string) => {
    const rect = document.querySelector(selector)?.getBoundingClientRect();
    return rect ? { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 } : null;
  };
  const locate = (source: AutoChessUiSource) => {
    if (source.location === 'bench') return center(`[data-ac-bench-idx="${source.bench_idx}"]`);
    const svg = document.querySelector<SVGSVGElement>('.ac-board-svg');
    const match = /^([A-Z])(\d+)$/.exec(source.coord ?? '');
    if (!svg || !match) return null;
    const matrix = svg.getScreenCTM();
    if (!matrix) return null;
    const point = svg.createSVGPoint(),
      cell = Number(svg.dataset.cell);
    point.x = Number(svg.dataset.padX) + (match[1].charCodeAt(0) - 65 + 0.5) * cell;
    point.y = Number(svg.dataset.padY) + (+match[2] - 0.5) * cell;
    return point.matrixTransform(matrix);
  };
  return {
    clear,
    start: (events: AutoChessUiEvent[]) => {
      clear();
      if (reduced) return;
      motion.current.start(
        events,
        locate,
        (index) => center(`[data-ac-shop-idx="${index}"]`),
        performance.now(),
      );
    },
  };
}
