import {
  colorRoles, dimensions, geometry, lineNames, lineWeightNames, permissions, ratios,
  type AssetObject, type CalendarInks, type CalendarState, type ColorChannel, type ColorGroup, type ComponentObject,
  type CopyData, type Geometry, type Ink, type LineObject, type LineVariant, type Project, type Ratio, type RectObject,
  type SceneObject, type TemplateId, type TextObject,
} from './model';
import { authorTemplate, templates } from './templates';
import { calendarComponent } from './calendarArtwork';
import { isCivilDate, demoCalendar } from './calendar';
import { palettes } from './palettes';
import { defaultArtworkFont, fontById, splitGraphemes } from './fonts';
import { dashFor, lineHeight, strokeFor, updateGraduation } from './lines';
import { embedImages, fitImageSource, getImageAsset, isImageSource, isImageTreatment, migrateImageSource, restoreImages,
  scaleImageSource, type ImageAsset } from './images';
import { allObjects, colorChannel, effectiveInk, localGeometry, mapTree, normalizedIds, objectInk, removeInvalidColors,
  replaceLayer, sceneColors, sceneIndex, toLocal, updateSiblings, withInk } from './scene';
import { rotatePoint, unionBounds } from './guides';
import legacyFurniture from './legacy-furniture.json';

export const byTemplate = new Map(templates.map((template) => [template.id, template]));
const defaults = { visible: true, locked: false, opacity: 1, rotation: 0 };
const authored = (project: Project) => authorTemplate(project.templateId, project.ratio, project.calendar, project.copy.quote, project.copy.title);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const clamp = (number: number, min: number, max: number) => Math.max(min, Math.min(max, number));
const close = (number: number, other: number) => Math.abs(number - other) < 1e-6;
const frameKeys = ['x', 'y', 'w', 'h', 'rotation'] as const;
const quotePart = (object: SceneObject): object is TextObject & { binding: { kind: 'quote'; partId: string } } =>
  object.kind === 'text' && object.binding?.kind === 'quote';
const titleBox = (object: SceneObject): object is TextObject & { binding: { kind: 'title' } } =>
  object.kind === 'text' && object.binding?.kind === 'title';

export function orderedQuote(project: Project) {
  const parts = new Map(allObjects(project.objects).filter(quotePart).map((object) => [object.binding.partId, object]));
  return project.quoteOrder.flatMap((id) => parts.get(id) ?? []);
}

export function sourceParts(project: Project): string[] {
  return orderedQuote(project).map((part) => {
    const pair = project.quoteSeparators?.[part.binding.partId];
    return pair ? pair.before + part.text + pair.after : part.text;
  });
}

function bottomLayer(width: number, height: number): RectObject {
  return { ...defaults, id: 'background', name: '画板背景', kind: 'rect', protection: 'background', visible: true, locked: true,
    x: 0, y: 0, w: width, h: height, fill: { role: 'background' }, radius: 0 };
}

function systemOrder(objects: SceneObject[]) {
  return [...objects.filter((object) => object.protection === 'background'), ...objects.filter((object) => !object.protection),
    ...objects.filter((object) => object.protection === 'watermark')];
}

export function instantiate(templateId: TemplateId, ratio: Ratio, copy: CopyData, palette = 'paper', calendar?: CalendarState): Project {
  const [width, height] = dimensions[ratio];
  const objects = authorTemplate(templateId, ratio, calendar, copy.quote, copy.title).objects;
  return { version: 4, templateId, ratio, copy, palette, calendar, width, height,
    objects: systemOrder([bottomLayer(width, height), ...objects]), quoteOrder: objects.filter(quotePart).map((object) => object.binding.partId),
    ratioEdits: {} };
}

function readingFrames(parts: readonly string[], frame: Geometry, writingMode: TextObject['writingMode']): Geometry[] {
  if (parts.length === 1) return [geometry(frame)];
  const vertical = writingMode === 'vertical';
  const span = vertical ? frame.w : frame.h;
  const gap = Math.min(span * .025, span * .2 / parts.length);
  const weights = parts.map((part) => Math.sqrt(Math.max(1, Array.from(part).length) + (part.match(/[\r\n\u2028\u2029]/g)?.length ?? 0) * 12));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let cursor = 0;
  return weights.map((weight) => {
    const length = (span - gap * (parts.length - 1)) * (.4 / parts.length + .6 * weight / total);
    const next = vertical ? { ...geometry(frame), x: frame.x + span - cursor - length, w: length }
      : { ...geometry(frame), y: frame.y + cursor, h: length };
    cursor += length + gap;
    return next;
  });
}

const styleKeys = ['font', 'size', 'tracking', 'color'] as const;
const textKeys = ['lineHeight', 'align', 'vertical', 'minSize', 'autoFit', 'writingMode'] as const;
const overrideKeys = new Set<string>([...textKeys, ...styleKeys.map((key) => 'style.' + key)]);

function carryText(from: TextObject, target: TextObject, overrides: string[] = []): TextObject {
  const style = { ...target.style, ...Object.fromEntries(styleKeys.filter((key) => overrides.includes('style.' + key)).map((key) => [key, from.style[key]])) };
  return { ...target, ...Object.fromEntries(textKeys.filter((key) => overrides.includes(key)).map((key) => [key, from[key]])),
    id: from.id, name: from.name, binding: from.binding, visible: from.visible, locked: from.locked, opacity: from.opacity,
    autoFit: from.autoFit, style };
}

function stripSavedSeparators(raw: string, saved?: { before: string; after: string }) {
  if (!saved) return { text: raw, before: '', after: '' };
  const before = raw.startsWith(saved.before) ? saved.before : '';
  const tail = raw.slice(before.length);
  const after = tail.endsWith(saved.after) ? saved.after : '';
  return { text: tail.slice(0, tail.length - after.length), before, after };
}

export function setCopy(project: Project, title: string, values: readonly string[]): Project {
  if (title === project.copy.title && same(sourceParts(project), values)) return project;
  const parts = orderedQuote(project);
  const quote = values.join('');
  const copy = { title, quote };
  const previous = authored(project);
  const base = authored({ ...project, copy });
  const previousQuote = previous.objects.find(quotePart);
  const nextQuote = base.objects.find(quotePart);
  const nextTitle = base.objects.find(titleBox);
  const index = sceneIndex(project.objects);
  const order = new Map(project.quoteOrder.map((id, i) => [id, i]));
  const quoteSeparators = { ...project.quoteSeparators };
  const objects = mapTree(project.objects, (object) => {
    if (quotePart(object) && nextQuote) {
      const id = object.binding.partId;
      const value = values[order.get(id)!];
      if (value === undefined) return object;
      const { text, before, after } = stripSavedSeparators(value, quoteSeparators[id]);
      if (before || after) quoteSeparators[id] = { before, after };
      else delete quoteSeparators[id];
      const overrides = project.textOverrides?.[object.id];
      const next = carryText(object, { ...nextQuote, text }, overrides);
      const replaceDefaultFrame = parts.length === 1 && previousQuote && !index.get(object.id)?.parent &&
        next.writingMode !== object.writingMode && same(geometry(object), geometry(previousQuote));
      return { ...next, ...geometry(replaceDefaultFrame ? nextQuote : object),
        ...(parts.length > 1 ? { vertical: object.vertical } : {}) };
    }
    if (titleBox(object) && nextTitle) return { ...carryText(object, nextTitle, project.textOverrides?.[object.id]), ...geometry(object) };
    return object;
  });
  const quoteOrder = project.quoteOrder.slice();
  if (!quoteOrder.length && nextQuote && values.length) { objects.push(nextQuote); quoteOrder.push(nextQuote.binding.partId); }
  if (nextTitle && title && !allObjects(objects).some(titleBox)) objects.push(nextTitle);
  return { ...project, copy, objects: systemOrder(objects), quoteOrder, quoteSeparators };
}

