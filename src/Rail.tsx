import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronRight, Copy, Eye, EyeOff, Group, Image, Layers, ListChecks, Lock,
  LockKeyhole, Minus, Plus, Square, Trash2, Type, Ungroup, Unlock } from 'lucide-react';
import { templates } from './library';
import { colorRoles, permissions, ratios, type Project, type Ratio, type SceneObject, type TemplateId, type TextObject } from './model';
import { groupableObjects, orderedQuote, previewTemplate } from './project';
import { allObjects, sceneIndex } from './scene';
import { paletteFamilies, paletteFor, palettes, roleNames, type Palette } from './palettes';
import { PreviewImage } from './Passage';
import { demoCalendar } from './calendar';
import type { ImageAsset } from './images';

export type RailTab = 'quick' | 'resources' | 'layers';
export const railTabs: Record<RailTab, string> = { quick: '视图', resources: '素材', layers: '图层' };


function PaletteMenu({ value, onPalette }: { value: string; onPalette: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popupId = useId();
  const selected = paletteFor(value);
  const chip = (palette: Palette) => palette.id.startsWith('charcoal-') ? palette.emphasis : palette.background;
  const close = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) trigger.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    wrapper.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus();
    const outside = (event: PointerEvent) => { if (!wrapper.current?.contains(event.target as Node)) close(false); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  return <div className="palette-field stack-field" ref={wrapper} onBlur={(event) => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) close(false);
  }}>
    <span>色组</span>
    <button type="button" ref={trigger} className="palette-trigger"
      aria-label={'色组 ' + selected.name} aria-haspopup="listbox" aria-controls={popupId} aria-expanded={open}
      onClick={() => setOpen(!open)} onKeyDown={(event) => {
        if (['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); setOpen(true); }
      }}>
      <i className="palette-chip" style={{ background: chip(selected) }} /><span>{selected.name}</span><ChevronDown size={13} />
    </button>
    {open && <div className="palette-popup" role="listbox" aria-label="色组" id={popupId} onKeyDown={(event) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
      const choices = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=option]'));
      const index = choices.indexOf(document.activeElement as HTMLButtonElement);
      const target = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1
        : event.key === 'ArrowUp' ? Math.max(0, index - 1) : event.key === 'ArrowDown' ? Math.min(choices.length - 1, index + 1) : -1;
      if (target >= 0) { event.preventDefault(); choices[target]?.focus(); }
    }}>
      {paletteFamilies.map((family) => <div key={family.id} role="group" aria-label={family.name}>
        <div className="palette-family-label" aria-hidden="true">{family.name}</div>
        {palettes.filter((item) => item.family === family.id).map((item) =>
          <button type="button" role="option" aria-selected={item.id === value} tabIndex={-1} key={item.id}
            onClick={() => { onPalette(item.id); close(true); }}><i className="palette-chip" style={{ background: chip(item) }} />{item.name}
            {item.id === value && <Check size={13} />}</button>)}
      </div>)}
    </div>}
  </div>;
}

export function TemplateRail({ project, onApply, onRatio, onPalette }: {
  project: Project; onApply: (id: TemplateId) => void; onRatio: (ratio: Ratio) => void; onPalette: (id: string) => void;
}) {
  const key = JSON.stringify([project.ratio, project.templateId, project.copy, project.palette, project.calendar,
    orderedQuote(project).map((object) => [object.id, object.style, object.writingMode, object.align, object.lineHeight]),
    allObjects(project.objects).find((object): object is TextObject => object.kind === 'text' && object.binding?.kind === 'title')?.style,
    project.objects.find((object) => object.protection === 'background')]);
  const designs = useMemo(() => {
    return templates.map((template) => ({ template, design: previewTemplate(project, template.id) }));
  }, [key]);
  const palette = paletteFor(project.palette);
  return <div className="template-rail">
    <div className="rail-title"><h2>排版模板</h2></div>
    <div className="view-filters">
      <PaletteMenu value={project.palette} onPalette={onPalette} />
      <label className="stack-field">比例<select aria-label="画板比例" value={project.ratio} onChange={(event) => onRatio(event.target.value as Ratio)}>
        {ratios.map((ratio) => <option key={ratio}>{ratio}</option>)}
      </select></label>
    </div>
    <dl className="view-swatches">{colorRoles.map((role) => <div key={role}>
      <dt><span style={{ background: palette[role] }} />{roleNames[role]}</dt><dd>{palette[role]}</dd>
    </div>)}</dl>
    <div className="template-grid">{designs.map(({ template, design }) => {
      const active = project.templateId === template.id;
      return <button key={template.id} aria-label={'应用模板 ' + template.name} className={'template-tile' + (active ? ' active' : '')}
        aria-pressed={active} onClick={() => onApply(template.id)}>
        <span className="template-image"><PreviewImage project={design} cacheKey={template.id + ':' + key} /></span>
        <strong>{template.name}</strong>
        {template.isCalendar && !project.calendar && <small className="demo-date">示例 <time dateTime={demoCalendar.date}>{demoCalendar.date}</time></small>}
      </button>;
    })}</div>
  </div>;
}

