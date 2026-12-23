import { geometry, type ColorChannel, type ColorGroup, type ComponentObject, type Geometry, type Ink, type SceneObject } from './model';
import { rotatePoint, type Point } from './guides';

export interface Similarity {
  x: number;
  y: number;
  rotation: number;
  scale: number;
}

export interface SceneEntry {
  object: SceneObject;
  world: Geometry;
  parent?: ComponentObject;
  ancestors: string[];
  transform: Similarity;
  scale: number;
  visible: boolean;
  locked: boolean;
  opacity: number;
}

const identity: Similarity = { x: 0, y: 0, rotation: 0, scale: 1 };

export function mapPoint(point: Point, transform: Similarity): Point {
  const rotated = rotatePoint({ x: point.x * transform.scale, y: point.y * transform.scale }, transform.rotation);
  return { x: rotated.x + transform.x, y: rotated.y + transform.y };
}

export function inversePoint(point: Point, transform: Similarity): Point {
  const rotated = rotatePoint({ x: point.x - transform.x, y: point.y - transform.y }, -transform.rotation);
  return { x: rotated.x / transform.scale, y: rotated.y / transform.scale };
}

export function toWorld(frame: Geometry, transform: Similarity): Geometry {
  const center = mapPoint({ x: frame.x + frame.w / 2, y: frame.y + frame.h / 2 }, transform);
  const w = frame.w * transform.scale;
  const h = frame.h * transform.scale;
  return { x: center.x - w / 2, y: center.y - h / 2, w, h, rotation: frame.rotation + transform.rotation };
}

export function toLocal(frame: Geometry, transform: Similarity): Geometry {
  const center = inversePoint({ x: frame.x + frame.w / 2, y: frame.y + frame.h / 2 }, transform);
  const w = frame.w / transform.scale;
  const h = frame.h / transform.scale;
  return { x: center.x - w / 2, y: center.y - h / 2, w, h, rotation: frame.rotation - transform.rotation };
}

function childTransform(object: ComponentObject, parent: Similarity): Similarity {
  const { w, h, rotation, scale } = object;
  const topLeft = rotatePoint({ x: -w / 2, y: -h / 2 }, rotation);
  const origin = mapPoint({ x: object.x + w / 2 + topLeft.x, y: object.y + h / 2 + topLeft.y }, parent);
  return { ...origin, rotation: rotation + parent.rotation, scale: scale * parent.scale };
}

export function sceneIndex(objects: readonly SceneObject[]): Map<string, SceneEntry> {
  const result = new Map<string, SceneEntry>();
  function visit(list: readonly SceneObject[], transform: Similarity, ancestors: string[], inherited?: SceneEntry) {
    for (const object of list) {
      const entry: SceneEntry = { object, world: toWorld(object, transform), ancestors, transform, scale: transform.scale,
        parent: inherited?.object.kind === 'component' ? inherited.object : undefined,
        visible: object.visible && (inherited?.visible ?? true), locked: object.locked || (inherited?.locked ?? false),
        opacity: object.opacity * (inherited?.opacity ?? 1) };
      result.set(object.id, entry);
      if (object.kind === 'component') visit(object.children, childTransform(object, transform), [...ancestors, object.id], entry);
    }
  }
  visit(objects, identity, []);
  return result;
}

export function normalizedIds(objects: readonly SceneObject[], ids: readonly string[]): string[] {
  const index = sceneIndex(objects);
  const chosen = new Set(ids);
  return [...chosen].filter((id) => {
    const entry = index.get(id);
    return entry && !entry.ancestors.some((ancestor) => chosen.has(ancestor));
  });
}

export function allObjects(objects: readonly SceneObject[]): SceneObject[] {
  return objects.flatMap((object) => object.kind === 'component' ? [object, ...allObjects(object.children)] : [object]);
}

export function mapTree(objects: readonly SceneObject[], update: (object: SceneObject) => SceneObject): SceneObject[] {
  return objects.map((object) => {
    if (object.kind !== 'component') return update(object);
    const children = mapTree(object.children, update);
    return update(children.some((child, index) => child !== object.children[index]) ? { ...object, children } : object);
  });
}

export function updateSiblings(objects: readonly SceneObject[], parent: string | undefined, update: (siblings: readonly SceneObject[]) => SceneObject[]) {
  if (!parent) return update(objects);
  return mapTree(objects, (object) => object.id === parent && object.kind === 'component' ? { ...object, children: update(object.children) } : object);
}

export function replaceLayer(objects: readonly SceneObject[], id: string, replacements: SceneObject[]): SceneObject[] {
  return objects.flatMap((object) => {
    if (object.id === id) return replacements;
    if (object.kind !== 'component') return [object];
    const children = replaceLayer(object.children, id, replacements);
    return [children.length !== object.children.length || children.some((child, index) => child !== object.children[index])
      ? { ...object, children } : object];
  });
}

export function colorChannel(object: SceneObject): ColorChannel | undefined {
  if (object.protection) return undefined;
  if (object.kind === 'rect') return 'fill';
  if (object.kind === 'text' || object.kind === 'line') return 'ink';
}

export function objectInk(object: SceneObject, channel: ColorChannel): Ink | undefined {
  if (channel === 'fill' && object.kind === 'rect') return object.fill;
  if (channel === 'ink' && object.kind === 'text') return object.style.color;
  if (channel === 'ink' && object.kind === 'line') return object.color;
}

export function withInk(object: SceneObject, channel: ColorChannel, ink: Ink): SceneObject {
  if (channel === 'fill' && object.kind === 'rect') return { ...object, fill: ink };
  if (channel === 'ink' && object.kind === 'text') return { ...object, style: { ...object.style, color: ink } };
  if (channel === 'ink' && object.kind === 'line') return { ...object, color: ink };
  return object;
}

export function sceneColors(objects: readonly SceneObject[]) {
  const result = new Map<string, { owner: ComponentObject; group: ColorGroup }>();
  for (const object of allObjects(objects)) {
    if (object.kind !== 'component') continue;
    for (const group of object.colorGroups) {
      for (const member of group.members) result.set(member.id + '/' + member.channel, { owner: object, group });
    }
  }
  return result;
}

export function colorMembership(objects: readonly SceneObject[], id: string, channel: ColorChannel) {
  return sceneColors(objects).get(id + '/' + channel);
}

export function effectiveInk(objects: readonly SceneObject[], id: string, channel: ColorChannel) {
  const object = sceneIndex(objects).get(id)?.object;
  return colorMembership(objects, id, channel)?.group.ink ?? (object ? objectInk(object, channel) : undefined);
}

export function removeInvalidColors(objects: readonly SceneObject[]) {
  const scene = sceneIndex(objects);
  return mapTree(objects, (object) => {
    if (object.kind !== 'component') return object;
    const colorGroups = object.colorGroups.map((group) => ({ ...group, members: group.members.filter((member) => {
      const entry = scene.get(member.id);
      return entry?.ancestors.includes(object.id) && colorChannel(entry.object) === member.channel;
    }) })).filter((group) => group.members.length);
    return { ...object, colorGroups };
  });
}

export function localGeometry(object: Geometry, container: Geometry): Geometry {
  return { ...geometry(object), x: object.x - container.x, y: object.y - container.y };
}
