import { useEffect, useRef, useState, type FormEvent, type Ref } from 'react';
import { ArrowRight, FileUp, Scissors, X } from 'lucide-react';
import { dimensions, emptyCopy, localDate, permissions, type CalendarState, type Project, type Ratio } from './model';
import { orderedQuote, sourceParts } from './project';
import { thumbnail } from './render';
import { isCivilDate } from './calendar';
import { splitGraphemes } from './typography';

export function Brand() {
  return <span className="brand"><img src={import.meta.env.BASE_URL + 'lineform.svg'} alt="" /><span>Lineform</span></span>;
}

export function PreviewImage({ project, cacheKey }: { project: Project; cacheKey: string }) {
  const [result, setResult] = useState<{ key: string; src: string }>();
  useEffect(() => {
    let current = true;
    thumbnail(project, cacheKey).then((src) => { if (current) setResult({ key: cacheKey, src }); })
      .catch(() => { if (current) setResult(undefined); });
    return () => { current = false; };
  }, [project, cacheKey]);
  return result?.key === cacheKey ? <img src={result.src} alt="" draggable={false} /> : <span className="preview-placeholder" aria-hidden="true" />;
}

const browserText = (text: string) => text.replace(/\r\n?/g, '\n');

function sourceOffset(source: string, offset: number) {
  if (!source.includes('\r')) return offset;
  let raw = 0;
  for (let visible = 0; visible < offset && raw < source.length; visible++, raw++) {
    if (source[raw] === '\r' && source[raw + 1] === '\n') raw++;
  }
  return raw;
}

function preserveLineEndings(source: string, value: string) {
  if (!source.includes('\r')) return value;
  const visible = browserText(source);
  let start = 0;
  while (start < Math.min(visible.length, value.length) && visible[start] === value[start]) start++;
  let oldEnd = visible.length;
  let newEnd = value.length;
  while (oldEnd > start && newEnd > start && visible[oldEnd - 1] === value[newEnd - 1]) { oldEnd--; newEnd--; }
  return source.slice(0, sourceOffset(source, start)) + value.slice(start, newEnd) + source.slice(sourceOffset(source, oldEnd));
}

export function SourceField({ value, onValue, id, label, readOnly, editor, onComposition, onKey, onFocus, onBlur }: {
  value: string; onValue?: (value: string) => void; id?: string; label?: string; readOnly?: boolean;
  editor?: Ref<HTMLTextAreaElement>; onComposition?: (active: boolean) => void;
  onKey?: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void; onFocus?: () => void; onBlur?: () => void;
}) {
  const local = useRef<HTMLTextAreaElement | null>(null);
  const composition = useRef(false);
  const [draft, setDraft] = useState<string | null>(null);
  const finish = (text: string) => {
    if (!composition.current) return;
    composition.current = false;
    setDraft(null);
    onComposition?.(false);
    onValue?.(preserveLineEndings(value, text));
  };
  return <textarea ref={(node) => { local.current = node; if (typeof editor === 'function') editor(node); else if (editor) editor.current = node; }}
    id={id} aria-label={label} readOnly={readOnly} rows={2} placeholder={readOnly ? undefined : '粘贴或输入文字…'}
    value={draft ?? browserText(value)}
    onFocus={onFocus} onBlur={(event) => { finish(event.currentTarget.value); onBlur?.(); }}
    onCompositionStart={(event) => { composition.current = true; onComposition?.(true); setDraft(event.currentTarget.value); }}
    onCompositionEnd={(event) => finish(event.currentTarget.value)}
    onChange={(event) => composition.current ? setDraft(event.currentTarget.value) : onValue?.(preserveLineEndings(value, event.currentTarget.value))}
    onKeyDown={onKey}
    onPaste={(event) => {
      if (readOnly || composition.current || !onValue) return;
      const inserted = event.clipboardData.getData('text/plain');
      if (!inserted.includes('\r')) return;
      event.preventDefault();
      const field = event.currentTarget;
      const start = field.selectionStart;
      onValue(value.slice(0, sourceOffset(value, start)) + inserted + value.slice(sourceOffset(value, field.selectionEnd)));
      requestAnimationFrame(() => local.current?.setSelectionRange(start + browserText(inserted).length, start + browserText(inserted).length));
    }} />;
}

export function canSplit(text: string) {
  return splitGraphemes(text.trim()).length > 1;
}