const categoryNames = { opaque: '图片', transparent: '透明背景图像' } as const;

export function ResourceRail({ assets, object, replace, busy, category, onCategory, onImport, onAdd, onReplace }: {
  assets: ImageAsset[]; object?: SceneObject; replace: boolean; busy: boolean;
  category: ImageAsset['category']; onCategory: (category: ImageAsset['category']) => void;
  onImport: () => void; onAdd: (asset: ImageAsset) => void; onReplace: (asset: ImageAsset) => void;
}) {
  const canReplace = object?.kind === 'image' && permissions(object).edit;
  const matching = assets.filter((asset) => asset.category === category);
  return <div className="resource-rail">
    <div className="rail-title"><h2>图片素材</h2><button className="secondary-button import-action" disabled={busy} onClick={onImport}><Plus size={14} />{busy ? '正在导入…' : '导入'}</button></div>
    <div className="resource-filters" aria-label="素材类别">
      {(Object.keys(categoryNames) as ImageAsset['category'][]).map((id) => <button key={id} aria-pressed={category === id}
        className={category === id ? 'active' : ''} onClick={() => onCategory(id)}>{categoryNames[id]}</button>)}
    </div>
    {replace && canReplace && <p className="rail-hint">{'选择或导入图片以替换「' + object.name + '」。'}</p>}
    {matching.length ? <div className="resource-grid">{matching.map((asset) =>
      <div className="asset-tile" key={asset.id}>
        <button className={'asset-image' + (asset.category === 'transparent' ? ' alpha-grid' : '')} title={asset.name}
          aria-label={(replace && canReplace ? '替换为 ' : '添加图片 ') + asset.name}
          onClick={() => replace && canReplace ? onReplace(asset) : onAdd(asset)}>
          <img loading="lazy" alt="" src={asset.thumbnail} /></button>
        <strong title={asset.name}>{asset.name}</strong>
        {!replace && canReplace && <button className="asset-replace" onClick={() => onReplace(asset)}>替换当前</button>}
      </div>)}</div> : <p className="resource-empty">此处还没有素材。可导入 PNG、JPEG 或 WebP 图像。</p>}
  </div>;
}

export const layerIcons = { text: Type, line: Minus, rect: Square, image: Image, component: Layers };

