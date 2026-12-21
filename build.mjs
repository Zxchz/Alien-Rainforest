import { build } from 'esbuild';
import { minify } from 'terser';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const outHtml = path.join(root, 'index.html');

function minifyWGSL(src) {
  return src
    .replace(/\/\/[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s+/g, '\n')
    .replace(/\n+/g, '\n')
    .replace(/ ?([,;(){}:]) ?/g, '$1')
    .replace(/ ?= ?/g, '=')
    .trim();
}

const wgslPlugin = {
  name: 'minify-wgsl',
  setup(b) {
    b.onLoad({ filter: /wgsl\.js$/ }, async (args) => {
      let code = fs.readFileSync(args.path, 'utf8');
      // Minify backtick template literals containing WGSL without breaking ${...} expressions
      code = code.replace(/\/\*WGSL\*\/\s*`([\s\S]*?)`/g, (_, body) => {
        const exprs = [];
        const masked = body.replace(/\$\{[^}]+\}/g, (m) => {
          exprs.push(m);
          return `__E${exprs.length - 1}__`;
        });
        let min = minifyWGSL(masked).replace(/__E(\d+)__/g, (_, i) => exprs[Number(i)]);
        return '`' + min + '`';
      });
      return { contents: code, loader: 'js' };
    });
  },
};

const result = await build({
  entryPoints: [path.join(root, 'src/main.js')],
  bundle: true,
  format: 'iife',
  target: ['chrome120'],
  write: false,
  minify: false,
  plugins: [wgslPlugin],
});

const rawJs = result.outputFiles[0].text;
const minRes = await minify(rawJs, {
  ecma: 2022,
  module: false,
  compress: {
    passes: 3,
    unsafe_arrows: true,
    unsafe_math: true,
    drop_console: false,
    pure_getters: true,
  },
  mangle: {
    toplevel: true,
  },
});

const css = `*{margin:0;padding:0;box-sizing:border-box}html,body{width:100%;height:100%;overflow:hidden;background:#0e071c;font-family:system-ui,-apple-system,sans-serif;color:#f6e7d3}canvas{display:block;width:100vw;height:100vh;cursor:crosshair}#hud{position:fixed;left:18px;bottom:16px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;opacity:.72;pointer-events:none;text-shadow:0 1px 6px rgba(0,0,0,.8);transition:opacity .6s}#hud.hide{opacity:0}`;

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Alien Reinforced</title><style>${css}</style></head><body><canvas id="c"></canvas><div id="hud">Click to look · WASD move · Q/E down/up · Shift boost · Esc release</div><script>${minRes.code}</script></body></html>`;

fs.writeFileSync(outHtml, html);

const rawBytes = Buffer.byteLength(rawJs, 'utf8');
const htmlBytes = Buffer.byteLength(html, 'utf8');
const gzipBytes = zlib.gzipSync(html, { level: 9 }).byteLength;
console.log(`Built index.html`);
console.log(`  Raw bundled JS : ${rawBytes.toLocaleString()} bytes (${(rawBytes / 1024).toFixed(2)} KB)`);
console.log(`  Minified HTML  : ${htmlBytes.toLocaleString()} bytes (${(htmlBytes / 1024).toFixed(2)} KB)`);
console.log(`  Gzipped HTML   : ${gzipBytes.toLocaleString()} bytes (${(gzipBytes / 1024).toFixed(2)} KB)`);