function syncCopy(project: Project): Project {
  const objects = allObjects(project.objects);
  const quoteIds = new Set(objects.filter(quotePart).map((object) => object.binding.partId));
  const quoteOrder = project.quoteOrder.filter((id) => quoteIds.has(id));
  const quoteSeparators = Object.fromEntries(Object.entries(project.quoteSeparators ?? {}).filter(([id]) => quoteIds.has(id)));
  const next = { ...project, quoteOrder, quoteSeparators };
  return { ...next, copy: { quote: sourceParts(next).join(''), title: objects.find(titleBox)?.text ?? '' } };
}

export function editText(project: Project, id: string, text: string): Project {
  const entry = sceneIndex(project.objects).get(id);
  const object = entry?.object;
  if (object?.kind !== 'text' || !permissions(object).edit || entry?.locked || text === object.text) return project;
  if (titleBox(object)) return setCopy(project, text, sourceParts(project));
  if (quotePart(object)) {
    const positions = sourceParts(project);
    const pair = project.quoteSeparators?.[object.binding.partId] ?? { before: '', after: '' };
    positions[project.quoteOrder.indexOf(object.binding.partId)] = pair.before + text + pair.after;
    return setCopy(project, project.copy.title, positions);
  }
  return updateObject(project, id, (item) => item.kind === 'text' ? {
    ...item, text, ...(item.dateBinding === true ? { dateBinding: false } : {}),
  } : item);
}

export function splitText(project: Project, id: string, parts: string[]): { project: Project; ids: string[] } {
  const entry = sceneIndex(project.objects).get(id);
  const object = entry?.object;
  if (object?.kind !== 'text' || !permissions(object).split || entry?.locked || parts.length < 2 ||
      parts.some((part) => !part.trim())) return { project, ids: [] };
  const rawText = parts.join('');
  const saved = quotePart(object) ? project.quoteSeparators?.[object.binding.partId] : undefined;
  const wrapsSource = rawText !== object.text;
  if (wrapsSource && (!saved || rawText !== saved.before + object.text + saved.after)) return { project, ids: [] };
  let position = 0;
  const boundaries = new Set(splitGraphemes(rawText).map((character) => position += character.length));
  position = 0;
  if (parts.some((part) => !boundaries.has(position += part.length))) return { project, ids: [] };
  const useReading = quotePart(object) && project.quoteOrder.length === 1 && !entry?.parent;
  const frame = useReading ? authored(project).reading : geometry(object);
  const texts = parts.map((part) => part.trim());
  const frames = readingFrames(texts, frame, object.writingMode);
  const carried = wrapsSource ? undefined : saved;
  const quoteSeparators = { ...project.quoteSeparators };
  if (quotePart(object)) delete quoteSeparators[object.binding.partId];
  const layers = parts.map((raw, index): TextObject => {
    const key = crypto.randomUUID();
    const text = texts[index];
    if (quotePart(object)) {
      const from = raw.indexOf(text);
      const before = (index === 0 ? carried?.before ?? '' : '') + raw.slice(0, from);
      const after = raw.slice(from + text.length) + (index === parts.length - 1 ? carried?.after ?? '' : '');
      if (before || after) quoteSeparators[key] = { before, after };
    }
    return { ...object, ...frames[index], id: key, name: quotePart(object) ? '正文分段' : object.name + ' · 分段', text,
      authored: undefined, dateBinding: undefined, vertical: 'middle',
      binding: quotePart(object) ? { kind: 'quote', partId: key } : undefined };
  });
  const ids = layers.map((item) => item.id);
  const textOverrides = { ...project.textOverrides };
  for (const key of ids) textOverrides[key] = [...new Set([...(textOverrides[object.id] ?? []), 'vertical', 'autoFit'])];
  delete textOverrides[object.id];
  const ratioEdits = Object.fromEntries(Object.entries(project.ratioEdits).map(([ratio, saved]) =>
    [ratio, Object.fromEntries(Object.entries(saved).filter(([key]) => key !== object.id))]));
  const withoutLink = mapTree(project.objects, (item) => {
    if (item.kind !== 'component') return item;
    return { ...item, colorGroups: item.colorGroups.map((group) => ({ ...group, members: group.members.flatMap((member) =>
      member.id === object.id ? ids.map((key) => ({ ...member, id: key })) : [member]) })) };
  });
  return { project: { ...project, ratioEdits, textOverrides, quoteSeparators,
    quoteOrder: quotePart(object) ? project.quoteOrder.flatMap((part) => part === object.binding.partId ? ids : [part]) : project.quoteOrder,
    objects: replaceLayer(withoutLink, object.id, layers),
  }, ids };
}

function remapFrame(frame: Geometry, old: Geometry, next: Geometry): Geometry {
  return { ...geometry(frame), x: next.x + (frame.x - old.x) / old.w * next.w, y: next.y + (frame.y - old.y) / old.h * next.h,
    w: Math.max(1, frame.w / old.w * next.w), h: Math.max(1, frame.h / old.h * next.h) };
}

function watermarkPlacement(project: Project, request: Geometry, minimum: Geometry): Geometry {
  const factor = clamp(request.w / minimum.w, 1, Math.min(project.width / minimum.w, project.height / minimum.h));
  const w = minimum.w * factor;
  const h = minimum.h * factor;
  return { w, h, x: clamp(request.x, 0, project.width - w), y: clamp(request.y, 0, project.height - h), rotation: 0 };
}

function transferWatermark(object: TextObject, old: Geometry, target: Geometry, from: Project, to: Project): Geometry {
  const enlargement = object.w / old.w;
  return watermarkPlacement(to, { ...geometry(target), w: target.w * enlargement,
    x: close(object.x, old.x) ? target.x : object.x / from.width * to.width,
    y: close(object.y, old.y) ? target.y : object.y / from.height * to.height }, target);
}

function proportional(object: Geometry, next: Geometry): Geometry {
  const scale = !close(object.w, next.w) ? next.w / object.w : next.h / object.h;
  return { ...geometry(next), w: Math.max(.01, object.w * scale), h: Math.max(.01, object.h * scale) };
}

function objectGeometry(project: Project, object: SceneObject, next: Geometry, minimum?: Geometry): SceneObject {
  if (object.protection === 'watermark' && minimum) return { ...object, ...watermarkPlacement(project, next, minimum) };
  if (object.kind === 'image' || object.kind === 'component') {
    const frame = proportional(object, next);
    const factor = frame.w / object.w;
    return object.kind === 'component' ? { ...object, ...frame, scale: object.scale * factor }
      : { ...object, ...frame, source: scaleImageSource(object, factor) };
  }
  if (object.kind === 'line') return updateGraduation(object, { ...object, ...geometry(next), h: object.h });
  if (object.kind === 'rect') return { ...object, ...geometry(next), radius: Math.min(object.radius, next.w / 2, next.h / 2) };
  return { ...object, ...geometry(next) };
}

export function withGeometry(project: Project, changes: Record<string, Geometry>): Project {
  const scene = sceneIndex(project.objects);
  const ids = new Set(normalizedIds(project.objects, Object.keys(changes)));
  const minimum = ids.has('watermark') ? authored(project).objects.find((object) => object.protection === 'watermark') : undefined;
  return { ...project, objects: mapTree(project.objects, (object) => {
    const entry = scene.get(object.id);
    if (!entry || !ids.has(object.id) || !permissions(object).move || entry.parent && entry.locked) return object;
    return objectGeometry(project, object, toLocal(changes[object.id], entry.transform), minimum);
  }) };
}

