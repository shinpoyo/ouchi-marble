import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const tmpOutDir = resolve(rootDir, '.tmp-portable-build');
const outDir = resolve(rootDir, 'dist-portable');
const outHtmlPath = resolve(outDir, 'ouchi-marble.html');

rmSync(tmpOutDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

try {
  await build({
    root: rootDir,
    configFile: false,
    base: './',
    logLevel: 'warn',
    build: {
      target: 'es2022',
      outDir: tmpOutDir,
      emptyOutDir: true,
      cssCodeSplit: false,
      chunkSizeWarningLimit: 1000,
      assetsInlineLimit: 1024 * 1024,
      rollupOptions: {
        input: resolve(rootDir, 'index.html'),
        output: {
          format: 'iife',
          inlineDynamicImports: true,
          entryFileNames: 'bundle.js',
          assetFileNames: 'bundle.[ext]',
        },
      },
    },
  });

  const html = readFileSync(resolve(tmpOutDir, 'index.html'), 'utf8');
  const jsCode = readFileSync(resolve(tmpOutDir, 'bundle.js'), 'utf8');

  let cssCode = '';
  const cssMatch = html.match(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"[^>]*>/i);
  if (cssMatch) {
    const cssRel = cssMatch[1].replace(/^\.\//, '');
    cssCode = readFileSync(resolve(tmpOutDir, cssRel), 'utf8');
  }

  let standalone = html
    .replace(/<link[^>]+rel="stylesheet"[^>]*>/gi, '')
    .replace(/<link[^>]+rel="modulepreload"[^>]*>/gi, '')
    .replace(/<script[^>]+src="[^"]+"[^>]*><\/script>/gi, '');

  if (cssCode) {
    const safeCss = cssCode.replace(/<\/style/gi, '<\\/style');
    standalone = standalone.replace('</head>', () => `<style>${safeCss}</style>\n  </head>`);
  }

  const safeJs = jsCode.replace(/<\/script/gi, '<\\/script');
  standalone = standalone.replace(
    '</body>',
    () => `    <script>${safeJs}</script>\n  </body>`
  );

  writeFileSync(outHtmlPath, standalone, 'utf8');
  const sizeKb = (Buffer.byteLength(standalone, 'utf8') / 1024).toFixed(1);
  console.log(`Portable HTML built: ${outHtmlPath} (${sizeKb} kB)`);
} finally {
  rmSync(tmpOutDir, { recursive: true, force: true });
}
