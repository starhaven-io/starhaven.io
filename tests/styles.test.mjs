import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { contrast } from './contrast.mjs';

const css = readFileSync(new URL('../src/styles/global.css', import.meta.url), 'utf8');

describe('shared styles', () => {
  it('lets the browser draw its own controls in the active color scheme', () => {
    assert.match(css, /:root\s*\{[^}]*\bcolor-scheme: light dark;/);
  });

  it('keeps subtle text readable on both surfaces in both color schemes', () => {
    const light = css.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    const dark = css.match(/@media \(prefers-color-scheme: dark\) \{([\s\S]*?)\n\}/)?.[1] ?? '';
    const value = (block, name) => block.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, 'i'))?.[1];

    for (const block of [light, dark]) {
      assert.ok(contrast(value(block, 'color-text-subtle'), value(block, 'color-bg')) >= 4.5);
      assert.ok(contrast(value(block, 'color-text-subtle'), value(block, 'color-bg-secondary')) >= 4.5);
    }
  });

  it('does not rely on color alone for links embedded in prose', () => {
    assert.match(
      css,
      /main p a,\s*\.post li a,\s*\.post th a,\s*\.post td a,\s*\.site-license a\s*\{[^}]*text-decoration:\s*underline;/s,
    );
  });
});