export function updateObject(project: Project, id: string, update: (object: SceneObject) => SceneObject): Project {
  const entry = sceneIndex(project.objects).get(id);
  if (!entry) return project;
  if (entry.ancestors.some((ancestor) => sceneIndex(project.objects).get(ancestor)?.object.locked)) return project;
  let textOverrides = project.textOverrides;
  const objects = mapTree(project.objects, (object) => {
    if (object.id !== id) return object;
    const allowed = permissions(object);
    let next = update(object);
    if (next.kind !== object.kind) return object;
    if (object.protection === 'background' && object.kind === 'rect' && next.kind === 'rect') return { ...object, fill: next.fill };
    if (object.protection === 'watermark' && object.kind === 'text' && next.kind === 'text') {
      const minimum = authored(project).objects.find((item) => item.protection === 'watermark') ?? object;
      return { ...object, ...watermarkPlacement(project, next, minimum),
        style: { ...object.style, font: next.style.font, color: next.style.color } };
    }
    if (!allowed.edit) return { ...object, locked: next.locked, visible: next.visible };
    const channel = colorChannel(object);
    if (channel && colorMembershipFor(project, id, channel)) next = withInk(next, channel, objectInk(object, channel)!);
    if (object.kind === 'text' && next.kind === 'text') {
      const text = next;
      const changed = [...styleKeys.filter((key) => !same(object.style[key], text.style[key])).map((key) => 'style.' + key),
        ...textKeys.filter((key) => object[key] !== text[key])];
      if (changed.length) textOverrides = { ...textOverrides, [id]: [...new Set([...(textOverrides?.[id] ?? []), ...changed])] };
    }
    if (object.kind === 'image' && next.kind === 'image' && next.source === object.source) {
      const frame = proportional(object, next);
      next = { ...next, ...frame, source: scaleImageSource(object, frame.w / object.w) };
    }
    if (object.kind === 'component' && next.kind === 'component') {
      const frame = proportional(object, next);
      next = { ...next, ...frame, scale: object.scale * frame.w / object.w, children: object.children, colorGroups: object.colorGroups };
    }
    if (next.kind === 'line' && object.kind === 'line') {
      next = updateGraduation(object, next.weight === object.weight ? next : { ...next, strokeWidth: undefined,
        h: Math.max(next.h, strokeFor({ ...next, strokeWidth: undefined }, project.width)) });
    }
    if (next.kind === 'rect') next = { ...next, radius: clamp(next.radius, 0, Math.min(next.w, next.h) / 2) };
    return { ...next, id: object.id, protection: object.protection };
  });
  return { ...project, objects, textOverrides };
}

function colorMembershipFor(project: Project, id: string, channel: ColorChannel) {
  return sceneColors(project.objects).get(id + '/' + channel);
}

function componentFrame(frames: Geometry[]): Geometry {
  const bounds = unionBounds(frames);
  return { x: bounds.left, y: bounds.top, w: Math.max(.01, bounds.right - bounds.left),
    h: Math.max(.01, bounds.bottom - bounds.top), rotation: 0 };
}

export function removeObjects(project: Project, requested: string[]): Project {
  const index = sceneIndex(project.objects);
  const ids = normalizedIds(project.objects, requested).filter((id) => {
    const entry = index.get(id)!;
    return !entry.locked && permissions(entry.object).delete;
  });
  if (!ids.length) return project;
  const objects = ids.reduce((items, id) => replaceLayer(items, id, []), project.objects);
  return syncCopy({ ...project, objects: removeInvalidColors(objects) });
}

export function insertObject(project: Project, layer: SceneObject, after?: string): Project {
  const parent = after ? sceneIndex(project.objects).get(after)?.parent?.id : undefined;
  const objects = updateSiblings(project.objects, parent, (siblings) => {
    const next = siblings.slice();
    const index = after ? next.findIndex((object) => object.id === after) + 1 : next.length;
    next.splice(index, 0, layer);
    return next;
  });
  return { ...project, objects: systemOrder(objects) };
}

export function reorderObject(project: Project, id: string, offset: number): Project {
  const entry = sceneIndex(project.objects).get(id);
  if (!entry || entry.locked || !permissions(entry.object).reorder) return project;
  const objects = updateSiblings(project.objects, entry.parent?.id, (siblings) => {
    const index = siblings.findIndex((object) => object.id === id);
    const target = clamp(index + offset, 0, siblings.length - 1);
    if (index === target || siblings[target].protection) return siblings.slice();
    const layers = siblings.slice();
    layers.splice(target, 0, layers.splice(index, 1)[0]);
    return layers;
  });
  return { ...project, objects: systemOrder(objects) };
}

export function groupableObjects(project: Project, ids: string[]) {
  const index = sceneIndex(project.objects);
  const entries = normalizedIds(project.objects, ids).map((id) => index.get(id)!);
  return entries.length > 1 && entries.every((entry) => !entry.locked && permissions(entry.object).group && entry.parent === entries[0].parent)
    ? entries : [];
}

export function groupObjects(project: Project, ids: string[]): { project: Project; ids: string[] } {
  const entries = groupableObjects(project, ids);
  if (!entries.length) return { project, ids: [] };
  const groupId = crypto.randomUUID();
  const chosen = new Set(entries.map((entry) => entry.object.id));
  const frame = componentFrame(entries.map((entry) => entry.object));
  const objects = updateSiblings(project.objects, entries[0].parent?.id, (siblings) => {
    const last = siblings.reduce((index, object, current) => chosen.has(object.id) ? current : index, -1);
    const children = siblings.filter((object) => chosen.has(object.id)).map((object) => ({ ...object, ...localGeometry(object, frame) }));
    const component: ComponentObject = { ...defaults, ...frame, id: groupId, name: '组合', kind: 'component', scale: 1, children, colorGroups: [] };
    return siblings.flatMap((object, i) => i === last ? [component] : chosen.has(object.id) ? [] : [object]);
  });
  const ratioEdits = { ...project.ratioEdits };
  for (const ratio of ratios) {
    const prior = ratioEdits[ratio];
    if (!prior) continue;
    const next = { ...prior };
    const frames = [...chosen].map((id) => prior[id]);
    if (frames.every(Boolean)) {
      const historical = componentFrame(frames);
      next[groupId] = { ...historical, scale: 1 };
      [...chosen].forEach((id, index) => { next[id] = { ...frames[index], ...localGeometry(frames[index], historical) }; });
    } else {
      for (const id of chosen) delete next[id];
    }
    ratioEdits[ratio] = next;
  }
  return { project: { ...project, objects, ratioEdits }, ids: [groupId] };
}

function bakeScale(object: SceneObject, frame: Geometry, factor: number, boardWidth: number): SceneObject {
  const base = geometry(frame);
  if (object.kind === 'component') return { ...object, ...base, scale: object.scale * factor };
  if (object.kind === 'image') return { ...object, ...base, source: scaleImageSource(object, factor) };
  if (object.kind === 'rect') return { ...object, ...base, radius: object.radius * factor };
  if (object.kind === 'text') return { ...object, ...base, minSize: object.minSize * factor,
    style: { ...object.style, size: object.style.size * factor, tracking: object.style.tracking * factor } };
  const dash = object.variant === 'dashed' ? dashFor(object, boardWidth) : undefined;
  return { ...object, ...base, strokeWidth: strokeFor(object, boardWidth) * factor,
    intervalLength: object.intervalLength === undefined ? undefined : object.intervalLength * factor,
    dash: dash ? [dash[0] * factor, dash[1] * factor] : undefined };
}

