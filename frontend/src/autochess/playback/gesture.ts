/** A captured pointer never becomes a second finger's click or scroll. */
export class DragGesture<T> {
  id: number | null = null;
  source: T | null = null;
  phase: 'idle' | 'pressed' | 'dragging' = 'idle';
  x = 0;
  y = 0;
  private startX = 0;
  private startY = 0;
  start(id: number, x: number, y: number, source: T | null): boolean {
    if (this.id !== null) return false;
    this.id = id;
    this.x = this.startX = x;
    this.y = this.startY = y;
    this.source = source;
    this.phase = 'pressed';
    return true;
  }
  move(id: number, x: number, y: number): boolean {
    if (id !== this.id) return false;
    this.x = x;
    this.y = y;
    if (Math.hypot(x - this.startX, y - this.startY) > 10) this.phase = 'dragging';
    return true;
  }
  end(id: number): { source: T | null; dragged: boolean } | null {
    if (id !== this.id) return null;
    const result = { source: this.source, dragged: this.phase === 'dragging' };
    this.cancel();
    return result;
  }
  cancel(): void {
    this.id = null;
    this.source = null;
    this.phase = 'idle';
  }
}
