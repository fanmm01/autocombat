import { useEffect, useRef } from 'react';
import type { CombatPlayback } from './playback/CombatPlayback';
import { VfxEngine } from './playback/CanvasVfx';

interface Props {
  frameKey: string;
  showAnchors: boolean;
  cellCenter: (coord: string) => { x: number; y: number } | null;
  playback: CombatPlayback;
  width: number;
  height: number;
  reduced: boolean;
  quality: 'standard' | 'smooth' | 'minimal';
}
/** A pointer-transparent Canvas layer leaves the SVG tokens and wiki interactions intact. */
export function AutoChessVfxLayer({ frameKey, cellCenter, playback, width, height, reduced, quality, showAnchors }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const engine = useRef<VfxEngine | null>(null);
  if (!engine.current) engine.current = new VfxEngine();
  useEffect(() => {
    engine.current!.clear();
    engine.current!.trigger(playback.frame?.vfx_events, playback.frame, playback.previous);
  }, [frameKey, playback]);
  useEffect(() => {
    const el = canvas.current, ctx = el?.getContext('2d'); if (!el || !ctx) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    el.width = Math.round(width * dpr); el.height = Math.round(height * dpr);
    let raf = 0;
    const draw = (now: number) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, width, height);
      if (!document.hidden) {
        if (showAnchors) engine.current!.renderAnchors(ctx, cellCenter, playback.snapshot, playback.frame, playback.progress);
        engine.current!.render(ctx, cellCenter, playback.progress, playback.slotMs, reduced ? 'minimal' : quality, now);
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); ctx.clearRect(0, 0, el.width, el.height); };
  }, [cellCenter, height, playback, reduced, quality, width, showAnchors]);
  return <foreignObject x={0} y={0} width={width} height={height} pointerEvents="none" className="ac-canvas-vfx">
    <canvas ref={canvas} style={{ width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }} aria-hidden="true" />
  </foreignObject>;
}