function ungroup(project: Project, requested: string[], internal = false): { project: Project; ids: string[] } {
  const ids = normalizedIds(project.objects, requested);
  const picked: string[] = [];
  let objects = project.objects;
  const ratioEdits = { ...project.ratioEdits };
  const textOverrides = { ...project.textOverrides };
  for (const id of ids) {
    const index = sceneIndex(objects);
    const entry = index.get(id);
    if (!entry || entry.locked && !internal || entry.object.kind !== 'component') continue;
    const component = entry.object;
    const baked = component.children.map((child) => {
      const world = index.get(child.id)!.world;
      const object = bakeScale(child, toLocal(world, entry.transform), component.scale, project.width);
      if (object.kind === 'text' && component.scale !== 1) textOverrides[object.id] = [
        ...new Set([...(textOverrides[object.id] ?? []), 'style.size', 'style.tracking', 'minSize']),
      ];
      return { ...object, visible: component.visible && child.visible, opacity: child.opacity * component.opacity };
    });
    picked.push(...baked.map((item) => item.id));
    objects = replaceLayer(objects, id, baked);
    for (const ratio of ratios) {
      const prior = ratioEdits[ratio];
      if (!prior) continue;
      const next = { ...prior };
      const frame = prior[id];
      if (frame) {
        const scale = frame.scale ?? component.scale;
        const staged = component.children.map((child) => {
          const previous = prior[child.id];
          if (!previous) return child;
          const restored = { ...child, ...geometry(previous) };
          if (restored.kind === 'component' && previous.scale) return { ...restored, scale: previous.scale };
          if (restored.kind === 'image' && previous.source) return { ...restored, source: previous.source };
          return restored;
        });
        const previousIndex = sceneIndex([{ ...component, ...geometry(frame), children: staged, scale }]);
        for (const child of staged) {
          const world = previousIndex.get(child.id)!.world;
          next[child.id] = { ...world, ...(child.kind === 'component' ? { scale: child.scale * scale } : {}),
            ...(child.kind === 'image' ? { source: scaleImageSource(child, scale) } : {}) };
        }
      } else {
        for (const child of component.children) delete next[child.id];
      }
      delete next[id];
      ratioEdits[ratio] = next;
    }
    if (entry.parent) {
      objects = mapTree(objects, (item) => {
        if (item.kind !== 'component' || item.id !== entry.parent?.id) return item;
        const existing = new Set(item.colorGroups.map((group) => group.id));
        const lifted = component.colorGroups.map((group) => existing.has(group.id) ? { ...group, id: crypto.randomUUID() } : group);
        return { ...item, colorGroups: [...item.colorGroups, ...lifted] };
      });
    } else {
      const linked = new Map(component.colorGroups.flatMap((group) => group.members.map((member) =>
        [member.id + '/' + member.channel, group.ink] as const)));
      objects = mapTree(objects, (item) => {
        const channel = colorChannel(item);
        const ink = channel && linked.get(item.id + '/' + channel);
        return ink && channel ? withInk(item, channel, ink) : item;
      });
    }
  }
  return { project: picked.length ? { ...project, objects: removeInvalidColors(objects), ratioEdits, textOverrides } : project, ids: picked };
}

export function ungroupObjects(project: Project, requested: string[]) {
  return ungroup(project, requested);
}

export function duplicateObject(project: Project, id: string): { project: Project; id?: string } {
  const entry = sceneIndex(project.objects).get(id);
  if (!entry || entry.locked || !permissions(entry.object).duplicate) return { project };
  const keys = new Map(allObjects([entry.object]).map((object) => [object.id, crypto.randomUUID()]));
  const [copy] = mapTree([entry.object], (object) => {
    const next = { ...object, id: keys.get(object.id)!, authored: undefined,
      contrastWith: object.contrastWith ? keys.get(object.contrastWith) : undefined };
    if (next.kind === 'text') {
      delete next.binding;
      delete next.dateBinding;
    }
    if (next.kind === 'component') next.colorGroups = next.colorGroups.map((group) => ({
      ...group, id: crypto.randomUUID(), members: group.members.map((member) => ({ ...member, id: keys.get(member.id)! })),
    }));
    const channel = colorChannel(object);
    const ink = channel ? effectiveInk(project.objects, object.id, channel) : undefined;
    return channel && ink ? withInk(next, channel, ink) : next;
  });
  const placed = { ...copy, x: copy.x + 24, y: copy.y + 24, name: entry.object.name + ' 副本' };
  return { project: insertObject(project, placed, id), id: placed.id };
}

export function selectionColorOwner(project: Project, selection: string[]): ComponentObject | undefined {
  const index = sceneIndex(project.objects);
  const entries = normalizedIds(project.objects, selection).map((id) => index.get(id)!);
  if (entries.length === 1 && entries[0].object.kind === 'component' && !entries[0].locked) return entries[0].object;
  if (entries.length < 2) return;
  const ownerId = entries[0].ancestors.filter((id) => entries.every((entry) => entry.ancestors.includes(id))).at(-1);
  const owner = ownerId ? index.get(ownerId) : undefined;
  if (owner?.object.kind === 'component' && !owner.locked) return owner.object;
}

export function createColorGroup(project: Project, selection: string[], name: string, channel?: ColorChannel, initialInk?: Ink): Project {
  const owner = selectionColorOwner(project, selection);
  if (!owner || !name.trim()) return project;
  const index = sceneIndex(project.objects);
  const members = Array.from(index.values()).flatMap((entry) => {
    const own = colorChannel(entry.object);
    const selected = selection.includes(entry.object.id) || entry.ancestors.some((id) => selection.includes(id));
    return own && selected && !entry.locked && (!channel || channel === own) && entry.ancestors.includes(owner.id)
      ? [{ id: entry.object.id, channel: own }] : [];
  });
  if (!members.length) return project;
  const group: ColorGroup = { id: crypto.randomUUID(), name: name.trim(), members,
    ink: initialInk ?? effectiveInk(project.objects, members[0].id, members[0].channel) ?? { role: 'text' } };
  const ids = new Set(members.map((member) => member.id));
  const objects = mapTree(project.objects, (object) => {
    if (object.kind !== 'component') return object;
    const colorGroups = object.colorGroups.map((previous) => ({ ...previous, members: previous.members.filter((member) => !ids.has(member.id)) }))
      .filter((previous) => previous.members.length);
    return { ...object, colorGroups: object.id === owner.id ? [...colorGroups, group] : colorGroups };
  });
  return { ...project, objects };
}

export function setGroupInk(project: Project, owner: string, group: string, ink: Ink): Project {
  const entry = sceneIndex(project.objects).get(owner);
  if (!entry || entry.locked || entry.object.kind !== 'component') return project;
  return { ...project, objects: mapTree(project.objects, (object) => object.kind === 'component' && object.id === owner ? {
    ...object, colorGroups: object.colorGroups.map((item) => item.id === group ? { ...item, ink } : item),
  } : object) };
}

export function detachColor(project: Project, id: string, channel: ColorChannel): Project {
  const membership = colorMembershipFor(project, id, channel);
  if (!membership || sceneIndex(project.objects).get(id)?.locked) return project;
  return { ...project, objects: mapTree(project.objects, (object) => {
    if (object.id === id) return withInk(object, channel, membership.group.ink);
    if (object.id !== membership.owner.id || object.kind !== 'component') return object;
    return { ...object, colorGroups: object.colorGroups.map((group) => group.id === membership.group.id ? {
      ...group, members: group.members.filter((member) => member.id !== id || member.channel !== channel),
    } : group).filter((group) => group.members.length) };
  }) };
}

function insertionFrame(project: Project, width: number, height: number): Geometry {
  const reading = authored(project).reading;
  const w = reading.w * width;
  const h = reading.h * height;
  return { x: reading.x + (reading.w - w) / 2, y: reading.y + (reading.h - h) / 2, w, h, rotation: 0 };
}

export function textLayer(project: Project): TextObject {
  const text = '在此输入文字';
  return { ...defaults, ...insertionFrame(project, .56, .24), id: crypto.randomUUID(), name: '文本框', kind: 'text', text,
    style: { font: defaultArtworkFont(text).id, size: 54, tracking: 0, color: { role: 'text' } },
    minSize: 24, lineHeight: 1.25, align: 'left', vertical: 'middle', autoFit: false, writingMode: 'horizontal' };
}

export function lineLayer(project: Project, variant: LineVariant): LineObject {
  const height = lineHeight(variant, project.width);
  const frame = insertionFrame(project, .36, 0);
  return { ...defaults, ...frame, y: frame.y - height / 2, h: height, id: crypto.randomUUID(), name: lineNames[variant], kind: 'line',
    variant, weight: 'regular', color: { role: 'text' },
    ...(variant === 'graduated' ? { fixedCount: true, intervals: 4, intervalLength: frame.w / 4 } : {}) };
}

export function rectLayer(project: Project): RectObject {
  const reading = authored(project).reading;
  const size = Math.min(reading.w, reading.h) * .22;
  return { ...defaults, ...insertionFrame(project, size / reading.w, size / reading.h),
    id: crypto.randomUUID(), name: '矩形', kind: 'rect', fill: { role: 'text' }, radius: 0 };
}

export function assetLayer(asset: ImageAsset, project: Project): AssetObject {
  const { reading } = authored(project);
  const height = Math.min(reading.h * .66, reading.w * .55 * asset.height / asset.width);
  const frame = insertionFrame(project, height * asset.width / asset.height / reading.w, height / reading.h);
  return { ...defaults, ...frame, id: crypto.randomUUID(), name: asset.name, kind: 'image', assetId: asset.id,
    source: fitImageSource(frame, asset, asset.category === 'transparent' ? 'contain' : 'cover'), treatment: { mode: 'none' } };
}