export function LayerRail({ project, selected, expanded, onExpand, onSelect, onToggle, onOrder, onDuplicate, onDelete, onGroup, onUngroup }: {
  project: Project; selected: string[]; expanded: string[]; onExpand: (id: string) => void;
  onSelect: (ids: string[]) => void; onToggle: (id: string, key: 'visible' | 'locked') => void;
  onOrder: (id: string, direction: number) => void; onDuplicate: () => void; onDelete: () => void;
  onGroup: () => void; onUngroup: () => void;
}) {
  const entries = sceneIndex(project.objects);
  const active = selected.length === 1 ? entries.get(selected[0]) : undefined;
  const [moving, setMoving] = useState('');
  const [multi, setMulti] = useState(false);
  const activeSiblings = active?.parent?.children ?? project.objects;
  const index = activeSiblings.findIndex((item) => item.id === active?.object.id);
  const canOrder = (direction: number) => Boolean(active && !active.locked && permissions(active.object).reorder &&
    activeSiblings[index + direction] && !activeSiblings[index + direction].protection);
  const canRemove = selected.some((id) => { const entry = entries.get(id); return entry && !entry.locked && permissions(entry.object).delete; });
  const canUngroup = selected.some((id) => { const entry = entries.get(id); return entry?.object.kind === 'component' && !entry.locked; });

  function rows(objects: SceneObject[], level = 0) {
    return objects.slice().reverse().map((object) => {
      const entry = entries.get(object.id)!;
      const inheritedLock = entry.ancestors.some((id) => entries.get(id)?.object.locked);
      const allowed = permissions(object);
      const Icon = layerIcons[object.kind];
      const chosen = selected.includes(object.id);
      const open = object.kind === 'component' && expanded.includes(object.id);
      const canDrop = moving && moving !== object.id && !object.protection && entries.get(moving)?.parent?.id === entry.parent?.id;
      return <div className="layer-node" key={object.id}>
        <div className={'layer-row' + (chosen ? ' active' : '') + (!entry.visible ? ' hidden-layer' : '') + (level ? ' nested-layer' : '')}
          style={{ '--layer-indent': Math.min(level, 8) * 13 + 'px' } as React.CSSProperties}
          draggable={allowed.reorder && !entry.locked} onDragStart={(event) => {
            if (!allowed.reorder || entry.locked) return;
            setMoving(object.id); event.dataTransfer.setData('text/plain', object.id); event.dataTransfer.effectAllowed = 'move';
          }}
          onDragEnd={() => setMoving('')}
          onDragOver={(event) => { if (canDrop) event.preventDefault(); }}
          onDrop={(event) => {
            if (!canDrop) return;
            event.preventDefault();
            const from = objects.findIndex((item) => item.id === moving);
            const to = objects.findIndex((item) => item.id === object.id);
            onOrder(moving, to - from); setMoving('');
          }}>
          {object.kind === 'component' && <button type="button" className="icon-button layer-disclosure" aria-expanded={open}
            aria-label={(open ? '折叠 ' : '展开 ') + object.name} onClick={() => onExpand(object.id)}>
            {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</button>}
          <button className="layer-select" aria-label={'选择图层 ' + object.name} aria-pressed={chosen}
            onClick={(event) => onSelect((event.shiftKey || multi) && allowed.group && !entry.locked
              ? chosen ? selected.filter((id) => id !== object.id) : [...selected, object.id] : [object.id])}>
            <Icon size={15} /><span>{object.name}</span></button>
          {object.protection && <span className="protected-state" aria-label="受保护" title="受保护"><LockKeyhole size={14} /></span>}
          {allowed.visibility && !inheritedLock && <button className={'icon-button row-action' + (object.visible ? '' : ' status')}
            aria-label={(object.visible ? '隐藏' : '显示') + '图层 ' + object.name} title={object.visible ? '隐藏' : '显示'}
            onClick={() => onToggle(object.id, 'visible')}>{object.visible ? <Eye size={15} /> : <EyeOff size={15} />}</button>}
          {allowed.lock && !inheritedLock && <button className={'icon-button row-action' + (object.locked ? ' status' : '')}
            aria-label={(object.locked ? '解锁' : '锁定') + '图层 ' + object.name} title={object.locked ? '解锁' : '锁定'}
            onClick={() => onToggle(object.id, 'locked')}>{object.locked ? <Lock size={15} /> : <Unlock size={15} />}</button>}
        </div>
        {object.kind === 'component' && open && <div role="group" aria-label={object.name + ' 的子图层'}>{rows(object.children, level + 1)}</div>}
      </div>;
    });
  }

  return <div className="layer-rail">
    <div className="rail-title"><h2>图层</h2><small>{entries.size} 层</small></div>
    <div className="component-toolbar">
      <button className="quiet-button" aria-pressed={multi} onClick={() => setMulti(!multi)} title="开启点击多选"><ListChecks size={15} />多选</button>
      <button className="quiet-button" disabled={!groupableObjects(project, selected).length} title="组合 (Ctrl+G)" onClick={onGroup}><Group size={15} />组合</button>
      <button className="quiet-button" disabled={!canUngroup} title="取消组合 (Ctrl+Shift+G)" onClick={onUngroup}><Ungroup size={15} />取消组合</button>
    </div>
    <div className="layer-toolbar">
      <span>从前到后</span><button className="icon-button" aria-label="图层上移" title="图层上移" disabled={!canOrder(1)} onClick={() => onOrder(selected[0], 1)}><ArrowUp size={15} /></button>
      <button className="icon-button" aria-label="图层下移" title="图层下移" disabled={!canOrder(-1)} onClick={() => onOrder(selected[0], -1)}><ArrowDown size={15} /></button>
      <div className="layer-toolbar-actions">
        <button className="icon-button" aria-label="复制所选图层" title="复制所选图层"
          disabled={!active || active.locked || !permissions(active.object).duplicate} onClick={onDuplicate}><Copy size={15} /></button>
        <button className="icon-button" aria-label="删除所选图层" title="删除所选图层" disabled={!canRemove} onClick={onDelete}><Trash2 size={15} /></button>
      </div>
    </div>
    <div className="layer-list">{rows(project.objects)}</div>
  </div>;
}

