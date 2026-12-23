import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Aperture, CalendarDays, ChevronDown, Download, Eye, FileUp, Image, Layers3, Maximize, Minus, PanelTop, PencilLine, Plus, Redo2, Settings2, Shapes, SlidersHorizontal, Square, Type, Undo2, X } from 'lucide-react';
import { Artboard, type Viewport } from './Artboard';
import { Inspector } from './Inspector';
import { Brand, CopyDialog, DateDialog, pixelSize, SplitDialog } from './Passage';
import { LayerRail, railTabs, ResourceRail, TemplateRail, type RailTab } from './Rail';
import { assetLayer, byTemplate, changeRatio, changeTemplate, createColorGroup, detachColor, duplicateObject, editText,
  groupObjects, insertObject, instantiate, lineLayer, orderedQuote, parseProject, rectLayer, removeObjects, reorderObject,
  replaceImage, resetDateBinding, selectionColorOwner, serializeProject, setCopy, setGroupInk, splitText, textLayer,
  ungroupObjects, updateObject, withGeometry } from './project';
import { rasterize, resolveResources } from './render';
import { lineNames, permissions, type CalendarState, type Geometry, type LineVariant,
  type Project, type Ratio, type SceneObject, type SurroundStyle, type TemplateId } from './model';
import { normalizedIds, sceneIndex } from './scene';
import { imageCatalog, importImage, type ImageAsset } from './images';

const fitted: Viewport = { zoom: 1, x: 0, y: 0 };
const themeDefaults = { graphite: 40, silver: 214 };
type Theme = keyof typeof themeDefaults;
type Menu = 'export' | 'settings' | 'shapes' | null;
const surroundStyles: Record<SurroundStyle, string> = { solid: '纯色', dots: '点阵网格', grid: '方格网线', major: '主次网格' };
type ExportKind = 'png' | 'jpeg' | 'json';

function storedAppearance(): { theme: Theme; surround: number; surroundStyle: SurroundStyle } {
  try {
    const value = JSON.parse(localStorage.getItem('lineform-appearance') ?? 'null');
    if (value && Object.hasOwn(themeDefaults, value.theme) && Number.isInteger(value.surround) && value.surround >= 0 && value.surround <= 255) return { theme: value.theme, surround: value.surround,
      surroundStyle: Object.hasOwn(surroundStyles, value.surroundStyle) ? value.surroundStyle : 'solid' };
  } catch { /* The studio also works with storage disabled. */ }
  return { theme: 'graphite', surround: themeDefaults.graphite, surroundStyle: 'solid' };
}

function useDocument() {
  const [project, setProject] = useState<Project | null>(null);
  const live = useRef<Project | null>(null);
  const group = useRef<Project | null>(null);
  const history = useRef<{ back: Project[]; forward: Project[] }>({ back: [], forward: [] });
  const show = useCallback((next: Project | null) => { live.current = next; setProject(next); }, []);
  const save = (before: Project) => {
    history.current.back.push(before);
    if (history.current.back.length > 100) history.current.back.shift();
    history.current.forward = [];
  };
  const begin = useCallback(() => { if (live.current && !group.current) group.current = live.current; }, []);
  const end = useCallback(() => {
    const before = group.current;
    group.current = null;
    if (before && live.current && before !== live.current && JSON.stringify(before) !== JSON.stringify(live.current)) {
      save(before);
      show({ ...live.current });
    }
  }, [show]);
  const cancel = useCallback(() => {
    const before = group.current;
    group.current = null;
    if (before) show(before);
  }, [show]);
  const change = useCallback((apply: (value: Project) => Project) => {
    const before = live.current;
    if (!before) return;
    const next = apply(before);
    if (next === before || (!group.current && JSON.stringify(next) === JSON.stringify(before))) return;
    if (!group.current) save(before);
    show(next);
  }, [show]);
  const open = (next: Project) => {
    history.current = { back: [], forward: [] };
    group.current = null;
    show(next);
  };
  const step = (undo: boolean) => {
    end();
    if (!live.current) return;
    const from = undo ? history.current.back : history.current.forward;
    const to = undo ? history.current.forward : history.current.back;
    const next = from.pop();
    if (next) { to.push(live.current); show(next); }
  };
  return { project, live, open, change, begin, end, cancel, undo: () => step(true), redo: () => step(false),
    canUndo: history.current.back.length > 0, canRedo: history.current.forward.length > 0 };
}

