import { useEffect, useRef, type MouseEvent, type PointerEvent } from 'react';
import type { AutoChessMatchState } from './types';
import { DragGesture } from './playback/gesture';
import {
  ownedDragSource,
  prepDrop,
  shopDragSource,
  validDragSource,
  type PrepDragSource,
  type PrepDropTarget,
} from './playback/prepDrag';

function targetOf(el: Element): PrepDropTarget | null {
  if (el.hasAttribute('data-ac-cancel-drop') || el.classList.contains('ac-shop-panel'))
    return { location: 'cancel' };
  if (el.hasAttribute('data-ac-sell-drop')) return { location: 'sell' };
  const coord = el.getAttribute('data-ac-drop-cell') ?? el.getAttribute('data-ac-unit-coord');
  if (coord) return { location: 'board', coord };
  const slot = el.getAttribute('data-ac-bench-idx');
  return slot === null ? null : { location: 'bench', bench_idx: Number(slot) };
}

export function usePrepDrag(
  match: AutoChessMatchState | null,
  busy: boolean,
  submit: (action: string, payload: Record<string, unknown>) => void,
  onNotice: (message: string) => void,
  onStart: () => void,
) {
  const gesture = useRef(new DragGesture<PrepDragSource>()).current;
  const overlay = useRef<{
    root: HTMLElement;
    origin: Element;
    ghost: HTMLElement;
    zones: HTMLElement;
    hover: Element | null;
  } | null>(null);
  const origin = useRef<Element | null>(null);
  const skipClick = useRef(false);

  function cleanup() {
    const id = gesture.id;
    gesture.cancel();
    origin.current = null;
    const view = overlay.current;
    overlay.current = null;
    if (!view) return;
    if (id !== null && view.root.hasPointerCapture(id)) view.root.releasePointerCapture(id);
    view.root.querySelectorAll('.ac-drop-valid, .ac-drop-hover').forEach((el) => {
      el.classList.remove('ac-drop-valid', 'ac-drop-hover');
    });
    view.origin.classList.remove('ac-drag-origin');
    view.ghost.remove();
    view.zones.remove();
  }

  useEffect(() => {
    if (!match || (gesture.source && !validDragSource(match, gesture.source))) cleanup();
  }, [match]);
  useEffect(() => {
    const visibility = () => {
      if (document.hidden) cleanup();
    };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('blur', cleanup);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('blur', cleanup);
      cleanup();
    };
  }, []);

  function findDrop(root: HTMLElement, x: number, y: number): Element | null {
    const selector =
      '[data-ac-drop-cell], [data-ac-unit-coord], [data-ac-bench-idx], [data-ac-sell-drop], [data-ac-cancel-drop]';
    const element = document.elementFromPoint(x, y);
    const hit =
      element?.closest(selector) ??
      (gesture.source?.kind === 'shop' ? element?.closest('.ac-shop-panel') : null);
    if (!hit || !root.contains(hit)) return null;
    const coord = hit.getAttribute('data-ac-unit-coord');
    return coord ? root.querySelector(`[data-ac-drop-cell="${CSS.escape(coord)}"]`) : hit;
  }

  function onPointerDown(event: PointerEvent<HTMLElement>) {
    if (!match || busy || gesture.id !== null || !event.isPrimary || event.button !== 0) return;
    skipClick.current = false;
    const node = (event.target as Element).closest('[data-ac-drag-source]');
    if (!node || !event.currentTarget.contains(node)) return;
    const id = node.getAttribute('data-ac-owned-id');
    const index = node.getAttribute('data-ac-shop-idx');
    const unit =
      id && [...match.player.board, ...match.player.bench].find((piece) => piece.id === id);
    const slot = index === null ? null : match.player.shop[Number(index)];
    const source = unit ? ownedDragSource(match, unit) : slot ? shopDragSource(match, slot) : null;
    if (
      source &&
      validDragSource(match, source) &&
      gesture.start(event.pointerId, event.clientX, event.clientY, source)
    )
      origin.current = node;
  }

  function onPointerMove(event: PointerEvent<HTMLElement>) {
    const source = gesture.source;
    if (
      !match ||
      !source ||
      !gesture.move(event.pointerId, event.clientX, event.clientY) ||
      gesture.phase !== 'dragging'
    )
      return;
    event.preventDefault();
    skipClick.current = true;
    const root = event.currentTarget;
    if (!overlay.current && origin.current) {
      root.setPointerCapture(event.pointerId);
      onStart();
      const ghost = document.createElement('div');
      ghost.className = 'ac-drag-piece';
      ghost.textContent = source.kind === 'shop' ? `${source.name} · ${source.cost}G` : source.name;
      const zones = document.createElement('div');
      zones.className = 'ac-drag-zones';
      const cancel = document.createElement('div');
      cancel.className = 'ac-drag-cancel';
      cancel.setAttribute('data-ac-cancel-drop', '');
      cancel.textContent = '撤回拖拽';
      zones.appendChild(cancel);
      const sell = document.createElement('div');
      sell.className =
        source.kind === 'owned' ? 'ac-drag-sell' : 'ac-drag-sell ac-drag-unavailable';
      sell.setAttribute('data-ac-sell-drop', '');
      sell.textContent = source.kind === 'owned' ? '拖到这里出售' : '出售';
      zones.appendChild(sell);
      root.append(zones, ghost);
      origin.current.classList.add('ac-drag-origin');
      overlay.current = { root, origin: origin.current, ghost, zones, hover: null };
      root
        .querySelectorAll('[data-ac-drop-cell], [data-ac-bench-idx], [data-ac-sell-drop]')
        .forEach((el) => {
          if ('action' in prepDrop(match, source, targetOf(el))) el.classList.add('ac-drop-valid');
        });
    }
    const view = overlay.current;
    if (!view) return;
    view.ghost.style.left = `${event.clientX}px`;
    view.ghost.style.top = `${event.clientY}px`;
    const hit = findDrop(root, event.clientX, event.clientY);
    if (hit === view.hover) return;
    view.hover?.classList.remove('ac-drop-hover');
    view.hover = hit;
    if (
      hit &&
      (hit.hasAttribute('data-ac-cancel-drop') ||
        'action' in prepDrop(match, source, targetOf(hit)))
    ) {
      hit.classList.add('ac-drop-hover');
    }
  }

  function onPointerUp(event: PointerEvent<HTMLElement>) {
    if (gesture.id !== event.pointerId) return;
    const source = gesture.source;
    const dragged = gesture.phase === 'dragging';
    const hit = dragged ? findDrop(event.currentTarget, event.clientX, event.clientY) : null;
    cleanup();
    if (!match || !source || !dragged || busy) return;
    const decision = prepDrop(match, source, hit ? targetOf(hit) : null);
    if ('action' in decision) {
      if (decision.notice) onNotice(decision.notice);
      submit(decision.action, decision.payload);
    } else if (decision.reason) onNotice(decision.reason);
  }

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerLeave: () => {
      if (gesture.phase === 'pressed') cleanup();
    },
    onPointerCancel: (event: PointerEvent<HTMLElement>) => {
      if (gesture.id === event.pointerId) cleanup();
    },
    onLostPointerCapture: (event: PointerEvent<HTMLElement>) => {
      if (event.target === event.currentTarget && gesture.id === event.pointerId) cleanup();
    },
    onClickCapture: (event: MouseEvent<HTMLElement>) => {
      if (!skipClick.current || event.detail === 0) return;
      skipClick.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
    onDragStart: (event: MouseEvent<HTMLElement>) => {
      if ((event.target as Element).closest('[data-ac-drag-source]')) event.preventDefault();
    },
  };
}