export function replaceImage(project: Project, id: string, asset: ImageAsset): Project {
  return updateObject(project, id, (item) => item.kind === 'image' ? { ...item, assetId: asset.id, name: asset.name,
    source: fitImageSource(item, asset, asset.category === 'transparent' ? 'contain' : 'cover') } : item);
}


function geometryChanges(object: SceneObject, before: SceneObject, after: SceneObject) {
  const next = geometry(object);
  for (const key of frameKeys) {
    if (close(object[key], before[key])) next[key] = after[key];
  }
  if (object.kind === 'component' && before.kind === 'component' && after.kind === 'component') {
    if (close(object.w, before.w * object.scale)) next.w = after.w * object.scale;
    if (close(object.h, before.h * object.scale)) next.h = after.h * object.scale;
  }
  return next;
}

function mergeAuthored(object: SceneObject, before: SceneObject, after: SceneObject, next: Geometry): SceneObject {
  const visible = object.visible === before.visible ? after.visible : object.visible;
  if (object.kind === 'text' && before.kind === 'text' && after.kind === 'text') {
    const style = { ...object.style };
    for (const key of ['size', 'tracking'] as const) if (object.style[key] === before.style[key]) style[key] = after.style[key];
    if (same(object.style.color, before.style.color)) style.color = after.style.color;
    return { ...object, ...next, visible, style, text: object.dateBinding === true ? after.text : object.text,
      baselineAnchor: object.baselineAnchor === before.baselineAnchor ? after.baselineAnchor : object.baselineAnchor,
      contrastWith: object.contrastWith === before.contrastWith ? after.contrastWith : object.contrastWith,
      align: object.align === before.align ? after.align : object.align };
  }
  if (object.kind === 'line' && before.kind === 'line' && after.kind === 'line') return { ...object, ...next, visible,
    color: same(object.color, before.color) ? after.color : object.color,
    strokeWidth: object.strokeWidth === before.strokeWidth ? after.strokeWidth : object.strokeWidth,
    dash: same(object.dash, before.dash) ? after.dash : object.dash };
  if (object.kind === 'rect' && before.kind === 'rect' && after.kind === 'rect') return { ...object, ...next, visible,
    radius: object.radius === before.radius ? after.radius : Math.min(object.radius, next.w / 2, next.h / 2) };
  return { ...object, ...next, visible };
}

function evolveTemplate(project: Project, destination: Project) {
  const oldAuthor = authored(project);
  const newAuthor = authored(destination);
  const before = sceneIndex(oldAuthor.objects);
  const after = sceneIndex(newAuthor.objects);
  const active = sceneIndex(project.objects);
  const saved = project.ratio === destination.ratio ? {} : destination.ratioEdits[destination.ratio] ?? {};
  const parts = orderedQuote(project);
  const oldQuote = oldAuthor.objects.find(quotePart);
  const nextQuote = newAuthor.objects.find(quotePart);
  const oldTitle = oldAuthor.objects.find(titleBox);
  const nextTitle = newAuthor.objects.find(titleBox);
  const oldFrames = readingFrames(parts.map((item) => item.text), oldAuthor.reading, oldAuthor.writingMode);
  const nextFrames = readingFrames(parts.map((item) => item.text), newAuthor.reading, newAuthor.writingMode);
  const partIndex = new Map(parts.map((part, i) => [part.id, i]));
  const ratioChanged = project.ratio !== destination.ratio;
  const sidebarMoved = project.calendar?.edge !== destination.calendar?.edge && destination.templateId === 'book-page-sidebar';
  const xScale = destination.width / project.width;
  const yScale = destination.height / project.height;

  return mapTree(project.objects, (object) => {
    const last = before.get(object.id);
    const fresh = after.get(object.id);
    const current = active.get(object.id)!;
    const recalled = saved[object.id];
    if (object.protection === 'background' && object.kind === 'rect') return { ...bottomLayer(destination.width, destination.height), fill: object.fill };
    if (object.protection === 'watermark' && object.kind === 'text' && last && fresh && fresh.object.kind === 'text') {
      const next = recalled ? watermarkPlacement(destination, recalled, fresh.object) :
        transferWatermark(object, last.object, fresh.object, project, destination);
      return { ...fresh.object, ...next, style: { ...fresh.object.style, font: object.style.font, color: object.style.color } };
    }
    if (object.authored === project.templateId && last && fresh && last.object.kind === object.kind && fresh.object.kind === object.kind) {
      let frame = recalled ?? geometryChanges(object, last.object, fresh.object);
      if (!recalled && current.parent?.id !== last.parent?.id) {
        const oldCenter = { x: last.world.x + last.world.w / 2, y: last.world.y + last.world.h / 2 };
        const newCenter = { x: fresh.world.x + fresh.world.w / 2, y: fresh.world.y + fresh.world.h / 2 };
        const offset = rotatePoint({ x: newCenter.x - oldCenter.x, y: newCenter.y - oldCenter.y }, current.world.rotation - last.world.rotation);
        const moved = { ...current.world, x: current.world.x + offset.x, y: current.world.y + offset.y };
        frame = toLocal(moved, current.transform);
      }
      const next = mergeAuthored(object, last.object, fresh.object, frame);
      return next.kind === 'component' && recalled?.scale ? { ...next, scale: recalled.scale } : next;
    }
    if (quotePart(object) && oldQuote && nextQuote && !current.parent && (ratioChanged || sidebarMoved)) {
      const i = partIndex.get(object.id)!;
      const next = carryText(object, { ...nextQuote, text: object.text }, project.textOverrides?.[object.id]);
      const frame = recalled ?? (same(geometry(object), oldFrames[i]) ? nextFrames[i] : remapFrame(object, oldAuthor.reading, newAuthor.reading));
      return { ...next, ...geometry(frame) };
    }
    if (titleBox(object) && oldTitle && nextTitle && !current.parent && (ratioChanged || sidebarMoved)) {
      return { ...carryText(object, nextTitle, project.textOverrides?.[object.id]),
        ...geometry(recalled ?? remapFrame(object, oldTitle, nextTitle)) };
    }
    if (!ratioChanged) return object;
    if (current.parent && !recalled) return object;
    const lengthScale = Math.min(xScale, yScale);
    const frame = recalled ?? { ...geometry(object), x: object.x * xScale, y: object.y * yScale,
      w: object.w * lengthScale, h: object.h * lengthScale };
    const next = objectGeometry(destination, object, frame);
    if (recalled && next.kind === 'image' && object.kind === 'image') {
      return { ...next, ...geometry(recalled), source: recalled.source ?? scaleImageSource(object, recalled.w / object.w) };
    }
    if (recalled && next.kind === 'component' && recalled.scale) return { ...next, ...geometry(recalled), scale: recalled.scale };
    return next;
  });
}

export function setCalendar(project: Project, calendar: CalendarState): Project {
  if (!isCivilDate(calendar.date) || same(project.calendar, calendar)) return project;
  const destination = { ...project, calendar };
  const ratioEdits = { ...project.ratioEdits };
  const current = sceneIndex(project.objects);
  for (const ratio of ratios) {
    const saved = ratioEdits[ratio];
    if (!saved || ratio === project.ratio) continue;
    const oldLayout = authored({ ...project, ratio });
    const newLayout = authored({ ...destination, ratio });
    const before = sceneIndex(oldLayout.objects);
    const after = sceneIndex(newLayout.objects);
    ratioEdits[ratio] = Object.fromEntries(Object.entries(saved).map(([id, frame]) => {
      const entry = current.get(id);
      const oldNode = before.get(id);
      const newNode = after.get(id);
      if (!entry || !oldNode || !newNode || entry.parent?.id !== oldNode.parent?.id) return [id, frame];
      const object = entry.object;
      if (object.authored === project.templateId) {
        const previous = { ...object, ...geometry(frame), ...(object.kind === 'component' && frame.scale ? { scale: frame.scale } : {}) };
        return [id, { ...frame, ...geometryChanges(previous, oldNode.object, newNode.object) }];
      }
      if (project.templateId === 'book-page-sidebar' && project.calendar?.edge !== calendar.edge && !entry.parent &&
          (quotePart(object) || titleBox(object))) {
        return [id, { ...frame, ...remapFrame(frame, oldNode.object, newNode.object) }];
      }
      return [id, frame];
    }));
  }
  return { ...destination, ratioEdits, objects: evolveTemplate(project, destination) };
}