function Dialog({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  const element = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = element.current;
    if (!dialog) return;
    dialog.showModal();
    dialog.querySelector('textarea')?.focus({ preventScroll: true });
    return () => dialog?.close();
  }, []);
  return <dialog ref={element} className="dialog" aria-labelledby="copy-dialog-title"
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => {
      if (event.target !== event.currentTarget) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose();
    }}>{children}</dialog>;
}

const glyphs = { quick: PanelTop, resources: Aperture, layers: Layers3, inspector: SlidersHorizontal };
type MobileTab = RailTab | 'inspector';
interface Notice { message: string; error?: boolean; url?: string; filename?: string }

function narrowViewBounds() {
  const visible = window.visualViewport;
  return window.innerWidth <= 760 && visible && visible.scale === 1
    ? { height: Math.floor(visible.height), top: Math.floor(visible.offsetTop) } : undefined;
}

export function App() {
  const doc = useDocument();
  const { project } = doc;
  const [appearance, setAppearance] = useState(storedAppearance);
  const [selection, setSelection] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<string[]>([]);
  const [cropId, setCropId] = useState<string | null>(null);
  const [lineSubmenu, setLineSubmenu] = useState(false);
  const [fittedText, setFittedText] = useState<Record<string, { size: number; tracking: number }>>({});
  const [rail, setRail] = useState<RailTab>('quick');
  const [mobileTab, setMobileTab] = useState<MobileTab>('quick');
  const [panelHeight, setPanelHeight] = useState(286);
  const [replace, setReplace] = useState(false);
  const [catalog, setCatalog] = useState(imageCatalog);
  const [assetCategory, setAssetCategory] = useState<ImageAsset['category']>('opaque');
  const [importing, setImporting] = useState(false);
  const [dateTemplate, setDateTemplate] = useState<TemplateId | null>(null);
  const [splitId, setSplitId] = useState<string | null>(null);
  const [viewport, setViewport] = useState<Viewport>(fitted);
  const [scale, setScale] = useState(1);
  const [copyDialog, setCopyDialog] = useState(true);
  const [copyError, setCopyError] = useState('');
  const [textEditing, setTextEditing] = useState(false);
  const [preview, setPreview] = useState(false);
  const [menu, setMenu] = useState<Menu>(null);
  const [opening, setOpening] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [overflow, setOverflow] = useState<string[]>([]);
  const [renderError, setRenderError] = useState('');
  const [notice, setNotice] = useState<Notice | null>(null);
  const [viewBounds, setViewBounds] = useState(narrowViewBounds);
  const file = useRef<HTMLInputElement>(null);
  const images = useRef<HTMLInputElement>(null);
  const insertHost = useRef<HTMLDivElement>(null);
  const shapeButton = useRef<HTMLButtonElement>(null);
  const dateButton = useRef<HTMLButtonElement>(null);
  const loadRequest = useRef(0);
  const menuHost = useRef<HTMLDivElement>(null);
  const previewExit = useRef<HTMLButtonElement>(null);
  const previewButton = useRef<HTMLButtonElement>(null);
  const copyButton = useRef<HTMLButtonElement>(null);
  const panelDrag = useRef<{ y: number; height: number } | null>(null);
  const tabTouch = useRef<{ tab: MobileTab; pointer: number; x: number; y: number } | null>(null);
  const createdUrl = useRef('');
  const index = sceneIndex(project?.objects ?? []);
  const validSelection = normalizedIds(project?.objects ?? [], selection);
  const object = validSelection.length === 1 ? index.get(validSelection[0])?.object : undefined;
  const template = project ? byTemplate.get(project.templateId)! : undefined;
  const splitObject = splitId ? index.get(splitId)?.object : undefined;
  const colorOwner = project ? selectionColorOwner(project, validSelection) : undefined;

  useEffect(() => {
    try { localStorage.setItem('lineform-appearance', JSON.stringify(appearance)); } catch { /* optional storage */ }
    document.documentElement.style.colorScheme = appearance.theme === 'silver' ? 'light' : 'dark';
  }, [appearance]);
  useEffect(() => {
    const resize = () => setViewBounds(narrowViewBounds());
    window.addEventListener('resize', resize);
    window.visualViewport?.addEventListener('resize', resize);
    window.visualViewport?.addEventListener('scroll', resize);
    return () => {
      window.removeEventListener('resize', resize);
      window.visualViewport?.removeEventListener('resize', resize);
      window.visualViewport?.removeEventListener('scroll', resize);
    };
  }, []);
  useEffect(() => {
    if (!menu) return;
    const outside = (event: PointerEvent) => {
      if (!(menu === 'shapes' ? insertHost : menuHost).current?.contains(event.target as Node)) setMenu(null);
    };
    window.addEventListener('pointerdown', outside);
    return () => window.removeEventListener('pointerdown', outside);
  }, [menu]);
  useEffect(() => { if (preview) previewExit.current?.focus(); }, [preview]);
  const renderResult = useCallback((ids: string[], error?: string, measurements?: Record<string, { size: number; tracking: number }>) => {
    setOverflow(ids); setRenderError(error ?? ''); setFittedText(measurements ?? {});
  }, []);
  const theme = (value: Theme) => {
    setAppearance((previous) => previous.theme === value ? previous : { ...previous, theme: value });
  };
  const focusCopyAction = () => requestAnimationFrame(() => copyButton.current?.focus());
  const enterProject = (next: Project, imported = false) => {
    doc.open(next);
    setCatalog(imageCatalog());
    setExpanded([]); setCropId(null); setFittedText({});
    setSelection(imported ? [] : orderedQuote(next).slice(0, 1).map((item) => item.id));
    setRail('quick'); setMobileTab('quick'); setViewport(fitted);
    setOverflow([]); setNotice(null); setPreview(false); setMenu(null); setTextEditing(false);
    setCopyDialog(false); setCopyError('');
    focusCopyAction();
  };
  const start = async (title: string, parts: string[], split?: string[]) => {
    const request = ++loadRequest.current;
    setOpening(true);
    setNotice(null);
    setCopyError('');
    try {
      const base = instantiate('typographic-poster', '4:5', { quote: parts.join(''), title });
      const quote = orderedQuote(base)[0];
      const result = split && quote ? splitText(base, quote.id, split) : undefined;
      await resolveResources(result?.project ?? base);
      if (request !== loadRequest.current) return;
      enterProject(base);
      if (result?.ids.length) {
        doc.change(() => result.project);
        setSelection(result.ids.slice(0, 1));
      }
    } catch (error) {
      if (request === loadRequest.current) setCopyError(error instanceof Error ? error.message : '无法载入排版。请重试。');
    } finally { if (request === loadRequest.current) setOpening(false); }
  };
  const openFile = async (input?: File) => {
    if (!input) return;
    const request = ++loadRequest.current;
    setOpening(true);
    setCopyError('');
    try {
      const next = await parseProject(await input.text());
      await resolveResources(next);
      if (request !== loadRequest.current) return;
      enterProject(next, true);
      setNotice({ message: '已打开项目。' });
    } catch (error) {
      if (request !== loadRequest.current) return;
      const message = error instanceof Error ? error.message : '无法打开项目。';
      if (copyDialog) setCopyError(message); else setNotice({ message, error: true });
    } finally { if (request === loadRequest.current) setOpening(false); }
  };
  const chooseTab = (tab: RailTab) => {
    setReplace(false);
    setRail(tab);
    setMobileTab(tab);
  };
  const select = (ids: string[]) => {
    const current = doc.live.current;
    if (!current) return;
    const entries = sceneIndex(current.objects);
    const picked = normalizedIds(current.objects, ids).filter((id) => {
      const entry = entries.get(id)!;
      return ids.length === 1 || !entry.locked && permissions(entry.object).group;
    });
    setSelection(picked);
    setExpanded((before) => [...new Set([...before, ...picked.flatMap((id) => entries.get(id)!.ancestors)])]);
    if (cropId && (picked.length !== 1 || picked[0] !== cropId)) setCropId(null);
    setReplace(false);
    setTextEditing(false);
  };
  const toggleExpand = (id: string) => {
    const close = expanded.includes(id);
    setExpanded((before) => close ? before.filter((item) => item !== id) : [...before, id]);
    if (close && validSelection.some((item) => index.get(item)?.ancestors.includes(id))) select([id]);
  };
  const update = (id: string, change: (item: SceneObject) => SceneObject) =>
    doc.change((current) => updateObject(current, id, change));
  const closeDate = () => { setDateTemplate(null); requestAnimationFrame(() => dateButton.current?.focus()); };
  const applyTemplate = (id: TemplateId, calendar?: CalendarState) => {
    const current = doc.live.current;
    if (!current) return;
    const next = changeTemplate(current, id, calendar);
    doc.change(() => next);
    if (id !== current.templateId) {
      setExpanded([]);
      setCropId(null);
      select(orderedQuote(next).slice(0, 1).map((item) => item.id));
    }
    setOverflow([]); setNotice(null);
    if (dateTemplate) closeDate();
  };
  const chooseTemplate = (id: TemplateId) => {
    if (byTemplate.get(id)?.isCalendar && !doc.live.current?.calendar) setDateTemplate(id);
    else applyTemplate(id);
  };
  const ratio = (value: Ratio) => {
    doc.change((current) => changeRatio(current, value));
    setViewport(fitted); setOverflow([]); setCropId(null);
  };
  const insert = (layer: SceneObject) => {
    doc.change((current) => insertObject(current, layer));
    select([layer.id]);
    setMenu(null);
  };
  const addAsset = (asset: ImageAsset) => {
    if (doc.live.current) insert(assetLayer(asset, doc.live.current));
  };
  const replaceAsset = (asset: ImageAsset, target = object) => {
    if (target?.kind !== 'image' || !permissions(target).edit) return;
    doc.change((current) => replaceImage(current, target.id, asset));
    setReplace(false);
  };
  const importFiles = async (files: File[]) => {
    if (!files.length || importing) return;
    setImporting(true);
    setNotice(null);
    const target = replace ? object : undefined;
    const failures: string[] = [];
    let first: ImageAsset | undefined;
    try {
      for (const source of files) {
        try { const asset = await importImage(source); first ??= asset; }
        catch (error) { failures.push(error instanceof Error ? error.message : source.name); }
      }
      setCatalog(imageCatalog());
      if (first) {
        setAssetCategory(first.category);
        if (target) replaceAsset(first, target);
      }
      if (failures.length) setNotice({ message: failures.join(' '), error: true });
    } finally { setImporting(false); }
  };
  const remove = () => {
    const current = doc.live.current;
    if (!current) return;
    const next = removeObjects(current, validSelection);
    doc.change(() => next);
    const remaining = sceneIndex(next.objects);
    select(validSelection.filter((id) => remaining.has(id)));
  };
  const duplicate = () => {
    if (!object || !doc.live.current) return;
    const result = duplicateObject(doc.live.current, object.id);
    doc.change(() => result.project);
    if (result.id) select([result.id]);
  };
  const group = (ungroup: boolean) => {
    if (!doc.live.current) return;
    doc.end();
    const result = ungroup ? ungroupObjects(doc.live.current, validSelection) : groupObjects(doc.live.current, validSelection);
    doc.change(() => result.project);
    if (result.ids.length) select(result.ids);
  };
  const order = (id: string, offset: number) => doc.change((current) => reorderObject(current, id, offset));
  const applySplit = (parts: string[]) => {
    if (!splitId || !doc.live.current) return;
    const result = splitText(doc.live.current, splitId, parts);
    doc.change(() => result.project);
    if (result.ids.length) select(result.ids.slice(0, 1));
    setSplitId(null);
  };
  const editSource = (title: string, parts: string[], split?: string[]) => {
    const current = doc.live.current;
    if (!current) { void start(title, parts, split); return; }
    let next = setCopy(current, title, parts);
    const quote = orderedQuote(next)[0];
    if (split && quote) {
      const result = splitText(next, quote.id, split);
      next = result.project;
      select(result.ids.slice(0, 1));
    }
    doc.change(() => next);
    closeCopy();
  };
  const changeZoom = (delta: number) => setViewport((current) => ({ ...current, zoom: Math.max(0.2, Math.min(8, current.zoom * delta)) }));
  const leavePreview = () => { setPreview(false); requestAnimationFrame(() => previewButton.current?.focus()); };
  const editCopy = () => { setMenu(null); setCopyError(''); setCopyDialog(true); };
  const closeCopy = () => {
    loadRequest.current++;
    setOpening(false); setCopyError(''); setCopyDialog(false);
    focusCopyAction();
  };
  const download = async (kind: ExportKind) => {
    const current = doc.live.current;
    if (!current || exporting) return;
    setExporting(true);
    setMenu(null);
    setNotice(null);
    try {
      const blob = kind === 'json' ? new Blob([await serializeProject(current)], { type: 'application/json' }) : await rasterize(current, kind);
      const title = byTemplate.get(current.templateId)?.name ?? '作品';
      const filename = `Lineform-${title}-${current.ratio.replace(':', 'x')}.${kind === 'jpeg' ? 'jpg' : kind}`;
      if (createdUrl.current) URL.revokeObjectURL(createdUrl.current);
      const url = URL.createObjectURL(blob);
      createdUrl.current = url;
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      setNotice({ message: kind === 'json' ? '项目已导出。' : '图片已导出。', url, filename });
    } catch (error) {
      setNotice({ message: error instanceof Error ? error.message : '导出失败，请重试。', error: true });
    } finally { setExporting(false); }
  };
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.key === 'Process') return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"], [role="slider"]')) return;
      if (copyDialog || dateTemplate || splitId) return;
      if (event.key === 'Escape' && menu) { if (menu === 'shapes') shapeButton.current?.focus(); setMenu(null); return; }
      if (event.key === 'Escape' && preview) { leavePreview(); return; }
      if (!project || preview) return;
      const modifier = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      if (modifier && ['z', 'y'].includes(key)) {
        event.preventDefault();
        if (event.shiftKey || key === 'y') doc.redo(); else doc.undo();
        return;
      }
      if (modifier && key === 'g') { event.preventDefault(); group(event.shiftKey); return; }
      if (modifier && key === 's') { event.preventDefault(); void download('json'); return; }
      if (event.key === 'Escape') { if (cropId) setCropId(null); else select([]); return; }
      if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); remove(); return; }
      if (target?.closest('button, a, [role="button"]')) return;
      const move = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[event.key];
      if (move && validSelection.length) {
        event.preventDefault();
        const distance = event.shiftKey ? 10 : 1;
        doc.change((current) => {
          const changes: Record<string, Geometry> = {};
          for (const entry of sceneIndex(current.objects).values()) if (validSelection.includes(entry.object.id) && entry.visible && permissions(entry.object).move) {
            changes[entry.object.id] = { ...entry.world, x: entry.world.x + move[0] * distance, y: entry.world.y + move[1] * distance };
          }
          return withGeometry(current, changes);
        });
      }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  });

  const resizePanel = (value: number) => setPanelHeight(Math.max(58, Math.min((viewBounds?.height ?? window.innerHeight) * .58, value)));
  const openMobileTab = (tab: MobileTab) => {
    if (tab === 'inspector') setMobileTab(tab); else chooseTab(tab);
    if (panelHeight <= 72) resizePanel(270);
  };
  const projectInput = <input ref={file} type="file" accept=".json,application/json" className="visually-hidden" tabIndex={-1} aria-hidden="true"
    onChange={(event) => { void openFile(event.target.files?.[0]); event.target.value = ''; }} />;
  const toast = notice && <div className={`toast${notice.error ? ' error' : ''}`} role={notice.error ? 'alert' : 'status'}>
    <span>{notice.message}</span>{notice.url && <><a href={notice.url} download={notice.filename}>再次保存</a>{!notice.filename?.endsWith('.json') && <a href={notice.url} target="_blank" rel="noreferrer">打开图片</a>}</>}
    <button className="icon-button" aria-label="关闭通知" onClick={() => setNotice(null)}><X size={14} /></button></div>;

  return <div className={`app-shell studio${preview ? ' preview-mode' : ''}`} data-theme={appearance.theme}
    data-empty={!project} style={{ '--panel-height': `${project ? panelHeight : 66}px`,
      '--view-height': viewBounds ? `${viewBounds.height}px` : undefined,
      '--view-top': viewBounds ? `${viewBounds.top}px` : undefined } as React.CSSProperties}>
    <header className="studio-top">
      <div className="studio-identity"><Brand /><span className="header-separator" /><div className="document-name">
        <strong>{template?.name ?? '未打开项目'}</strong>
      </div></div>
      <div className="studio-edits">
        <button ref={copyButton} className="quiet-button edit-copy-button" aria-label="编辑原文" title="编辑原文" onClick={editCopy}><PencilLine size={16} /><span>编辑原文</span></button>
        <div className="history-group" aria-label="编辑历史">
          <button className="icon-button" disabled={!doc.canUndo} aria-label="撤销" title="撤销 (Ctrl+Z)" onClick={doc.undo}><Undo2 size={17} /></button>
          <button className="icon-button" disabled={!doc.canRedo} aria-label="重做" title="重做 (Ctrl+Shift+Z)" onClick={doc.redo}><Redo2 size={17} /></button>
        </div>
      </div>
      <div className="studio-tools" ref={menuHost}>
        <button ref={previewButton} className="quiet-button preview-button" aria-label="纯净预览" title="纯净预览" disabled={!project}
          onClick={() => { setMenu(null); setPreview(true); }}><Eye size={16} /><span>纯净预览</span></button>
        <button className="icon-button file-button" aria-label="打开项目" title="打开项目" onClick={() => file.current?.click()}><FileUp size={17} /></button>
        <button className="icon-button" aria-label="主题与画布围板" title="主题与画布围板" aria-expanded={menu === 'settings'} onClick={() => setMenu(menu === 'settings' ? null : 'settings')}><Settings2 size={17} /></button>
        <button className="primary-button export-button" aria-expanded={menu === 'export'} onClick={() => setMenu(menu === 'export' ? null : 'export')} disabled={!project || exporting}><Download size={16} /><span>{exporting ? '正在导出' : '导出'}</span><ChevronDown size={13} /></button>
        {project && menu === 'export' && <div className="tool-popover export-popover" aria-label="导出格式">
          <div className="popover-heading"><strong>导出作品</strong><small>{pixelSize(project.ratio)} PX</small></div>
          <button onClick={() => void download('png')}><strong>PNG 图片</strong><span>保留画板色组</span></button>
          <button onClick={() => void download('jpeg')}><strong>JPEG 图片</strong><span>高质量</span></button>
          <button onClick={() => void download('json')}><strong>JSON 项目</strong><span>保留可编辑图层</span></button>
        </div>}
        {menu === 'settings' && <div className="tool-popover settings-popover">
          <div className="popover-heading"><strong>工作台外观</strong></div>
          <div className="segmented"><button className={appearance.theme === 'graphite' ? 'active' : ''} aria-pressed={appearance.theme === 'graphite'} onClick={() => theme('graphite')}>柔石墨</button>
            <button className={appearance.theme === 'silver' ? 'active' : ''} aria-pressed={appearance.theme === 'silver'} onClick={() => theme('silver')}>银灰</button></div>
          <label className="range-field"><span>画布围板<output>{appearance.surround}</output></span>
            <input aria-label="画布围板灰度" type="range" min={0} max={255} step={1} value={appearance.surround} onChange={(event) => setAppearance({ ...appearance, surround: Number(event.target.value) })} />
          </label>
          <div className="surround-presets">{[0, 128, 255].map((value) => <button key={value} className={appearance.surround === value ? 'active' : ''} onClick={() => setAppearance({ ...appearance, surround: value })}><span style={{ background: `rgb(${value},${value},${value})` }} />{['黑', '灰', '白'][[0, 128, 255].indexOf(value)]}</button>)}</div>
          <label className="stack-field surround-choice">围板样式<select aria-label="画布围板样式" value={appearance.surroundStyle}
            onChange={(event) => setAppearance({ ...appearance, surroundStyle: event.target.value as SurroundStyle })}>
            {(Object.entries(surroundStyles) as [SurroundStyle, string][]).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select></label>
        </div>}
      </div>
    </header>
    {preview && <div className="preview-top"><Brand /><span>纯净预览</span><button ref={previewExit} className="secondary-button" onClick={leavePreview}><X size={15} /> 退出预览 <kbd>Esc</kbd></button></div>}
    <aside className={`studio-left${mobileTab !== 'inspector' ? ' mobile-active' : ''}`} aria-label="浏览面板">
      <div className="rail-tabs">{(Object.keys(railTabs) as RailTab[]).map((tab) => <button className={rail === tab ? 'active' : ''} key={tab} aria-pressed={rail === tab} disabled={!project} onClick={() => chooseTab(tab)}>{railTabs[tab]}</button>)}</div>
      <div className="rail-scroll">
        {project && rail === 'quick' && <TemplateRail project={project} onApply={chooseTemplate} onRatio={ratio}
          onPalette={(palette) => doc.change((current) => ({ ...current, palette }))} />}
        {project && rail === 'resources' && <ResourceRail assets={catalog} object={object} replace={replace} busy={importing}
          category={assetCategory} onCategory={setAssetCategory} onImport={() => images.current?.click()} onAdd={addAsset} onReplace={replaceAsset} />}
        {project && rail === 'layers' && <LayerRail project={project} selected={validSelection} onSelect={select} onOrder={order}
          expanded={expanded} onExpand={toggleExpand} onGroup={() => group(false)} onUngroup={() => group(true)}
          onDuplicate={duplicate} onDelete={remove} onToggle={(id, key) => update(id, (item) => ({ ...item, [key]: !item[key] }))} />}
      </div>
    </aside>
    <main className="studio-center" aria-label="画布工作区">
      {!preview && <div className="canvas-meta">
        <small className="numeric-text">{project ? pixelSize(project.ratio) + ' px' : '—'}</small>
        {project && <button ref={dateButton} className="quiet-button date-action" aria-label="日期" title={project.calendar?.date ?? '日期'}
          onClick={() => setDateTemplate(project.templateId)}><CalendarDays size={15} /><span>{project.calendar?.date ?? '日期'}</span></button>}
        {project && <div className="canvas-insert" ref={insertHost} aria-label="插入图层">
          <button className="quiet-button" onClick={() => insert(textLayer(project))}><Type size={15} />文本框</button>
          <button ref={shapeButton} className="quiet-button" aria-expanded={menu === 'shapes'} onClick={() => {
            setLineSubmenu(false); setMenu(menu === 'shapes' ? null : 'shapes');
          }}><Shapes size={15} />形状<ChevronDown size={12} /></button>
          <button className="quiet-button" onClick={() => { chooseTab('resources'); if (panelHeight <= 72) resizePanel(270); }}><Image size={15} />贴图</button>
          {menu === 'shapes' && <div className="tool-popover line-popover" aria-label="形状">
            <button className="quiet-button" onClick={() => insert(rectLayer(project))}><Square size={15} />矩形</button>
            <button className="quiet-button shape-submenu" aria-expanded={lineSubmenu} onClick={() => setLineSubmenu(!lineSubmenu)}>
              <Minus size={15} />线条<ChevronDown size={12} /></button>
            {lineSubmenu && <div className="shape-variants">{(Object.entries(lineNames) as [LineVariant, string][]).map(([variant, name]) =>
              <button className="quiet-button" key={variant} onClick={() => insert(lineLayer(project, variant))}>
                <span className={'line-icon ' + variant} aria-hidden="true" />{name}</button>)}</div>}
          </div>}
        </div>}
      </div>}
      <div className="canvas-wrap">
        {project ? <Artboard project={project} selection={validSelection} onSelect={select} onStart={doc.begin}
          onChange={(changes) => doc.change((current) => withGeometry(current, changes))} onCommit={doc.end} onCancel={doc.cancel}
          preview={preview} textEditing={textEditing || copyDialog || !!dateTemplate || !!splitId}
          surround={appearance.surround} surroundStyle={appearance.surroundStyle} viewport={viewport} onViewport={setViewport} onScale={setScale}
          expanded={expanded} cropId={cropId ?? undefined} onEndCrop={() => setCropId(null)}
          onCropChange={(id, change) => update(id, (item) => item.kind === 'image' ? change(item) : item)}
          onEditCopy={editCopy} onRenderResult={renderResult} />
          : <div className="empty-workspace" data-testid="lineform-empty-workspace"
            style={{ backgroundColor: `rgb(${appearance.surround} ${appearance.surround} ${appearance.surround})` }} />}
        {(overflow.length > 0 || renderError) && !preview && <div className="canvas-warning" role="status">
          <span>{renderError || `${overflow.length} 个文本框溢出`}</span>
          {overflow.length > 0 && <button onClick={() => { select([overflow[0]]); setMobileTab('inspector'); }}>查看文本框</button>}
        </div>}
      </div>
      {!preview && <div className="canvas-footer"><div className="zoom-tools">
        <button className="icon-button" aria-label="缩小" title="缩小" disabled={!project} onClick={() => changeZoom(1 / 1.2)}><Minus size={16} /></button>
        <output className="numeric-text">{project ? `${Math.round(scale * 100)}%` : '—'}</output>
        <button className="icon-button" aria-label="放大" title="放大" disabled={!project} onClick={() => changeZoom(1.2)}><Plus size={16} /></button>
        <button className="icon-button" aria-label="适合画板" title="适合画板" disabled={!project} onClick={() => setViewport(fitted)}><Maximize size={16} /></button>
      </div></div>}
    </main>
    <aside className={`studio-right${mobileTab === 'inspector' ? ' mobile-active' : ''}`} aria-label="属性面板">
      {project ? <Inspector key={object?.id ?? 'empty'} object={object} project={project} selection={validSelection} colorOwner={colorOwner}
        change={(edit) => object && update(object.id, edit)} onCopy={(item, value) => doc.change((current) => editText(current, item.id, value))}
        onSplit={(item) => { doc.end(); setSplitId(item.id); }}
        onAssets={() => { setReplace(true); setRail('resources'); setMobileTab('resources'); }}
        onCreateColorGroup={(name, channel, ink) => doc.change((current) => createColorGroup(current, validSelection, name, channel, ink))}
        onGroupInk={(owner, groupId, ink) => doc.change((current) => setGroupInk(current, owner, groupId, ink))}
        onDetachColor={(id, channel) => doc.change((current) => detachColor(current, id, channel))}
        onResetDate={(id) => doc.change((current) => resetDateBinding(current, id))}
        cropMode={!!object && cropId === object.id} onCropMode={(enabled) => setCropId(enabled && object?.kind === 'image' ? object.id : null)}
        fitted={object ? fittedText[object.id] : undefined}
        edit={{ begin: doc.begin, end: doc.end, cancel: doc.cancel }} overflow={overflow} onTextEditing={setTextEditing} />
        : <div className="rail-tabs"><span className="static-tab">属性</span></div>}
    </aside>
    {!preview && <div className="mobile-toolbar">
      <div className="mobile-handle-row"><button className="icon-button height-less" aria-label="缩小面板" disabled={!project} onClick={() => resizePanel(panelHeight - 92)}><Minus size={14} /></button>
        <button className="mobile-handle" aria-label="调整面板高度" title="拖动，或按向上和向下键" disabled={!project}
          onPointerDown={(event) => { panelDrag.current = { y: event.clientY, height: panelHeight }; event.currentTarget.setPointerCapture(event.pointerId); }}
          onPointerMove={(event) => { if (panelDrag.current) resizePanel(panelDrag.current.height + panelDrag.current.y - event.clientY); }}
          onPointerUp={() => { panelDrag.current = null; }} onPointerCancel={() => { panelDrag.current = null; }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') { event.preventDefault(); resizePanel(panelHeight + (event.key === 'ArrowUp' ? 40 : -40)); }
            if (event.key === 'Home') { event.preventDefault(); resizePanel(58); }
            if (event.key === 'End') { event.preventDefault(); resizePanel(window.innerHeight); }
          }}><span /></button>
        <button className="icon-button height-more" aria-label="扩大面板" disabled={!project} onClick={() => resizePanel(panelHeight + 92)}><Plus size={14} /></button></div>
      <div className="mobile-tabs">{(Object.keys(glyphs) as MobileTab[]).map((tab) => {
        const Glyph = glyphs[tab];
        return <button key={tab} aria-pressed={mobileTab === tab} disabled={!project} className={mobileTab === tab ? 'active' : ''} onClick={() => openMobileTab(tab)}
          onPointerDown={(event) => {
            if (event.pointerType === 'touch') tabTouch.current = { tab, pointer: event.pointerId, x: event.clientX, y: event.clientY };
          }}
          onPointerUp={(event) => {
            const touch = tabTouch.current;
            if (!touch || touch.pointer !== event.pointerId) return;
            tabTouch.current = null;
            if (touch.tab === tab && Math.hypot(touch.x - event.clientX, touch.y - event.clientY) <= 9) openMobileTab(tab);
          }}
          onPointerCancel={() => { tabTouch.current = null; }}><Glyph size={15} /> {tab === 'inspector' ? '属性' : railTabs[tab]}</button>;
      })}</div>
    </div>}
    {copyDialog ? <Dialog onClose={closeCopy}>
      <CopyDialog project={project} onClose={closeCopy} onOpen={() => file.current?.click()}
        opening={opening} loadError={copyError} onApply={editSource} />
      {projectInput}
    </Dialog> : projectInput}
    {dateTemplate && <Dialog onClose={closeDate}>
      <DateDialog name={byTemplate.get(dateTemplate)?.name ?? '日历'} prefill={project?.calendar} sidebar={dateTemplate === 'book-page-sidebar'}
        onClose={closeDate} onApply={(calendar) => applyTemplate(dateTemplate, calendar)} />
    </Dialog>}
    {splitObject?.kind === 'text' && <Dialog onClose={() => setSplitId(null)}><SplitDialog source={splitObject.text}
      onClose={() => setSplitId(null)} onApply={applySplit} /></Dialog>}
    <input ref={images} type="file" accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp" className="visually-hidden"
      tabIndex={-1} aria-hidden="true" multiple={!replace} onChange={(event) => {
        void importFiles(Array.from(event.target.files ?? [])); event.target.value = '';
      }} />
    {toast}
  </div>;
}