function SplitEditor({ source, cuts, onCuts }: { source: string; cuts: number[]; onCuts: (cuts: number[]) => void }) {
  const editor = useRef<HTMLTextAreaElement>(null);
  const [error, setError] = useState('');
  useEffect(() => { editor.current?.focus(); }, []);
  const add = () => {
    const current = editor.current;
    if (!current || current.selectionStart !== current.selectionEnd) { setError('请将光标放在要拆分的位置。'); return; }
    const boundary = sourceOffset(source, current.selectionStart);
    if (boundary <= 0 || boundary >= source.length) { setError('请在文字中间选择拆分位置。'); return; }
    let offset = 0;
    for (const grapheme of splitGraphemes(source)) {
      offset += grapheme.length;
      if (offset >= boundary) break;
    }
    if (offset !== boundary) { setError('这里属于同一个字符，请把光标移到字符边缘。'); return; }
    if (cuts.includes(boundary)) { setError('这里已有分隔点。'); return; }
    const next = [...cuts, boundary].sort((first, second) => first - second);
    if (partsAt(source, next).some((part) => !part.trim())) { setError('分段不能只包含空白。'); return; }
    onCuts(next);
    setError('');
    current.focus();
  };
  return <>
    <p className="field-hint">每段会移除首尾空白，并成为独立的文本框。</p>
    <label htmlFor="split-source" className="passage-label">原文</label>
    <SourceField id="split-source" value={source} readOnly editor={editor} onKey={(event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); add(); }
    }} />
    <div className="split-actions"><button type="button" className="secondary-button" onClick={add}><Scissors size={14} />在光标处拆分</button>
      {error && <span className="error-text" role="status">{error}</span>}</div>
    <ol className="split-parts" aria-label="拆分结果">{partsAt(source, cuts).map((text, index) => <li key={cuts[index - 1] ?? 0}>
      <span className="part-index">{String(index + 1).padStart(2, '0')}</span><span className="part-value">{text.trim()}</span>
      {index < cuts.length && <button aria-label={'移除分隔点 ' + (index + 1)} className="icon-button part-cut"
        title="移除分隔点" type="button" onClick={() => { onCuts(cuts.filter((cut) => cut !== cuts[index])); setError(''); }}><Scissors size={13} /><X size={11} /></button>}
    </li>)}</ol>
  </>;
}

function partsAt(text: string, cuts: number[]) {
  return [...cuts, text.length].map((end, index) => text.slice(cuts[index - 1] ?? 0, end));
}

function DialogHeading({ title, close }: { title: string; close: () => void }) {
  return <div className="dialog-heading"><h2 id="copy-dialog-title">{title}</h2>
    <button aria-label="关闭" title="关闭" className="icon-button" type="button" onClick={close}><X size={16} /></button>
  </div>;
}