export function resetDateBinding(project: Project, id: string): Project {
  const target = sceneIndex(authored(project).objects).get(id)?.object;
  if (target?.kind !== 'text' || target.dateBinding !== true) return project;
  return updateObject(project, id, (object) => object.kind === 'text' ? { ...object, dateBinding: true, text: target.text } : object);
}

function removeTemplateFurniture(project: Project): Project {
  const authoredIds = allObjects(project.objects).filter((object) => object.authored === project.templateId);
  let next = project;
  // Ungroup authored components before removal so user elements placed inside them survive.
  for (const object of authoredIds.filter((item) => item.kind === 'component')) {
    const entry = sceneIndex(next.objects).get(object.id);
    if (entry?.object.kind !== 'component') continue;
    next = ungroup(next, [object.id], true).project;
  }
  const objects = authoredIds.reduce((items, object) => replaceLayer(items, object.id, []), next.objects);
  return { ...next, objects: removeInvalidColors(objects) };
}

export function changeTemplate(project: Project, templateId: TemplateId, calendar?: CalendarState): Project {
  const date = calendar ?? project.calendar;
  if (templateId === project.templateId) return date ? setCalendar(project, date) : project;
  if (byTemplate.get(templateId)?.isCalendar && !date) return project;
  const destination = instantiate(templateId, project.ratio, project.copy, project.palette, date);
  const parsed = authored(destination);
  const original = removeTemplateFurniture(project);
  const index = sceneIndex(original.objects);
  const parts = orderedQuote(original);
  const position = new Map(parts.map((part, i) => [part.id, i]));
  const nextFrames = readingFrames(parts.map((part) => part.text), parsed.reading, parsed.writingMode);
  const nextQuote = parsed.objects.find(quotePart);
  const nextTitle = parsed.objects.find(titleBox);
  const oldMark = authored(project).objects.find((object) => object.protection === 'watermark');
  const mark = parsed.objects.find((object) => object.protection === 'watermark');
  const furniture = parsed.objects.filter((object) => object.authored === templateId);
  const remapped = mapTree(original.objects, (object) => {
    if (object.protection === 'watermark' && object.kind === 'text' && oldMark && mark?.kind === 'text') {
      return { ...mark, ...transferWatermark(object, oldMark, mark, project, destination),
        style: { ...mark.style, font: object.style.font, color: object.style.color } };
    }
    if (index.get(object.id)?.parent) return object;
    if (quotePart(object) && nextQuote) return {
      ...carryText(object, { ...nextQuote, text: object.text }, project.textOverrides?.[object.id]),
      ...geometry(nextFrames[position.get(object.id)!]),
    };
    if (titleBox(object) && nextTitle) return carryText(object, nextTitle, project.textOverrides?.[object.id]);
    return object;
  });
  return { ...destination, quoteOrder: project.quoteOrder, quoteSeparators: project.quoteSeparators, textOverrides: project.textOverrides,
    objects: systemOrder([...furniture, ...remapped]) };
}

export function previewTemplate(project: Project, templateId: TemplateId): Project {
  return changeTemplate(project, templateId, byTemplate.get(templateId)?.isCalendar ? project.calendar ?? demoCalendar : undefined);
}

export function changeRatio(project: Project, ratio: Ratio): Project {
  if (ratio === project.ratio) return project;
  const [width, height] = dimensions[ratio];
  const ratioEdits = { ...project.ratioEdits, [project.ratio]: Object.fromEntries(allObjects(project.objects)
    .filter((object) => object.protection !== 'background').map((object) => [object.id,
      { ...geometry(object), ...(object.kind === 'component' ? { scale: object.scale } : {}),
        ...(object.kind === 'image' ? { source: object.source } : {}) }])) };
  const destination = { ...project, ratio, width, height, ratioEdits };
  return { ...destination, objects: evolveTemplate(project, destination) };
}

const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const finite = (value: unknown, min = -1e7, max = 1e7): value is number => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
const oneOf = (value: unknown, values: readonly unknown[]) => values.includes(value);
const string = (value: unknown): value is string => typeof value === 'string';
const safeId = (value: unknown): value is string => string(value) && /^[a-z0-9][a-z0-9._-]{0,127}$/i.test(value) && !Object.hasOwn(Object.prototype, value);
const hex = (value: unknown): value is string => string(value) && /^#[a-f0-9]{6}$/i.test(value);
const isGeometry = (value: unknown): value is Geometry => record(value) && finite(value.x) && finite(value.y) &&
  finite(value.w, .001) && finite(value.h, .001) && finite(value.rotation);
const validInk = (value: unknown): value is Ink => record(value) && Object.keys(value).length === 1 && (hex(value.hex) || oneOf(value.role, colorRoles));
const validCalendar = (value: unknown): value is CalendarState => record(value) && string(value.date) && isCivilDate(value.date) && oneOf(value.edge, ['left', 'right']);

function commonObject(value: unknown): value is Record<string, unknown> & Geometry & { id: string; name: string } {
  return record(value) && isGeometry(value) && safeId(value.id) && string(value.name) && finite(value.opacity, 0, 1)
    && typeof value.visible === 'boolean' && typeof value.locked === 'boolean';
}

function validText(object: Record<string, unknown>) {
  return string(object.text) && record(object.style) && string(object.style.font) && fontById.has(object.style.font) &&
    validInk(object.style.color) && finite(object.style.size, .001) && finite(object.style.tracking) && finite(object.minSize, .001) &&
    finite(object.lineHeight, .3, 10) && oneOf(object.align, ['left', 'center', 'right']) && oneOf(object.vertical, ['top', 'middle', 'bottom']) &&
    oneOf(object.writingMode, ['horizontal', 'vertical']) && typeof object.autoFit === 'boolean' &&
    (object.baselineAnchor === undefined || finite(object.baselineAnchor, 0, 1)) &&
    (object.binding === undefined || !object.protection && record(object.binding) &&
      (object.binding.kind === 'title' || object.binding.kind === 'quote' && safeId(object.binding.partId)));
}

function validateObject(object: unknown, depth = 0): object is SceneObject {
  if (depth > 64 || !commonObject(object) || !oneOf(object.protection, [undefined, 'background', 'watermark']) ||
      depth > 0 && object.protection !== undefined || object.authored !== undefined && !byTemplate.has(object.authored as TemplateId) ||
      object.contrastWith !== undefined && !safeId(object.contrastWith)) return false;
  if (object.kind === 'component') return !object.protection && finite(object.scale, .00001, 100000) &&
    Array.isArray(object.children) && object.children.every((child) => validateObject(child, depth + 1)) &&
    Array.isArray(object.colorGroups) && object.colorGroups.every((group) => record(group) && safeId(group.id) && string(group.name) &&
      validInk(group.ink) && Array.isArray(group.members) && group.members.length > 0 && group.members.every((member) =>
        record(member) && safeId(member.id) && oneOf(member.channel, ['ink', 'fill'])));
  if (object.kind === 'rect') return object.protection !== 'watermark' && validInk(object.fill) && finite(object.radius, 0, Math.min(object.w, object.h) / 2 + 1e-6);
  if (object.kind === 'line') return !object.protection && oneOf(object.variant, Object.keys(lineNames)) &&
    oneOf(object.weight, Object.keys(lineWeightNames)) && validInk(object.color) &&
    (object.intervalLength === undefined || finite(object.intervalLength, .001)) &&
    (object.intervals === undefined || finite(object.intervals, 1, 1000) && Number.isInteger(object.intervals)) &&
    (object.fixedCount === undefined || typeof object.fixedCount === 'boolean') &&
    (object.strokeWidth === undefined || finite(object.strokeWidth, .001)) &&
    (object.dash === undefined || Array.isArray(object.dash) && object.dash.length === 2 && object.dash.every((value) => finite(value, .001)));
  if (object.kind === 'image') return !object.protection && string(object.assetId) && isImageSource(object.source) && isImageTreatment(object.treatment);
  return object.kind === 'text' && object.protection !== 'background' && validText(object) &&
    (object.dateBinding === undefined || typeof object.dateBinding === 'boolean');
}

