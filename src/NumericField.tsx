import { useCallback, useEffect, useId, useRef, useState, type PointerEvent } from 'react';
import { MoveHorizontal } from 'lucide-react';

export interface EditSession {
  begin: () => void;
  end: () => void;
  cancel: () => void;
}

interface NumericFieldProps {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  precision?: number;
  unit?: string;
  pixelsPerStep?: number;
  disabled?: boolean;
  onValue: (value: number) => void;
  edit: EditSession;
}

interface ScrubGesture {
  owner: HTMLLabelElement;
  pointer: number;
  x: number;
  y: number;
  start: number;
  last: number;
  running: boolean;
  edit: EditSession;
}

const SCRUB_THRESHOLD = 5;

export function NumericField({ label, value, min = -100000, max = 100000, step = 1, precision = 3, unit,
  pixelsPerStep = 3, disabled = false, onValue, edit }: NumericFieldProps) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const gesture = useRef<ScrubGesture | null>(null);
  const entry = useRef<EditSession | null>(null);
  const blockClick = useRef(false);
  const display = String(Number(value.toFixed(precision)));
  const clamp = (next: number) => Math.min(max, Math.max(min, next));

  const finish = useCallback((commit: boolean) => {
    const current = gesture.current;
    if (!current) return;
    gesture.current = null;
    if (current.running) {
      if (commit) current.edit.end();
      else current.edit.cancel();
      setScrubbing(false);
    }
    if (current.owner.hasPointerCapture(current.pointer)) current.owner.releasePointerCapture(current.pointer);
  }, []);

  useEffect(() => {
    const abort = () => finish(false);
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !gesture.current) return;
      event.preventDefault();
      event.stopPropagation();
      blockClick.current = true;
      abort();
    };
    window.addEventListener('blur', abort);
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('blur', abort);
      window.removeEventListener('keydown', escape, true);
      abort();
      entry.current?.end();
      entry.current = null;
    };
  }, [finish]);

  function beginScrub(event: PointerEvent<HTMLLabelElement>) {
    if (disabled || gesture.current || !event.isPrimary || event.button !== 0) return;
    if (event.pointerType === 'mouse') event.preventDefault();
    blockClick.current = false;
    const owner = event.currentTarget;
    gesture.current = { owner, pointer: event.pointerId, x: event.clientX, y: event.clientY,
      start: value, last: value, running: false, edit };
    owner.setPointerCapture(event.pointerId);
  }

  function moveScrub(event: PointerEvent<HTMLLabelElement>) {
    const current = gesture.current;
    if (!current || current.pointer !== event.pointerId) return;
    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    if (!current.running) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < SCRUB_THRESHOLD) return;
      blockClick.current = true;
      if (Math.abs(dx) <= Math.abs(dy)) { finish(false); return; }
      const focused = document.activeElement;
      if (focused instanceof HTMLElement) focused.blur();
      current.edit.begin();
      current.running = true;
      setScrubbing(true);
    }
    const steps = Math.trunc(dx / pixelsPerStep);
    const next = clamp(Number((current.start + steps * step).toFixed(precision)));
    if (next !== current.last) {
      current.last = next;
      onValue(next);
    }
  }

  function endScrub(event: PointerEvent<HTMLLabelElement>, commit: boolean) {
    if (event.pointerId === gesture.current?.pointer) finish(commit);
  }

  function endEntry(commit: boolean) {
    const current = entry.current;
    entry.current = null;
    if (commit) current?.end();
    else current?.cancel();
    setDraft(null);
  }

  return <div className="numeric-field" data-scrubbing={scrubbing || undefined} data-disabled={disabled || undefined}>
    <label className="numeric-scrub" htmlFor={id} title={disabled ? undefined : `左右拖动调整${label}`}
      onPointerDown={beginScrub} onPointerMove={moveScrub}
      onPointerUp={(event) => endScrub(event, true)} onPointerCancel={(event) => endScrub(event, false)}
      onLostPointerCapture={(event) => endScrub(event, false)} onClick={(event) => {
        if (blockClick.current && event.detail !== 0) event.preventDefault();
      }}>
      <MoveHorizontal size={12} strokeWidth={1.5} aria-hidden="true" /><span>{label}</span>
    </label>
    <span className="numeric-entry">
      <input id={id} type="number" aria-label={label} min={min} max={max} step={step} disabled={disabled}
        inputMode={precision ? 'decimal' : 'numeric'} value={draft ?? display}
        onFocus={() => {
          edit.begin();
          entry.current = edit;
          setDraft(display);
        }}
        onBlur={() => endEntry(true)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter' || event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            if (event.key === 'Escape') endEntry(false);
            event.currentTarget.blur();
          }
        }}
        onChange={(event) => {
          const current = event.currentTarget;
          setDraft(current.value);
          if (Number.isFinite(current.valueAsNumber)) onValue(clamp(current.valueAsNumber));
        }} />
      {unit && <span className="numeric-unit" aria-hidden="true">{unit}</span>}
    </span>
  </div>;
}
