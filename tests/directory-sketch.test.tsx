/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DirectorySketch, type Destination } from '../src/renderer/components/classification/DirectorySketch';

let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); });

const destination = (path: string, detail: string, count: number): Destination =>
  ({ path, detail, count, kind: 'ordinary', ruleId: detail });
const get = (path: string) => document.querySelector<HTMLElement>(`.directory-sketch__name[title="${path}"]`)!;
const children = (el: Element) => [...el.querySelectorAll<HTMLElement>(':scope > ul > li > .directory-sketch__name')].map(node => node.title);

test('每个分支包含自己的子目录，只有两条顶层线，JPG 与 MOV 数量不串行', async () => {
  const edit = vi.fn();
  const video = 'Video/Origin/MVO/test';
  await act(async () => root.render(<DirectorySketch root="/photos/test" onEdit={edit}
    destinations={[destination(video, 'MOV', 21), destination('Photo/JPG', 'JPG', 190)]} />));
  expect(children(document.querySelector('.directory-sketch')!)).toEqual(['Photo', 'Video']);
  expect(children(get('Photo').parentElement!)).toEqual(['Photo/JPG']);
  expect(get('Photo/JPG').textContent).toBe('JPG190');
  expect(get(video).closest('ul')?.parentElement?.closest('li')).not.toBeNull();
  expect(children(get('Video/Origin/MVO').parentElement!)).toEqual([video]);
  expect(get(video).textContent).toBe('testMOV21');
  get(video).click();
  expect(edit).toHaveBeenCalledWith('MOV');
});

test('深路径不折回全路径，同名叶子按父级区分，相同目标合并计数且可分别定位', async () => {
  const deep = 'Photo/一/二/三/四/五/六/七/原片';
  const edit = vi.fn();
  await act(async () => root.render(<DirectorySketch root="/" onEdit={edit} destinations={[
    destination('Photo/原片', 'JPG', 3), destination('Photo/原片', 'JPEG', 4),
    destination('Photo-2/原片', 'MOV', 2), destination(deep, 'RAW', 9),
    destination('Photo/一', 'TIF', 5),
  ]} />));
  expect(get(deep).querySelector('.directory-sketch__label')!.textContent).toBe('原片');
  expect(get('Photo/一').querySelector('strong')!.textContent).toBe('5');
  expect(get('Photo/原片').querySelector('strong')!.textContent).toBe('7');
  expect(get('Photo-2/原片').querySelector('strong')!.textContent).toBe('2');
  const actions = get('Photo/原片').parentElement!.querySelectorAll('button');
  expect(actions).toHaveLength(2);
  actions[1].click();
  expect(edit).toHaveBeenCalledWith('JPEG');
});
