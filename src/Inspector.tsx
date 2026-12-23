import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { AlignCenter, AlignLeft, AlignRight, ChevronDown, Eye, EyeOff, ImageUp, Layers3, Lock, LockKeyhole, Plus, Scissors, Unlock } from 'lucide-react';
import { fontById, fontCSS, fontSupportLabel, loadArtworkFont } from './fonts';
import { fonts } from './library';
import { colorRoles, lineWeightNames, permissions, type AssetObject, type ColorChannel, type ColorRole, type ComponentObject,
  type Geometry, type Ink, type LineObject, type LineWeight, type Project, type SceneObject, type TextObject, type TextStyle } from './model';
import { defaultDuotone, sourceAfterApertureChange, zoomImageSource, type ImageTreatment } from './images';
import { graduation } from './lines';
import { NumericField, type EditSession } from './NumericField';
import { inkValue, paletteFor, roleNames, type Palette } from './palettes';
import { canSplit, SourceField } from './Passage';
import { layerIcons } from './Rail';
import { colorMembership, sceneIndex } from './scene';
import './inspector.css';

export type ObjectChange = (change: (object: SceneObject) => SceneObject) => void;

function Section({ title, children, initial = true }: { title: string; children: ReactNode; initial?: boolean }) {
  const [open, setOpen] = useState(initial);
  const id = useId();
  return <section className="property-section">
    <button className="section-toggle" type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls={id}>
      <span>{title}</span><ChevronDown size={14} className={open ? '' : 'collapsed-chevron'} />
    </button>
    {open && <div className="section-content" id={id}>{children}</div>}
  </section>;
}

