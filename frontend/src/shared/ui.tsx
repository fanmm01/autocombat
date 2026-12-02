import type { ReactNode } from 'react';
import { X } from 'lucide-react';

export function Emblem({ name = 'star', size = 24, className = '' }: { name?: string; size?: number; className?: string }) {
  return <span aria-hidden="true" className={'library-emblem ' + className} style={{ width:size, height:size, maskImage:`url(/ui/icons/${name}.svg)`, WebkitMaskImage:`url(/ui/icons/${name}.svg)` }}/>;
}

export function IconButton({ title, children, onClick, disabled = false, className = '' }: { title: string; children: ReactNode; onClick?: () => void; disabled?: boolean; className?: string }) { return <button className={'icon-button ' + className} title={title} aria-label={title} onClick={onClick} disabled={disabled}>{children}</button>; }

export function Tag({ children, className = '' }: { children: ReactNode; className?: string }) { return <span className={'tag ' + className}>{children}</span>; }

export function AiCheckbox({ checked, onChange, disabled = false, label, title }: { checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean; label: string; title?: string }) {
  return <label className="slot-control" title={title}><input type="checkbox" aria-label={label} checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)}/>AI</label>;
}

export function Modal({ title, children, onClose, wide = false, className = '' }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean; className?: string }) { return <div className="modal-scrim" onClick={onClose}><section className={'modal ' + (wide ? 'wide ' : '') + className} role="dialog" aria-modal="true" aria-label={title} onClick={e => e.stopPropagation()}><header><h2>{title}</h2><IconButton className="modal-close-btn" title="关闭" onClick={onClose}><X size={19}/></IconButton></header>{children}</section></div>; }

export function ArrowUpRight() { return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 12L12 4M4 4H12V12" stroke="currentColor" strokeWidth="1.5"/></svg>; }
