import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

// Lets the page share memory between threads, which multi-threaded FFmpeg needs.
// public/_headers does the same on Netlify and Cloudflare; see the README for other hosts.
const headers = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

const engineSize = (core: string) => statSync(`node_modules/@ffmpeg/${core}/dist/esm/ffmpeg-core.wasm`).size;

/** The commit being built and its date, for the About dialog. Unknown in a bare download, though Render names the commit. */
function commit(): { hash: string; date: string } {
  try {
    const [hash, date] = execFileSync('git', ['log', '-1', '--abbrev=7', '--format=%h %cs'], { encoding: 'utf8' }).trim().split(' ');
    return { hash: hash!, date: date! };
  } catch {
    return { hash: process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? 'unknown', date: 'unknown' };
  }
}

/** Adds the service worker to the build, with a list of all files to save for offline use. */
function offline(): Plugin {
  return {
    name: 'offline',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const built = Object.keys(bundle).filter((file) => file !== 'index.html');
      const engines = built.filter((file) => file.endsWith('.wasm'));
      // Hidden files, such as .DS_Store, get there by accident, and many hosts don't serve them.
      const all = readdirSync('public', { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => relative('public', join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
        .filter((file) => !file.split('/').some((name) => name.startsWith('.')));
      // Files for the host, such as _headers, aren't served.
      const fixed = all.filter((file) => !file.startsWith('_'));
      const app = ['./', ...fixed, ...built.filter((file) => !engines.includes(file))];

      const source = readFileSync('src/service-worker.js', 'utf8');
      const hash = createHash('sha256').update(source).update(JSON.stringify([app, engines]));
      // The names of the other files change with their contents.
      const page = bundle['index.html'];
      if (page?.type !== 'asset') this.error('The page is missing from the build, so offline use would break.');
      hash.update(page.source);
      for (const file of all) hash.update(readFileSync(`public/${file}`));
      // Saved files keep the headers they came with, so new headers need a new version too. The app's version number is
      // for hosts whose headers are set somewhere else.
      const headersHash = createHash('sha256')
        .update(readFileSync('public/_headers'))
        .update(readFileSync('render.yaml'))
        .update(JSON.parse(readFileSync('package.json', 'utf8')).version)
        .digest('hex')
        .slice(0, 12);
      hash.update(headersHash);

      this.emitFile({
        type: 'asset',
        fileName: 'service-worker.js',
        source: source
          .replace('__VERSION__', hash.digest('hex').slice(0, 12))
          .replace('__HEADERS__', headersHash)
          .replace('__APP__', JSON.stringify(app))
          .replace('__ENGINES__', JSON.stringify(engines)),
      });
    },
  };
}

export default defineConfig({
  plugins: [offline()],
  // Relative asset paths, so the build works from any sub-folder of a host.
  base: './',
  // The media library is most of the main bundle and is needed straight away.
  build: { target: 'es2022', chunkSizeWarningLimit: 800 },
  // To show how much of FFmpeg has loaded, as hosts that compress it don't say how large it is.
  define: {
    __ENGINE_SIZES__: JSON.stringify({ single: engineSize('core'), threaded: engineSize('core-mt') }),
    __COMMIT__: JSON.stringify(commit()),
  },
  worker: { format: 'es' },
  // Clips for the tests. Vite knows the other video formats by itself.
  assetsInclude: ['**/*.mkv', '**/*.m2t'],
  // Pre-bundling breaks the address of its worker script.
  optimizeDeps: { exclude: ['@ffmpeg/ffmpeg'] },
  server: { headers },
  preview: { headers },
});