function RangeField({ label, value, min = 0, max = 1, step = .01, edit, onValue }: {
  label: string; value: number; min?: number; max?: number; step?: number; edit: EditSession; onValue: (value: number) => void;
}) {
  return <label className="range-field"><span>{label}<output>{Math.round(value * 100) / 100}</output></span><input aria-label={label}
    type="range" min={min} max={max} step={step} value={value}
    onPointerDown={(event) => { edit.begin(); event.currentTarget.setPointerCapture(event.pointerId); }}
    onPointerUp={edit.end} onLostPointerCapture={edit.end} onPointerCancel={edit.cancel} onBlur={edit.end}
    onKeyDown={(event) => { if (['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) edit.begin(); }}
    onKeyUp={edit.end} onChange={(event) => onValue(Number(event.target.value))} /></label>;
}

function InkField({ ink, onInk, palette, label, edit }: { ink: Ink; onInk: (ink: Ink) => void; palette: Palette; label: string; edit: EditSession }) {
  const value = inkValue(ink, palette).toUpperCase();
  const [draft, setDraft] = useState<string>();
  return <div className="ink-field">
    <div className="ink-heading"><span>{label}</span>
      <label className="ink-picker"><input type="color" aria-label={label + '自定义颜色'} value={value}
        onFocus={edit.begin} onBlur={edit.end} onChange={(event) => onInk({ hex: event.target.value.toUpperCase() })} />
        <span>{'hex' in ink ? '自定义' : roleNames[ink.role]}</span>
      </label>
      <input className="ink-hex numeric-text" aria-label={label + ' HEX'} value={draft ?? value}
        onFocus={() => setDraft(value)} onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
          if (event.key === 'Escape') { event.preventDefault(); setDraft(value); } }}
        onBlur={() => {
          const normalized = draft?.trim().replace(/^#?/, '#').toUpperCase();
          if (normalized && /^#[0-9A-F]{6}$/.test(normalized) && normalized !== value) onInk({ hex: normalized });
          setDraft(undefined);
        }} />
    </div>
    <div className="ink-roles">{colorRoles.map((role) => <button key={role} type="button" className="secondary-button"
      aria-pressed={'role' in ink && ink.role === role} aria-label={'链接' + label + '到' + roleNames[role]}
      title={palette[role]} onClick={() => onInk({ role })}><span style={{ background: palette[role] }} />{roleNames[role]}</button>)}</div>
  </div>;
}

function FontField({ object, onFont }: { object: TextObject; onFont: (font: string) => void }) {
  const font = fontById.get(object.style.font);
  const labels = useMemo(() => fonts.map((face) => fontSupportLabel(face, object.text)), [object.text]);
  const selectedLabel = labels[fonts.findIndex((face) => face.id === font?.id)];
  useEffect(() => { if (font) void loadArtworkFont(font).catch(() => {}); }, [font]);
  return <><label className="line-field font-field"><span>字体</span>
    <span className="font-control">
      <span className="font-sample" aria-hidden="true" style={font ? fontCSS(font) : undefined}>Aa</span>
      <select aria-label="字体" value={object.style.font} style={font ? fontCSS(font) : undefined} onChange={(event) => onFont(event.target.value)}>
        {fonts.map((face, index) => <option key={face.id} value={face.id}>{face.name}{labels[index] ? ' · ' + labels[index] : ''}</option>)}
      </select>
    </span>
  </label>{selectedLabel && <small className="font-coverage-note">{selectedLabel}</small>}</>;
}

const treatmentNames = { none: '无', grayscale: '灰度', duotone: '色组双色', tint: '单色着色' } as const;
function Processing({ image, palette, edit, change }: { image: AssetObject; palette: Palette; edit: EditSession; change: (value: ImageTreatment) => void }) {
  const treatment = image.treatment;
  const endpoint = (label: string, part: 'shadow' | 'highlight') => treatment.mode === 'duotone' &&
    <label className="line-field" key={part}><span>{label}</span><select aria-label={label} value={treatment[part]} onChange={(event) => {
      const role = event.target.value as ColorRole;
      const other = part === 'shadow' ? 'highlight' : 'shadow';
      change({ ...treatment, [part]: role, [other]: role === treatment[other] ? treatment[part] : treatment[other] });
    }}>{colorRoles.map((role) => <option key={role} value={role}>{roleNames[role] + ' · ' + palette[role]}</option>)}</select></label>;
  return <>
    <label className="line-field"><span>处理</span><select aria-label="图像色彩处理" value={treatment.mode} onChange={(event) => {
      const mode = event.target.value as keyof typeof treatmentNames;
      if (mode === 'grayscale') change({ mode, strength: 1 });
      else if (mode === 'duotone') change(defaultDuotone(palette));
      else if (mode === 'tint') change({ mode, ink: { role: 'text' } });
      else change({ mode });
    }}>{Object.entries(treatmentNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    {treatment.mode === 'grayscale' && <RangeField label="灰度强度" value={treatment.strength} edit={edit} onValue={(strength) => change({ ...treatment, strength })} />}
    {endpoint('暗部', 'shadow')}{endpoint('亮部', 'highlight')}
    {treatment.mode === 'tint' && <InkField label="着色墨色" palette={palette} ink={treatment.ink} edit={edit} onInk={(ink) => change({ ...treatment, ink })} />}
    {treatment.mode !== 'none' && <button className="quiet-button clear-treatment" onClick={() => change({ mode: 'none' })}>清除处理</button>}
  </>;
}

function Transform({ object, change, edit, aperture = false }: {
  object: SceneObject; change: (patch: Partial<Geometry>) => void; edit: EditSession; aperture?: boolean;
}) {
  return <div className="property-grid">
    <NumericField label="X" value={object.x} unit="px" edit={edit} onValue={(x) => change({ x })} />
    <NumericField label="Y" value={object.y} unit="px" edit={edit} onValue={(y) => change({ y })} />
    <NumericField label={object.kind === 'line' ? '长度' : object.protection === 'watermark' ? '尺寸' : '宽度'} value={object.w} min={1} max={100000}
      unit="px" edit={edit} onValue={(w) => change({ w })} />
    {object.kind !== 'line' && object.protection !== 'watermark' && <NumericField label="高度" value={object.h} min={1} max={100000}
      unit="px" edit={edit} onValue={(h) => change({ h })} />}
    {object.kind === 'component' && <NumericField label="缩放" value={object.scale * 100} min={.01} max={100000} step={1}
      unit="%" edit={edit} onValue={(percent) => change({ w: object.w * (percent / 100) / object.scale })} />}
    {!aperture && permissions(object).rotate && <NumericField label="旋转" value={object.rotation} unit="°" edit={edit} onValue={(rotation) => change({ rotation })} />}
  </div>;
}

function LineSettings({ object, boardWidth, edit, onChange }: { object: LineObject; boardWidth: number; edit: EditSession; onChange: (patch: Partial<LineObject>) => void }) {
  const marks = object.variant === 'graduated' ? graduation(object) : undefined;
  const [dashLength, gapLength] = object.dash ?? [12 * boardWidth / 1080, 9 * boardWidth / 1080];
  return <>
    <label className="line-field"><span>线宽</span><select aria-label="线宽" value={object.weight}
      onChange={(event) => onChange({ weight: event.target.value as LineWeight, strokeWidth: undefined })}>
      {Object.entries(lineWeightNames).map(([id, name]) => <option value={id} key={id}>{name}</option>)}</select></label>
    {marks && <>
      <label className="check-field"><input type="checkbox" checked={marks.fixedCount} onChange={(event) => onChange({ fixedCount: event.target.checked })} />固定格数</label>
      <div className="property-grid">
        <NumericField label="格数" value={marks.count} min={1} max={1000} precision={0} disabled={!marks.fixedCount}
          edit={edit} onValue={(intervals) => onChange({ intervals: Math.round(intervals) })} />
        <NumericField label="格长" value={marks.interval} min={1} max={100000}
          unit="px" edit={edit} onValue={(intervalLength) => onChange({ intervalLength })} />
      </div>
    </>}
    {object.variant === 'dashed' && <div className="property-grid">
      <NumericField label="段长" value={dashLength} min={1} max={100000} unit="px" edit={edit} onValue={(value) => onChange({ dash: [value, gapLength] })} />
      <NumericField label="间距" value={gapLength} min={1} max={100000} unit="px" edit={edit} onValue={(value) => onChange({ dash: [dashLength, value] })} />
    </div>}
  </>;
}

export interface InspectorProps {
  object?: SceneObject;
  project: Project;
  selection: string[];
  colorOwner?: ComponentObject;
  change: ObjectChange;
  onCopy: (object: TextObject, value: string) => void;
  onSplit: (object: TextObject) => void;
  onAssets: () => void;
  onCreateColorGroup: (name: string, channel?: ColorChannel, ink?: Ink) => void;
  onGroupInk: (ownerId: string, groupId: string, ink: Ink) => void;
  onDetachColor: (id: string, channel: ColorChannel) => void;
  onResetDate: (id: string) => void;
  cropMode: boolean;
  onCropMode: (enabled: boolean) => void;
  fitted?: { size: number; tracking: number };
  edit: EditSession;
  overflow: string[];
  onTextEditing: (editing: boolean) => void;
}

function ComponentColors({ owner, palette, edit, onCreateColorGroup, onGroupInk, wholeComponent }:
  Pick<InspectorProps, 'edit' | 'onCreateColorGroup' | 'onGroupInk'> & { owner: ComponentObject; palette: Palette; wholeComponent: boolean }) {
  const [name, setName] = useState('');
  return <Section title="色彩处理">
    {wholeComponent && !owner.colorGroups.length && <div className="ink-roles" aria-label="组合颜色">
      {colorRoles.map((role) => <button className="secondary-button" key={role} type="button" aria-label={'链接组合颜色到' + roleNames[role]}
        onClick={() => onCreateColorGroup('组合颜色', undefined, { role })}><span style={{ background: palette[role] }} />{roleNames[role]}</button>)}
    </div>}
    {owner.colorGroups.map((group) => <div className="group-ink" key={group.id}>
      <InkField label={group.name} palette={palette} ink={group.ink} edit={edit} onInk={(ink) => onGroupInk(owner.id, group.id, ink)} />
      <small>{group.members.length} 项联动</small>
    </div>)}
    <form className="make-color-group" onSubmit={(event) => {
      event.preventDefault();
      const trimmed = name.trim();
      if (!trimmed) return;
      onCreateColorGroup(trimmed);
      setName('');
    }}>
      <input value={name} maxLength={40} aria-label="联动色组名称" placeholder="联动色组名称" onChange={(event) => setName(event.target.value)} />
      <button className="secondary-button" disabled={!name.trim()} type="submit"><Plus size={14} />新建色组</button>
    </form>
  </Section>;
}

const kinds = { text: '文本框', line: '线条', image: '图片', rect: '矩形', component: '组件' } as const;
const alignments = [{ value: 'left', label: '左对齐', Icon: AlignLeft }, { value: 'center', label: '居中', Icon: AlignCenter },
  { value: 'right', label: '右对齐', Icon: AlignRight }] as const;
const displayMeasure = (value: number) => Math.round(value * 100) / 100;

export function Inspector({ object, project, selection, colorOwner, change, onCopy, onSplit, onAssets, onCreateColorGroup, onGroupInk,
  onDetachColor, onResetDate, cropMode, onCropMode, fitted, edit, overflow, onTextEditing }: InspectorProps) {
  const [composing, setComposing] = useState(false);
  const palette = paletteFor(project.palette);
  const selectedCount = selection.length;
  const componentColors = colorOwner && <ComponentColors key={colorOwner.id} owner={colorOwner} palette={palette} edit={edit}
    wholeComponent={object?.id === colorOwner.id}
    onCreateColorGroup={onCreateColorGroup} onGroupInk={onGroupInk} />;
  const set = (patch: object) => change((current) => ({ ...current, ...patch }));
  const setStyle = (patch: Partial<TextStyle>) => change((current) => current.kind === 'text'
    ? { ...current, style: { ...current.style, ...patch } } : current);
  if (!object) return <div className="inspector-inner">
    <div className="rail-tabs inspector-tabs"><span className="static-tab">属性</span></div>
    {componentColors ? <><div className="object-heading"><strong>{'已选 ' + selectedCount + ' 个图层'}</strong></div>{componentColors}</> :
      <div className="blank-inspector"><Layers3 size={26} /><strong>{selectedCount > 1 ? '已选 ' + selectedCount + ' 个图层' : '选择一个图层'}</strong>
        <span>{selectedCount > 1 ? '在画板上调整所选图层。' : '点选画板或在图层列表中选择。'}</span></div>}
  </div>;
  const allowed = permissions(object);
  const entries = sceneIndex(project.objects);
  const inheritedLock = entries.get(object.id)?.ancestors.some((id) => entries.get(id)?.object.locked);
  const showEdit = !inheritedLock && allowed.edit;
  const showColor = !inheritedLock && allowed.recolor;
  const adjustAperture = object.kind === 'image' && cropMode;
  const transform = (patch: Partial<Geometry>) => {
    if (!adjustAperture) return set(patch);
    change((item) => {
      if (item.kind !== 'image') return item;
      const frame = { ...item, ...patch };
      return { ...frame, source: sourceAfterApertureChange(item, frame) };
    });
  };
  const Icon = layerIcons[object.kind];
  const objectColor = (label: string, channel: ColorChannel, ink: Ink, onInk: (value: Ink) => void) => {
    const linked = colorMembership(project.objects, object.id, channel);
    if (!linked) return <InkField label={label} palette={palette} edit={edit} ink={ink} onInk={onInk} />;
    const value = inkValue(linked.group.ink, palette);
    return <div className="linked-ink">
      <span className="ink-chip" style={{ background: value }} />
      <div><strong>{linked.group.name}</strong><small>{value}</small></div>
      <button className="secondary-button" onClick={() => onDetachColor(object.id, channel)}>解除联动</button>
    </div>;
  };
  return <div className="inspector-inner">
    <div className="rail-tabs inspector-tabs"><span className="static-tab">属性</span></div>
    <div className="object-heading"><span className="object-avatar"><Icon size={19} /></span>
      <div><strong>{object.name}</strong><span>{object.protection === 'watermark' ? '作品水印' : object.protection === 'background' ? '画板背景' : kinds[object.kind]}</span></div>
      {object.protection && <span className="protected-state" aria-label="受保护" title="受保护"><LockKeyhole size={15} /></span>}
      {showEdit && object.kind === 'image' && <button aria-label="替换图片" title="替换图片" className="icon-button" onClick={onAssets}><ImageUp size={15} /></button>}
      {!inheritedLock && allowed.visibility && <button aria-label={object.visible ? '隐藏当前图层' : '显示当前图层'} className="icon-button"
        onClick={() => set({ visible: !object.visible })}>{object.visible ? <Eye size={16} /> : <EyeOff size={16} />}</button>}
      {!inheritedLock && allowed.lock && <button aria-label={object.locked ? '解锁当前图层' : '锁定当前图层'} className="icon-button"
        onClick={() => set({ locked: !object.locked })}>{object.locked ? <Lock size={15} /> : <Unlock size={16} />}</button>}
    </div>
    {overflow.includes(object.id) && <p className="fit-notice" role="status">文字超出文本框。可拆分文本、微调字号与字距，或扩大文本框。</p>}
    <div className="inspector-properties">
      {showEdit && object.kind === 'text' && <>
        <Section title="文字排版">
          <div className="field-heading"><label htmlFor="inspector-content">{object.binding?.kind === 'quote' ? '正文' : '文字内容'}</label>
            {allowed.split && <button type="button" className="quiet-button split-trigger" disabled={composing || !canSplit(object.text)}
              onClick={() => onSplit(object)}><Scissors size={14} />拆分文本</button>}</div>
          <SourceField id="inspector-content" value={object.text} onValue={(value) => onCopy(object, value)} onComposition={setComposing}
            onFocus={() => { edit.begin(); onTextEditing(true); }} onBlur={() => { edit.end(); onTextEditing(false); }} />
          {object.dateBinding === false && <button type="button" className="quiet-button clear-treatment" onClick={() => onResetDate(object.id)}>恢复日期字段</button>}
          <FontField object={object} onFont={(font) => setStyle({ font })} />
          <div className="property-grid">
            <NumericField label={object.autoFit ? '起始字号' : '字号'} value={object.style.size} min={1} max={10000} unit="px" edit={edit}
              onValue={(size) => setStyle({ size })} />
            <NumericField label="字距" value={object.style.tracking} min={-1000} max={1000} step={.25} unit="px" edit={edit} onValue={(tracking) => setStyle({ tracking })} />
            <NumericField label="行高" value={object.lineHeight} min={.3} max={10} step={.05} unit="×" edit={edit} onValue={(lineHeight) => set({ lineHeight })} />
          </div>
          <div className="fit-controls"><label className="check-field"><input type="checkbox" checked={object.autoFit} onChange={(event) => set({ autoFit: event.target.checked })} />自动缩小</label>
            <NumericField label="最小字号" value={object.minSize} min={1} max={object.style.size} disabled={!object.autoFit}
              unit="px" edit={edit} onValue={(minSize) => set({ minSize })} /></div>
          {object.autoFit && fitted && <dl className="fitted-values">
            <div><dt>实际字号</dt><dd className="numeric-text">{displayMeasure(fitted.size)} px</dd></div>
            <div><dt>实际字距</dt><dd className="numeric-text">{displayMeasure(fitted.tracking)} px</dd></div>
          </dl>}
          <div className="align-row"><span>水平</span><div className="segmented" aria-label="对齐方式">
            {alignments.map(({ value, label, Icon }) => <button key={value} aria-label={label} title={label} aria-pressed={object.align === value}
              className={object.align === value ? 'active' : ''} onClick={() => set({ align: value })}><Icon size={15} /></button>)}
          </div></div>
          <label className="line-field"><span>垂直</span><select aria-label="垂直对齐" value={object.vertical} onChange={(event) => set({ vertical: event.target.value })}>
            <option value="top">顶部</option><option value="middle">居中</option><option value="bottom">底部</option></select></label>
          <label className="line-field"><span>书写</span><select aria-label="书写方向" value={object.writingMode} onChange={(event) => set({ writingMode: event.target.value })}>
            <option value="horizontal">横排</option><option value="vertical">竖排</option></select></label>
        </Section>
        <Section title="颜色">{objectColor('文字颜色', 'ink', object.style.color, (color) => setStyle({ color }))}</Section>
      </>}
      {object.kind === 'text' && object.protection === 'watermark' && <>
        <Section title="文字排版"><FontField object={object} onFont={(font) => setStyle({ font })} /></Section>
        <Section title="颜色">{objectColor('水印颜色', 'ink', object.style.color, (color) => setStyle({ color }))}</Section>
      </>}
      {showEdit && object.kind === 'line' && <>
        <Section title="线条"><LineSettings object={object} boardWidth={project.width} edit={edit} onChange={set} /></Section>
        <Section title="颜色">{objectColor('线条颜色', 'ink', object.color, (color) => set({ color }))}</Section>
      </>}
      {showColor && object.kind === 'rect' && <Section title={object.protection === 'background' ? '色彩处理' : '矩形'}>
        {showEdit && <NumericField label="圆角" value={object.radius} min={0} max={Math.min(object.w, object.h) / 2} unit="px"
          edit={edit} onValue={(radius) => set({ radius })} />}
        {objectColor(object.protection === 'background' ? '背景颜色' : '填充颜色', 'fill', object.fill, (fill) => set({ fill }))}
      </Section>}
      {!inheritedLock && allowed.move && <Section title="变换" initial={object.kind !== 'text' || object.protection === 'watermark'}>
        <Transform object={object} change={transform} edit={edit} aperture={adjustAperture} />
      </Section>}
      {showEdit && object.kind === 'image' && <>
        <Section title="裁切">
          <label className="check-field"><input type="checkbox" checked={cropMode} onChange={(event) => onCropMode(event.target.checked)} />固定图像</label>
          <NumericField label="裁切缩放" value={object.source.scale * 100} min={.001} max={100000000} step={1} unit="%" edit={edit}
            onValue={(percent) => change((item) => item.kind === 'image' ? { ...item, source: zoomImageSource(item, percent / 100) } : item)} />
        </Section>
        <Section title="色彩处理"><Processing image={object} palette={palette} edit={edit} change={(treatment) => set({ treatment })} /></Section>
      </>}
      {object.kind === 'component' && showEdit && componentColors}
    </div>
  </div>;
}