const legacyFonts: Record<string, string> = {
  'serif-zh': 'source-han-serif-sc-light', 'sans-zh': 'source-han-serif-sc-heavy', 'serif-ja': 'noto-serif-jp-regular',
  'sans-ja': 'rocknroll-one-regular', 'serif-en': 'eb-garamond-regular', 'sans-en': 'barlow-condensed-black', 'mono-en': 'oswald-bold',
};

function migrateLegacy(value: Record<string, unknown>): Project {
  if (!string(value.templateId) || !string(value.ratio) || !ratios.includes(value.ratio as Ratio) || !Array.isArray(value.objects) ||
      !record(value.copy) || !string(value.copy.quote)) throw new Error('旧版项目缺少可迁移的正文、比例或图层。');
  const ratio = value.ratio as Ratio;
  const entries = value.objects.filter(record);
  if (entries.length !== value.objects.length) throw new Error('旧版项目包含无效图层。');
  const retired = entries.find((object) => string(object.assetId));
  if (retired) throw new Error('此旧版项目使用了已退役的素材「' + retired.assetId + '」。请在原版本中打开。');
  const catalog = legacyFurniture as Record<string, Record<string, Record<string, string | null>>>;
  if (!Object.hasOwn(catalog, value.templateId)) throw new Error('无法识别旧版模板「' + value.templateId + '」。');
  const prior = catalog[value.templateId][ratio];
  const copy = { quote: value.copy.quote, title: string(value.copy.source) ? value.copy.source : '' };
  const project = instantiate('typographic-poster', ratio, copy);
  const ids = new Map<string, string>();
  for (const entry of entries) {
    if (!safeId(entry.id) || !isGeometry(entry)) throw new Error('旧版项目的图层几何无效。');
    const binding = entry.binding;
    const fromTemplate = Object.hasOwn(prior, entry.id);
    const line = entry.kind === 'shape' && entry.shape === 'line';
    if (oneOf(binding, ['author', 'page', 'date'])) continue;
    if (fromTemplate && binding === undefined && (!string(entry.text) || entry.text === prior[entry.id])) continue;
    if (entry.kind !== 'text' && !line) throw new Error('旧版图层「' + (entry.name || entry.id) + '」无法转换为 v4 文本框或线条。');
    if (line) {
      const layer = lineLayer(project, 'straight');
      const converted: LineObject = { ...layer, ...geometry(entry), h: layer.h, id: entry.id, name: string(entry.name) ? entry.name : layer.name,
        color: hex(entry.stroke) ? { hex: entry.stroke } : hex(entry.fill) ? { hex: entry.fill } : layer.color,
        weight: Number(entry.strokeWidth) >= 3 ? 'heavy' : Number(entry.strokeWidth) >= 1.5 ? 'regular' : 'fine',
        visible: entry.visible !== false, locked: entry.locked === true, opacity: finite(entry.opacity, 0, 1) ? entry.opacity : 1 };
      project.objects = insertObject(project, converted).objects;
      ids.set(entry.id, converted.id);
      continue;
    }
    if (!record(entry.style) || !string(entry.text) || !finite(entry.style.size, 1, 10000)) throw new Error('旧版文本框的文字或字体数据无效。');
    if (Array.isArray(entry.ranges) && entry.ranges.some((range) => !record(range) || range.focal !== true || !entry.focalRule)) {
      throw new Error('旧版文本框「' + (entry.name || entry.id) + '」含有无法可靠转换的局部排版。');
    }
    const base = binding === 'quote' ? project.objects.find(quotePart) : binding === 'source' ? project.objects.find(titleBox) : undefined;
    const start = base ?? textLayer(project);
    const text = binding === 'quote' ? copy.quote : binding === 'source' ? copy.title : entry.text;
    const isBound = binding === 'quote' || binding === 'source';
    const layer: TextObject = { ...start, ...geometry(entry), id: entry.id, text, binding: start.binding,
      name: string(entry.name) ? entry.name : start.name, visible: entry.visible !== false, locked: entry.locked === true,
      opacity: finite(entry.opacity, 0, 1) ? entry.opacity : 1,
      lineHeight: finite(entry.lineHeight, .3, 10) ? entry.lineHeight : start.lineHeight,
      align: oneOf(entry.align, ['left', 'center', 'right']) ? entry.align as TextObject['align'] : start.align,
      vertical: oneOf(entry.vertical, ['top', 'middle', 'bottom']) ? entry.vertical as TextObject['vertical'] : start.vertical,
      minSize: finite(entry.minSize, 1, 10000) ? entry.minSize : start.minSize, autoFit: entry.autoFit !== false,
      style: { font: (string(entry.style.font) && Object.hasOwn(legacyFonts, entry.style.font) ? legacyFonts[entry.style.font] : undefined) ?? defaultArtworkFont(text).id,
        size: entry.style.size, tracking: finite(entry.style.tracking, -1000, 1000) ? entry.style.tracking : 0,
        color: hex(entry.style.color) ? { hex: entry.style.color } : start.style.color } };
    if (isBound && !base) throw new Error('旧版项目包含重复或未知的来源绑定。');
    project.objects = base ? project.objects.map((item) => item === base ? layer : item) : insertObject(project, layer).objects;
    ids.set(entry.id, layer.id);
    project.textOverrides = { ...project.textOverrides, [layer.id]: [...overrideKeys] };
  }
  if (record(value.ratioEdits)) for (const ratio of ratios) {
    const frames = value.ratioEdits[ratio];
    if (record(frames)) project.ratioEdits[ratio] = Object.fromEntries(Object.entries(frames)
      .flatMap(([id, frame]) => ids.has(id) && isGeometry(frame) ? [[ids.get(id)!, geometry(frame)]] : []));
  }
  return project;
}


function validateFlatV3(object: unknown) {
  if (!commonObject(object)) return false;
  if (object.kind === 'calendar') return object.protection === 'calendar' && record(object.inks) &&
    validInk(object.inks.foreground) && validInk(object.inks.accent) && validInk(object.inks.ground);
  if (object.kind === 'rule') return object.protection === 'furniture' && validInk(object.color) && finite(object.strokeWidth, .001);
  if (object.kind === 'line') return !object.protection && oneOf(object.variant, ['straight', 'graduated', 'end-bar']) &&
    oneOf(object.weight, Object.keys(lineWeightNames)) && validInk(object.color);
  if (object.kind === 'image') return !object.protection && string(object.assetId) && oneOf(object.fit, ['cover', 'contain']) &&
    finite(object.cropX, 0, 1) && finite(object.cropY, 0, 1) && finite(object.cropZoom, 1, 10) && isImageTreatment(object.treatment);
  return object.kind === 'text' && oneOf(object.protection, [undefined, 'furniture', 'watermark']) && validText(object);
}

