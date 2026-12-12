import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';

type Rgb = [number, number, number];
type Rgba = [number, number, number, number];

function parseBlock(css: string, selector: string): Map<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`, 'g');
  const vars = new Map<string, string>();
  for (const match of css.matchAll(pattern)) {
    for (const line of match[1].split(';')) {
      const m = line.match(/^\s*(--[a-z0-9-]+)\s*:\s*(.+?)\s*$/i);
      if (m) vars.set(m[1], m[2]);
    }
  }
  return vars;
}

function parseHex(hex: string): Rgb {
  const clean = hex.trim().replace(/^#/, '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
  ];
}

function parseRgba(raw: string): Rgba {
  const m = raw.trim().match(/^rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*(?:\/\s*([\d.]+)%?)?\s*\)$/i);
  if (!m) throw new Error(`Unsupported color expression: ${raw}`);
  const alpha = m[4] === undefined ? 1 : raw.includes('%') ? Number(m[4]) / 100 : Number(m[4]);
  return [Number(m[1]), Number(m[2]), Number(m[3]), alpha];
}

function resolveColor(expr: string, vars: Map<string, string>): Rgba {
  const trimmed = expr.trim();
  if (trimmed.startsWith('#')) return [...parseHex(trimmed), 1];
  if (trimmed.startsWith('rgb(')) return parseRgba(trimmed);
  const varMatch = trimmed.match(/^var\((--[a-z0-9-]+)\)$/i);
  if (varMatch) {
    const target = vars.get(varMatch[1]);
    if (!target) throw new Error(`Missing token ${varMatch[1]}`);
    return resolveColor(target, vars);
  }
  const mixMatch = trimmed.match(/^color-mix\(\s*in\s+srgb\s*,\s*([^,]+?)\s+([\d.]+)%\s*,\s*(.+?)\s*\)$/i);
  if (mixMatch) {
    const a = resolveColor(mixMatch[1], vars);
    const p = Number(mixMatch[2]) / 100;
    const b = resolveColor(mixMatch[3], vars);
    return [
      Math.round(a[0] * p + b[0] * (1 - p)),
      Math.round(a[1] * p + b[1] * (1 - p)),
      Math.round(a[2] * p + b[2] * (1 - p)),
      1,
    ];
  }
  throw new Error(`Unsupported color value: ${expr}`);
}

function composite(fg: Rgba, bg: Rgb): Rgb {
  const a = fg[3];
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

function luminance([r, g, b]: Rgb): number {
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrastRatio(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const renderer = path.join(process.cwd(), 'src/renderer');
const entry = fs.readFileSync(path.join(renderer, 'main.tsx'), 'utf8');
const cssFiles = [...entry.matchAll(/import\s+['"]\.\/([^'"]+\.css)['"]/g)].map(match => match[1]);

test('production loads the shared theme before the workspace styles', () => {
  expect(cssFiles[0]).toBe('styles.css');
  expect(cssFiles).toEqual(expect.arrayContaining(['shell.css', 'workbench.css', 'viewer.css', 'matching.css', 'ingest.css', 'classification.css', 'preferences.css']));
});

describe.each([['base', ['styles.css']], ['production', cssFiles]] as const)('%s theme tokens and contrast', (_, files) => {
  // Exercise the base stylesheet and the production cascade, including workspace overrides.
  const css = files
    .map(file => fs.readFileSync(path.join(renderer, file), 'utf8'))
    .join('\n');
  const dark = parseBlock(css, ':root');
  const light = new Map([...dark, ...parseBlock(css, ":root[data-theme='light']")]);

  test.each([
    ['dark', dark],
    ['light', light],
  ] as const)('%s theme meets >= 4.5:1 contrast on core, semantic and overlay pairs', (_mode, tokens) => {
    const rgb = (name: string): Rgb => {
      const value = tokens.get(name);
      if (!value) throw new Error(`Missing token ${name}`);
      const rgba = resolveColor(value, tokens);
      return [rgba[0], rgba[1], rgba[2]];
    };

    const pairs: Array<[string, string]> = [
      ['--text', '--bg'],
      ['--text', '--surface'],
      ['--text', '--surface-raised'],
      ['--text', '--surface-soft'],
      ['--text', '--accent-soft'],
      ['--text-soft', '--surface'],
      ['--text-soft', '--surface-raised'],
      ['--text-soft', '--surface-soft'],
      ['--text-soft', '--sunken'],
      ['--text-soft', '--accent-soft'],
      ['--muted', '--bg'],
      ['--muted', '--surface'],
      ['--muted', '--surface-raised'],
      ['--muted', '--surface-soft'],
      ['--muted', '--sunken'],
      ['--muted', '--accent-soft'],
      ['--faint', '--bg'],
      ['--faint', '--surface'],
      ['--faint', '--surface-raised'],
      ['--faint', '--sunken'],
      ['--faint', '--accent-soft'],
      ['--primary-contrast', '--primary'],
      ['--primary-contrast', '--primary-hover'],
      ['--primary-contrast', '--danger'],
      ['--primary-contrast', '--danger-hover'],
      ['--accent-contrast', '--accent'],
      ['--accent', '--bg'],
      ['--accent', '--shell'],
      ['--accent', '--surface'],
      ['--accent', '--surface-raised'],
      ['--accent', '--accent-soft'],
      ['--green', '--surface'],
      ['--green', '--green-soft'],
      ['--amber', '--surface'],
      ['--amber', '--amber-soft'],
      ['--red', '--surface'],
      ['--red', '--red-soft'],
    ];

    for (const [fg, bg] of pairs) {
      expect(contrastRatio(rgb(fg), rgb(bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }

    const badgeBg = resolveColor(tokens.get('--overlay-badge-bg')!, tokens);
    const badgeFg = rgb('--overlay-badge-text');
    expect(contrastRatio(badgeFg, composite(badgeBg, [0, 0, 0])), 'overlay badge on black photo').toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(badgeFg, composite(badgeBg, [255, 255, 255])), 'overlay badge on white photo').toBeGreaterThanOrEqual(4.5);
  });

  test.each([
    ['dark', dark],
    ['light', light],
  ] as const)('%s theme preserves distinct surface hierarchy and text hierarchy', (_mode, tokens) => {
    expect(tokens.get('--bg')).not.toBe(tokens.get('--surface'));
    expect(tokens.get('--shell')).not.toBe(tokens.get('--surface'));
    expect(tokens.get('--surface')).not.toBe(tokens.get('--surface-raised'));
    expect(tokens.get('--muted')).not.toBe(tokens.get('--faint'));
  });
});

test('shared danger button changes styling on hover', () => {
  const base = fs.readFileSync(path.join(renderer, 'styles.css'), 'utf8');
  expect(base).toMatch(/\.button--danger:hover:not\(:disabled\)\s*\{[^}]*background:\s*var\(--danger\)/);
});
