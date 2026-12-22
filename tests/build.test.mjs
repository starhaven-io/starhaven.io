import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { contrast } from './contrast.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const ASSETS = join('.cloudflare', 'output', 'v1', 'workers', 'default', 'assets');
const SITE_FILES = ['astro.config.mjs', 'cloudflare.config.ts', 'package.json', 'public', 'src', 'tsconfig.json'];

// Astro and Vite cache under <root>/node_modules, so each copy links the installed
// packages from a directory of its own instead of sharing the repository's caches.
function siteWithPost(body) {
  const root = mkdtempSync(join(tmpdir(), 'starhaven-build-'));
  for (const file of SITE_FILES) cpSync(join(repo, file), join(root, file), { recursive: true });
  mkdirSync(join(root, 'node_modules'));
  for (const entry of readdirSync(join(repo, 'node_modules'))) {
    if (!entry.startsWith('.')) symlinkSync(join(repo, 'node_modules', entry), join(root, 'node_modules', entry));
  }
  writeFileSync(
    join(root, 'src', 'content', 'blog', '2026-01-01-fixture.md'),
    `---\ntitle: Fixture\ndescription: A build fixture.\n---\n\n${body}\n`,
  );
  return root;
}

function build(root) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(root, 'node_modules', 'astro', 'bin', 'astro.mjs'), 'build'], {
      cwd: root,
      env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1', CF_SEND_TELEMETRY: 'false' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, output }));
  });
}

async function buildWithPost(body) {
  const root = siteWithPost(body);
  try {
    return await build(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('blog build', { concurrency: true, timeout: 180_000 }, () => {
  for (const [name, body, error] of [
    ['raw HTML', 'Hello <span>raw</span> world.', /Raw HTML is not allowed/],
    ['an HTTP link', 'See [the docs](http://example.com/docs).', /Markdown link URL is not allowed/],
    ['a footnote defined in a quote', 'A claim.[^1]\n\n> [^1]: The note.', /Footnotes are not allowed/],
    ['a footnote defined in a list', 'A claim.[^1]\n\n- [^1]: The note.', /Footnotes are not allowed/],
  ]) {
    it(`fails when a post contains ${name}`, async () => {
      const { status, output } = await buildWithPost(body);
      assert.notEqual(status, 0, output);
      assert.match(output, error);
      assert.match(output, /2026-01-01-fixture\.md/);
    });
  }

  it('builds a valid post with an empty body', async () => {
    const { status, output } = await buildWithPost('');
    assert.equal(status, 0, output);
  });

  it('keeps code comments readable in both color schemes', async () => {
    const root = siteWithPost('```js\n// A comment.\n```');
    try {
      const { status, output } = await build(root);
      assert.equal(status, 0, output);
      const page = readFileSync(join(root, ASSETS, 'blog', '2026-01-01-fixture', 'index.html'), 'utf8');
      const block = page.match(/<pre class="astro-code[^>]*style="([^"]*)"/)?.[1] ?? '';
      const comment = page.match(/<span style="([^"]*)">\/\/ A comment\./)?.[1] ?? '';
      const color = (style, property) => {
        const hex = style.match(new RegExp(`(?:^|;)${property}:(#[0-9a-f]+)`, 'i'))?.[1] ?? '';
        return hex.length === 4 ? hex.replace(/[0-9a-f]/gi, '$&$&') : hex;
      };
      assert.ok(contrast(color(comment, 'color'), color(block, 'background-color')) >= 4.5, 'light');
      assert.ok(contrast(color(comment, '--shiki-dark'), color(block, '--shiki-dark-bg')) >= 4.5, 'dark');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('uses the article’s published images in the feed', async () => {
    const root = siteWithPost(
      '![Chart](./50%25%20chart.png)\n\n![Detail][detail]\n\n[detail]: ./figures/detail.png\n\n![Logo](/favicon-32.png)',
    );
    try {
      const blog = join(root, 'src', 'content', 'blog');
      mkdirSync(join(blog, 'figures'));
      cpSync(join(root, 'public', 'favicon-16.png'), join(blog, '50% chart.png'));
      cpSync(join(root, 'public', 'favicon-32.png'), join(blog, 'figures', 'detail.png'));
      mkdirSync(join(root, 'operations'));
      cpSync(join(root, 'public', 'apple-touch-icon.png'), join(root, 'operations', 'unrelated-image.png'));
      cpSync(join(root, 'public', 'og.png'), join(blog, 'unpublished-image.png'));
      const { status, output } = await build(root);
      assert.equal(status, 0, output);

      const dist = join(root, ASSETS);
      assert.ok(
        readdirSync(dist, { recursive: true }).every((file) => !/unrelated-image|unpublished-image/.test(file)),
      );
      const page = readFileSync(join(dist, 'blog', '2026-01-01-fixture', 'index.html'), 'utf8');
      const feed = readFileSync(join(dist, 'rss.xml'), 'utf8')
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replaceAll('&quot;', '"');
      for (const alt of ['Chart', 'Detail', 'Logo']) {
        const tag = new RegExp(`<img\\b[^>]*\\balt="${alt}"[^>]*>`);
        const pageSrc = page.match(tag)?.[0].match(/\bsrc="([^"]+)"/)?.[1];
        const feedSrc = feed.match(tag)?.[0].match(/\bsrc="([^"]+)"/)?.[1];
        assert.match(pageSrc ?? '', alt === 'Logo' ? /^\/favicon-32\.png$/ : /^\/_astro\/hotlink-ok\/[^/]+$/, alt);
        assert.equal(feedSrc, new URL(pageSrc, 'https://starhaven.io').href, alt);
        assert.ok(readFileSync(join(dist, decodeURIComponent(pageSrc))).length > 0, alt);
      }
      const headers = readFileSync(join(dist, '_headers'), 'utf8');
      assert.match(
        headers,
        /^\/_astro\/hotlink-ok\/\*\n  ! Cross-Origin-Resource-Policy\n  Cross-Origin-Resource-Policy: cross-origin$/m,
      );
      assert.equal(headers.match(/Cross-Origin-Resource-Policy: cross-origin/g).length, 1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('renders a body-leading YAML-looking block on the page and in the feed', async () => {
    const root = siteWithPost('---\nnote: not frontmatter\n---\n\nVisible paragraph.');
    try {
      const { status, output } = await build(root);
      assert.equal(status, 0, output);
      const page = readFileSync(join(root, ASSETS, 'blog', '2026-01-01-fixture', 'index.html'), 'utf8');
      const feed = readFileSync(join(root, ASSETS, 'rss.xml'), 'utf8');
      for (const [name, html] of [
        ['page', page],
        ['feed', feed.replaceAll('&lt;', '<').replaceAll('&gt;', '>')],
      ]) {
        assert.match(html, /<hr\s*\/?>\s*<h2[^>]*>note: not frontmatter<\/h2>/, name);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
