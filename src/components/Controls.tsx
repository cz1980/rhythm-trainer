import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

export function Modal({ title, onClose, children, footer, wide = false }: {
  title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean
}) {
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    panel.current?.focus()
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
      if (event.key === 'Tab' && panel.current) {
        const items = panel.current.querySelectorAll<HTMLElement>('button,input,select,[tabindex="0"]')
        const first = items[0], last = items[items.length - 1]
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
        if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
      }
    }
    window.addEventListener('keydown', handler)
    return () => { window.removeEventListener('keydown', handler); previous?.focus() }
  }, [onClose])
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <div className={wide ? 'modal-panel modal-wide' : 'modal-panel'} role="dialog" aria-modal="true" aria-label={title} ref={panel} tabIndex={-1}>
      <div className="modal-header"><h2>{title}</h2><button className="icon-button" onClick={onClose} aria-label="关闭"><X size={20}/></button></div>
      <div className="modal-body">{children}</div>
      {footer && <div className="modal-footer">{footer}</div>}
    </div>
  </div>
}

export function CheckCard({ checked, onChange, label, disabled = false }: { checked: boolean; onChange: () => void; label: string; disabled?: boolean }) {
  return <label className={`check-card ${checked ? 'selected' : ''} ${disabled ? 'disabled' : ''}`}>
    <input type="checkbox" checked={checked} onChange={onChange} disabled={disabled}/><span>{label}</span>
  </label>
}

export function RangeRow({ label, value, onChange, min = 0, max = 100, unit = '%' }: {
  label: string; value: number; onChange: (value: number) => void; min?: number; max?: number; unit?: string
}) {
  return <label className="range-row"><span>{label}</span><input type="range" min={min} max={max} value={value} onChange={event => onChange(Number(event.target.value))}/><output>{value}{unit}</output></label>
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>
}
