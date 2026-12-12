import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { configDefaults, defineConfig } from 'vitest/config';
import { fileURLToPath, URL } from 'node:url';
export default defineConfig(({ mode }) => {
  // The desktop app's page, built into its own folder, which Tauri bundles. public/ stays the website's:
  // the desktop build takes only the two files shared code and its page use (wenpad-desktop-static).
  // The e2e build is the same page with WebdriverIO's hooks, for the test app only.
  const e2e = mode === 'e2e', desktop = mode === 'desktop' || e2e;
  return {
    plugins: [
      {
        name: 'wenpad-notices',
        apply: () => !e2e,
        generateBundle() {
          this.emitFile({
            type: 'asset',
            fileName: 'THIRD_PARTY_NOTICES.txt',
            // One file for every version: the npm packages, then the desktop app's Rust libraries.
            source: readFileSync('THIRD_PARTY_NOTICES.txt', 'utf8')
              + '\n\nRust libraries in the desktop app\n\n' + readFileSync('src-tauri/THIRD_PARTY_NOTICES.txt', 'utf8'),
          });
          // Every bundled npm package needs a "<name> — <licence file>" entry in the notices.
          const notices = readFileSync('THIRD_PARTY_NOTICES.txt', 'utf8');
          const packages = new Map<string, string>();
          for (const id of this.getModuleIds()) {
            const path = id.replace(/\\/g, '/'), match = [...path.matchAll(/\/node_modules\/((?:@[^/]+\/)?[^/]+)/g)].pop();
            if (match) packages.set(match[1], path.slice(0, match.index! + match[0].length));
          }
          const missing = [...packages].filter(([name]) => !notices.includes('\n' + name + ' — '));
          if (missing.length)
            throw Error(
              'THIRD_PARTY_NOTICES.txt has no entry for:\n' + missing.map(([, dir]) => dir).join('\n') +
                '\nAdd them with: node scripts/append-notices.mjs <the folders above>'
            );
          const rust = '\n' + readFileSync('src-tauri/THIRD_PARTY_NOTICES.txt', 'utf8');
          const unbuilt = /\nIn Cargo\.lock but not built into the app: (.*)\.\s*$/.exec(rust)?.[1].split(', ') ?? [];
          const uncredited = new Set(readFileSync('src-tauri/Cargo.lock', 'utf8').split('[[package]]').slice(1)
            .filter(block => block.includes('\nsource = ')).map(block => /name = "([^"]+)"/.exec(block)![1])
            .filter(name => !rust.includes('\n' + name + ' — ') && !unbuilt.includes(name)));
          if (uncredited.size)
            throw Error(
              'src-tauri/THIRD_PARTY_NOTICES.txt has no entry for:\n' + [...uncredited].join('\n') +
                '\nRegenerate it with: node scripts/rust-notices.mjs'
            );
        },
      },
      {
        // The logo (Home's header) and theme.js (the palette before the first paint) are the only files
        // from public/ the desktop app uses; the rest of public/ is the website's.
        name: 'wenpad-desktop-static',
        apply: (_config, env) => env.command === 'build' && desktop,
        generateBundle() {
          for (const fileName of ['theme.js', 'wenpad-logo.svg'])
            this.emitFile({ type: 'asset', fileName, source: readFileSync(join('public', fileName)) });
        },
      },
      {
        name: 'wenpad-e2e',
        apply: () => e2e,
        transform(code, id) {
          if (id.endsWith('/src/native/main.ts')) return "import '@wdio/tauri-plugin';\n" + code;
        },
      },
    ],
    publicDir: desktop ? false : 'public',
    server: { watch: { ignored: ['**/src-tauri/**'] } },
    // Pre-bundle Mermaid so its first dynamic import doesn't trigger a dev-server re-optimise and page reload.
    optimizeDeps: { include: ['mermaid'] },
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src/editor', import.meta.url)),
      },
    },
    build: {
      outDir: e2e ? 'dist-e2e' : desktop ? 'dist-desktop' : 'dist',
      // Mermaid's on-demand diagram engines (ELK layout, its grammar parser) are third-party chunks
      // of up to about 1.5 MB that load only when a diagram needs them.
      chunkSizeWarningLimit: 1500,
      // The website's pages; the desktop app has its own page.
      rolldownOptions: { input: desktop ? 'src/native/index.html' : ['index.html', 'install/index.html', 'privacy.html', 'terms.html'] },
    },
    test: {
      globals: true,
      maxWorkers: 2,
      environment: 'node',
      setupFiles: ['./tests/setup.ts'],
      include: ['tests/**/*.{test,spec}.ts'],
      exclude: [...configDefaults.exclude, 'tests/browser/**'],
    },
  };
});