export function CopyDialog({ project, onClose, onOpen, onApply, opening, loadError }: {
  project: Project | null; onClose: () => void; onOpen: () => void;
  onApply: (title: string, parts: string[], split?: string[]) => void; opening: boolean; loadError: string;
}) {
  const originals = project ? orderedQuote(project) : [];
  const [parts, setParts] = useState(() => project && originals.length ? sourceParts(project) : ['']);
  const [title, setTitle] = useState(project?.copy.title ?? emptyCopy.title);
  const [error, setError] = useState(false);
  const [cuts, setCuts] = useState<number[] | null>(null);
  const [composing, setComposing] = useState(false);
  const split = cuts !== null;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (opening || composing || (split && !cuts.length)) return;
    if (!parts.join('').trim()) {
      setError(true);
      event.currentTarget.querySelector('textarea')?.focus();
      return;
    }
    onApply(title, parts, split ? partsAt(parts[0], cuts) : undefined);
  };
  return <form className="copy-dialog-form" onSubmit={submit}>
    <DialogHeading title={split ? '拆分文本' : '编辑原文'} close={onClose} />
    <div className="dialog-body">
      <fieldset disabled={opening} className="dialog-fields">
        {split ? <SplitEditor source={parts[0]} cuts={cuts} onCuts={setCuts} /> : <>
          <div className="field-heading"><label className="passage-label" htmlFor="dialog-quote-0">正文</label>
            {parts.length === 1 && <button type="button" className="quiet-button split-trigger"
              disabled={composing || !canSplit(parts[0]) || Boolean(originals[0] && !permissions(originals[0]).split)}
              onClick={() => setCuts([])}><Scissors size={14} />拆分文本</button>}</div>
          {parts.map((text, index) => <div className="source-part" key={originals[index]?.id ?? 'quote'}>
            {parts.length > 1 && <label htmlFor={'dialog-quote-' + index} className="part-index">{'第 ' + (index + 1) + ' 段'}</label>}
            <SourceField id={'dialog-quote-' + index} label={parts.length === 1 ? '正文' : '正文第 ' + (index + 1) + ' 段'} value={text}
              onComposition={setComposing} onValue={(value) => { setParts((before) => before.map((item, i) => index === i ? value : item)); setError(false); }} />
          </div>)}
          <label className="stack-field"><span>作品标题 <span className="muted">选填</span></span>
            <input value={title} onChange={(event) => setTitle(event.target.value)} /></label>
        </>}
        {error && <p className="error-text" role="alert">请先输入一段文字。</p>}
        {loadError && <p className="error-text" role="alert">{loadError}</p>}
      </fieldset>
    </div>
    <div className="dialog-actions">
      {!project && !split && <button type="button" className="quiet-button dialog-open" onClick={onOpen} disabled={opening}><FileUp size={16} />打开项目</button>}
      <div className="dialog-commit">
        <button className="quiet-button" type="button" onClick={split ? () => setCuts(null) : onClose}>取消</button>
        <button className="primary-button" disabled={opening || composing || (split && !cuts.length)} aria-busy={opening}>
          {opening ? '正在排版…' : split ? '确认拆分' : '应用文字'}<ArrowRight size={16} /></button>
      </div>
    </div>
  </form>;
}

export function SplitDialog({ source, onClose, onApply }: { source: string; onClose: () => void; onApply: (parts: string[]) => void }) {
  const [cuts, setCuts] = useState<number[]>([]);
  return <form className="copy-dialog-form" onSubmit={(event) => { event.preventDefault(); if (cuts.length) onApply(partsAt(source, cuts)); }}>
    <DialogHeading title="拆分文本" close={onClose} />
    <div className="dialog-body"><fieldset className="dialog-fields"><SplitEditor source={source} cuts={cuts} onCuts={setCuts} /></fieldset></div>
    <div className="dialog-actions"><div className="dialog-commit">
      <button className="quiet-button" type="button" onClick={onClose}>取消</button>
      <button className="primary-button" disabled={!cuts.length}>确认拆分<ArrowRight size={16} /></button>
    </div></div>
  </form>;
}

export function DateDialog({ name, prefill, sidebar, onClose, onApply }: {
  name: string; prefill?: CalendarState; sidebar: boolean; onClose: () => void; onApply: (calendar: CalendarState) => void;
}) {
  const [date, setDate] = useState(prefill?.date ?? '');
  const [edge, setEdge] = useState<CalendarState['edge']>(prefill?.edge ?? 'left');
  const [error, setError] = useState(false);
  return <form className="copy-dialog-form" noValidate onSubmit={(event) => {
    event.preventDefault();
    if (!isCivilDate(date)) { setError(true); return; }
    onApply({ date, edge });
  }}>
    <DialogHeading title="选择日期" close={onClose} />
    <div className="dialog-body"><fieldset className="dialog-fields">
      <p className="field-hint">{name}</p>
      <label className="stack-field">日期<input type="date" min="0001-01-01" max="9999-12-31" required autoFocus value={date}
        aria-invalid={error} onChange={(event) => { setDate(event.target.value); setError(false); }} /></label>
      {!date && <button className="quiet-button date-today" type="button" onClick={() => { setDate(localDate()); setError(false); }}>今天</button>}
      {sidebar && <label className="stack-field">日期栏位置<select value={edge} onChange={(event) => setEdge(event.target.value as CalendarState['edge'])}>
        <option value="left">左侧</option><option value="right">右侧</option></select></label>}
      {error && <p className="error-text" role="alert">请输入有效的日期。</p>}
    </fieldset></div>
    <div className="dialog-actions"><div className="dialog-commit">
      <button className="quiet-button" type="button" onClick={onClose}>取消</button>
      <button className="primary-button">应用日期<ArrowRight size={16} /></button>
    </div></div>
  </form>;
}

export function pixelSize(ratio: Ratio) {
  return dimensions[ratio].join(' × ');
}