async function migrateV3(value: Record<string, unknown>, base: Project): Promise<SceneObject[]> {
  if (!Array.isArray(value.objects) || !value.objects.every(validateFlatV3) ||
      new Set(value.objects.map((object) => object.id)).size !== value.objects.length) throw new Error('v3 项目含有无效图层。');
  const objects = value.objects;
  const oldDate = objects.find((object) => object.kind === 'calendar');
  if (oldDate && (!base.calendar || base.templateId === 'typographic-poster')) throw new Error('v3 日历缺少有效日期或模板。');
  await restoreImages(value.embeddedImages, objects.filter((object) => object.kind === 'image').map((object) => object.assetId));
  const generated = new Map(base.objects.map((object) => [object.id, object]));
  const migrated: SceneObject[] = [];
  for (const object of objects) {
    const expected = generated.get(object.id);
    if (object.kind === 'calendar' && base.calendar && base.templateId !== 'typographic-poster') {
      const component = calendarComponent(base.templateId, base.ratio, base.calendar, object.inks as CalendarInks);
      if (component) {
        // Map the old group ID as well, so v3 ratio geometry can identify the new date component.
        migrated.push(component);
        generated.delete(component.id);
      }
    } else if (object.kind === 'image') {
      const asset = getImageAsset(object.assetId);
      if (!asset) throw new Error('找不到 v3 图像 ' + object.assetId);
      const { fit, cropX, cropY, cropZoom, ...untouched } = object;
      migrated.push({ ...untouched, source: migrateImageSource(object, asset, { fit, cropX, cropY, cropZoom }) });
    } else if (object.protection === 'furniture') {
      if (!expected || expected.authored !== base.templateId) throw new Error('v3 模板的固定图层无法转换。');
      if (object.kind === 'text') {
        migrated.push({ ...object, authored: base.templateId, protection: undefined, locked: false });
      } else if (object.kind === 'rule' && expected.kind === 'line') {
        migrated.push({ ...expected, ...geometry(object), strokeWidth: object.strokeWidth, color: object.color });
      }
      generated.delete(object.id);
    } else if (object.protection === 'watermark') {
      if (!expected || expected.protection !== 'watermark' || expected.kind !== 'text') throw new Error('v3 水印无法匹配模板。');
      migrated.push({ ...expected, ...watermarkPlacement(base, object, expected),
        style: { ...expected.style, font: object.style.font, color: object.style.color } });
      generated.delete(object.id);
    } else {
      if (object.kind === 'line' && object.variant === 'graduated') {
        migrated.push({ ...object, fixedCount: true, intervals: 4, intervalLength: object.w / 4 });
      } else migrated.push(object);
      generated.delete(object.id);
    }
  }
  return systemOrder([...Array.from(generated.values()).filter((object) => object.protection || object.authored), ...migrated]);
}

function validateMembership(objects: SceneObject[]) {
  const entries = sceneIndex(objects);
  const assigned = new Set<string>();
  for (const { object } of entries.values()) {
    if (object.kind !== 'component') continue;
    const groupIds = new Set<string>();
    for (const group of object.colorGroups) {
      if (groupIds.has(group.id)) return false;
      groupIds.add(group.id);
      for (const member of group.members) {
        const leaf = entries.get(member.id);
        const key = member.id + '/' + member.channel;
        if (!leaf?.ancestors.includes(object.id) || colorChannel(leaf.object) !== member.channel || assigned.has(key)) return false;
        assigned.add(key);
      }
    }
  }
  return true;
}

export async function parseProject(contents: string): Promise<Project> {
  let value: unknown;
  try { value = JSON.parse(contents); } catch { throw new Error('项目文件不是有效的 JSON。'); }
  if (!record(value)) throw new Error('项目文件格式无效。');
  if (value.version === 1 || value.version === 2) return migrateLegacy(value);
  const old = value.version === 3;
  if (!old && value.version !== 4) throw new Error('此项目版本暂不支持。');
  if (!string(value.templateId) || !byTemplate.has(value.templateId as TemplateId) || !ratios.includes(value.ratio as Ratio) ||
      !palettes.some((palette) => palette.id === value.palette)) throw new Error('项目的模板、比例或色板无效。');
  if (!record(value.copy) || !string(value.copy.title) || !string(value.copy.quote) ||
      !Array.isArray(value.objects) || !Array.isArray(value.quoteOrder) || !value.quoteOrder.every(safeId) ||
      new Set(value.quoteOrder).size !== value.quoteOrder.length) throw new Error('项目的文字、字体或图层数据无效。');
  const ratio = value.ratio as Ratio;
  const templateId = value.templateId as TemplateId;
  const [width, height] = dimensions[ratio];
  if (width !== value.width || height !== value.height || value.calendar !== undefined && !validCalendar(value.calendar) ||
      byTemplate.get(templateId)?.isCalendar && !value.calendar) throw new Error('项目的画板尺寸或日期无效。');
  const copy = { quote: value.copy.quote, title: value.copy.title };
  const project = instantiate(templateId, ratio, copy, value.palette as string, value.calendar as CalendarState | undefined);
  project.quoteOrder = value.quoteOrder;
  if (!old && !value.objects.every((object) => validateObject(object))) throw new Error('项目包含无效或过深的图层结构。');
  project.objects = old ? await migrateV3(value, project) : value.objects;
  const layers = allObjects(project.objects);
  if (new Set(layers.map((item) => item.id)).size !== layers.length) throw new Error('图层标识重复。');
  if (!validateMembership(project.objects)) throw new Error('色组引用了无效、重复或不在组合中的颜色。');
  if (value.quoteSeparators !== undefined) {
    if (!record(value.quoteSeparators) || !Object.entries(value.quoteSeparators).every(([id, pair]) => project.quoteOrder.includes(id) &&
      record(pair) && string(pair.before) && !pair.before.trim() && string(pair.after) && !pair.after.trim())) {
      throw new Error('项目的正文分段间隔无效。');
    }
    project.quoteSeparators = value.quoteSeparators as Project['quoteSeparators'];
  }
  const bound = layers.filter(quotePart);
  if (bound.length !== project.quoteOrder.length || orderedQuote(project).length !== bound.length ||
      sourceParts(project).join('') !== copy.quote || layers.filter(titleBox).length > 1 || (layers.find(titleBox)?.text ?? '') !== copy.title) {
    throw new Error('项目中的原文与文本框绑定不一致。');
  }
  const mark = layers.filter((object) => object.protection === 'watermark');
  const backgrounds = layers.filter((object) => object.protection === 'background');
  const authoredMark = authored(project).objects.find((object): object is TextObject => object.kind === 'text' && object.protection === 'watermark')!;
  if (mark.length !== 1 || mark[0].kind !== 'text' || mark[0].id !== 'watermark' || !project.objects.includes(mark[0]) ||
      backgrounds.length !== 1 || backgrounds[0].kind !== 'rect' || backgrounds[0].id !== 'background' || !project.objects.includes(backgrounds[0])) {
    throw new Error('项目必须包含一个画板背景和一个水印。');
  }
  const watermark = mark[0];
  project.objects = systemOrder(project.objects.map((object) => {
    if (object.id === 'background' && object.kind === 'rect') return { ...bottomLayer(width, height), fill: object.fill };
    if (object.id === 'watermark') return { ...authoredMark, ...watermarkPlacement(project, watermark, authoredMark),
      style: { ...authoredMark.style, font: watermark.style.font, color: watermark.style.color } };
    return object;
  }));
  const editableIds = new Set(layers.filter((object) => object.protection !== 'background').map((object) => object.id));
  if (!record(value.ratioEdits)) throw new Error('项目的比例编辑数据无效。');
  for (const ratio of ratios) {
    const edits = value.ratioEdits[ratio];
    if (edits === undefined) continue;
    if (!record(edits) || !Object.values(edits).every(isGeometry)) throw new Error('项目保存的图层位置无效。');
    project.ratioEdits[ratio] = Object.fromEntries(Object.entries(edits).flatMap(([id, frame]) => {
      if (!editableIds.has(id) || !isGeometry(frame)) return [];
      const { scale, source } = frame as unknown as Record<string, unknown>;
      if (scale !== undefined && !finite(scale, .00001, 100000)) throw new Error('项目保存的组合缩放无效。');
      if (source !== undefined && !isImageSource(source)) throw new Error('项目保存的图像位置无效。');
      return [[id, { ...geometry(frame), ...(scale === undefined ? {} : { scale }), ...(source === undefined ? {} : { source }) }]];
    }));
  }
  if (record(value.textOverrides)) project.textOverrides = Object.fromEntries(Object.entries(value.textOverrides)
    .filter(([id, keys]) => editableIds.has(id) && Array.isArray(keys))
    .map(([id, keys]) => [id, (keys as string[]).filter((key) => overrideKeys.has(key))]));
  if (!old) await restoreImages(value.embeddedImages, layers.filter((object) => object.kind === 'image').map((object) => object.assetId));
  return project;
}

export async function serializeProject(project: Project) {
  const embeddedImages = await embedImages(allObjects(project.objects).filter((object) => object.kind === 'image').map((object) => object.assetId));
  return JSON.stringify({ ...project, ...(embeddedImages.length ? { embeddedImages } : {}) }, null, 2);
}

