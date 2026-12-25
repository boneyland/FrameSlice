// Exports clips with the app's own code in a real browser, and prints the size, time and quality of each.
//
//   scripts/encoding/clips.sh /tmp/clips
//   BROWSER=/path/to/browser node scripts/encoding/bench.mjs [options] /tmp/clips/*.mp4
//
//   --quality=very-low,low,medium,high,very-high   Default: medium
//   --container=webm,mp4                           Default: both
//   --qmax=63                                      Firefox's media.ffmpeg.encoder.quantizer-max, in a profile of its own
//
// Needs FFmpeg for the quality, which is SSIM against the clip: 1 is identical. "Worst" leaves out the first second. It
// opens one browser at a time and stops if memory runs low (Linux only).
import { execFile, spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { parseArgs, promisify } from 'node:util';
import { createServer } from 'vite';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    quality: { type: 'string', default: 'medium' },
    container: { type: 'string', default: 'webm,mp4' },
    qmax: { type: 'string' },
  },
});
const browser = process.env.BROWSER;
if (!browser || positionals.length === 0) throw new Error('Set BROWSER to a browser’s path, and name some clips.');

const run = promisify(execFile);
// Before the exports, as they take minutes.
await run('ffmpeg', ['-version']).catch((error) => {
  console.error(`Couldn’t run FFmpeg: ${error.message}`);
  process.exit(1);
});

const clips = positionals.map((path) => resolve(path));
const jobs = clips.flatMap((_, clip) =>
  values.quality.split(',').flatMap((quality) => values.container.split(',').map((container) => ({ clip, quality, container }))),
);
const folder = mkdtempSync(join(tmpdir(), 'encoding-'));
/** Long enough for slow computers. A browser that hangs shouldn't run forever. */
const SECONDS_PER_JOB = 60;
const MIN_FREE_MB = 2000;

let child;
/** Signals all of the browser's processes; 0 only checks for them. Returns whether there were any. */
function signalBrowser(signal) {
  if (!child?.pid) return false;
  try {
    return process.kill(-child.pid, signal);
  } catch {
    return false;
  }
}
/** Asks first, as Flatpak runs some of its processes outside the group, and only a browser that closes itself ends those. */
async function stopBrowser() {
  signalBrowser('SIGTERM');
  for (let i = 0; i < 20 && signalBrowser(0); i++) await setTimeout(100);
  signalBrowser('SIGKILL');
}
const removeFolder = () => rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
// The browser doesn't get these itself, as it's in a group of its own.
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
  process.once(signal, async () => {
    try {
      await stopBrowser();
      removeFolder();
    } finally {
      process.exit(code);
    }
  });
}

const page = `<!doctype html><script type="module">
import { BufferTarget } from 'mediabunny';
import { openClip } from '/src/media/clip.ts';
import { exportWithWebCodecs, pickCodec } from '/src/media/export/webcodecs.ts';
const post = (path, body) => fetch('/bench/' + path, { method: 'POST', body });
for (const [i, { clip: index, quality, container }] of ${JSON.stringify(jobs)}.entries()) {
  try {
    const clip = await openClip(new File([await (await fetch('/bench/clip/' + index)).blob()], 'clip.mp4'));
    const { width, height } = clip.info;
    const recipe = {
      source: { width, height }, inputs: [clip.info], orientation: { rotation: 0, mirrored: false },
      crop: { x: 0, y: 0, width, height }, output: { width, height }, parts: null, frameRate: null,
      container, quality, reduceNoise: false, removeSound: true,
    };
    const codec = await pickCodec(recipe);
    const target = new BufferTarget();
    const start = performance.now();
    await exportWithWebCodecs({
      clips: [clip], recipe, destination: { target, streaming: false },
      signal: new AbortController().signal, onProgress() {}, onStatus() {},
    });
    const seconds = (performance.now() - start) / 1000;
    await post('file/' + i, target.buffer);
    await post('result', JSON.stringify({ i, codec, seconds, frameRate: clip.info.frameRate, megabits: (target.buffer.byteLength * 8) / clip.info.duration / 1e6 }));
    clip.dispose();
  } catch (error) {
    await post('result', JSON.stringify({ i, error: String(error) }));
  }
}
await post('done');
</script>`;

const results = [];
const { promise: finished, resolve: finish } = Promise.withResolvers();
const server = await createServer({
  cacheDir: join(folder, 'vite'),
  logLevel: 'error',
  server: { port: 5394, strictPort: true },
  plugins: [{
    name: 'bench',
    configureServer(server) {
      server.middlewares.use('/bench', async (request, response) => {
        const [, kind, index] = request.url.split('/');
        if (request.method === 'GET') {
          if (kind === 'clip') return createReadStream(clips[index]).pipe(response);
          response.setHeader('Content-Type', 'text/html');
          return response.end(await server.transformIndexHtml('/bench/', page));
        }
        const body = Buffer.concat(await request.toArray());
        response.end();
        if (kind === 'file') writeFileSync(join(folder, `${index}`), body);
        if (kind === 'result') results.push(JSON.parse(body));
        if (kind === 'done') finish();
      });
    },
  }],
});
await server.listen();

const profile = mkdtempSync(join(folder, 'profile-'));
const url = 'http://localhost:5394/bench/';
const isFirefox = /firefox/i.test(basename(browser));
if (values.qmax) writeFileSync(join(profile, 'user.js'), `user_pref("media.ffmpeg.encoder.quantizer-max", ${Number(values.qmax)});`);
const args = isFirefox
  ? ['--headless', '--no-remote', '--profile', profile, url]
  : ['--headless=new', '--no-first-run', `--user-data-dir=${profile}`, url];
// A group of its own, so that all of the browser's processes stop with it.
child = spawn(browser, args, { detached: true, stdio: 'ignore' });
child.on('error', (error) => (console.error(error.message), finish()));
/** Some launchers stop once the browser runs, so this goes by the whole group. */
const hasStopped = () => (child.exitCode !== null || child.signalCode !== null) && !signalBrowser(0);
const timeout = globalThis.setTimeout(() => (console.error('Took too long.'), finish()), jobs.length * SECONDS_PER_JOB * 1000);
const watchdog = setInterval(() => {
  if (hasStopped()) return console.error('The browser stopped early.'), finish();
  if (!existsSync('/proc/meminfo')) return;
  const free = Number(/MemAvailable:\s+(\d+)/.exec(readFileSync('/proc/meminfo', 'utf8'))[1]) / 1024;
  if (free >= MIN_FREE_MB) return;
  console.error('Stopped, as memory ran low.');
  // Without asking first, as every moment counts.
  signalBrowser('SIGKILL');
  finish();
}, 500);
await finished;
clearTimeout(timeout);
clearInterval(watchdog);
await stopBrowser();
await server.close();

/** Frames are matched by number, since containers round their times differently. */
async function quality(file, clip, frameRate) {
  const count = '[0:v]settb=1/30,setpts=N[a];[1:v]settb=1/30,setpts=N[b];[a][b]ssim=stats_file=-';
  const { stdout } = await run('ffmpeg', ['-v', 'error', '-threads', '4', '-i', file, '-i', clip, '-lavfi', count, '-f', 'null', '-'], { maxBuffer: 1 << 26 });
  const frames = [...stdout.matchAll(/All:([\d.]+)/g)].map(([, value]) => Number(value));
  const later = frames.slice(Math.round(frameRate));
  return { mean: frames.reduce((a, b) => a + b, 0) / frames.length, worst: later.length ? Math.min(...later) : NaN };
}

const table = [];
for (const { i, codec, seconds, frameRate, megabits, error } of results) {
  const { clip, quality: level, container } = jobs[i];
  const row = { clip: basename(clips[clip], '.mp4'), quality: level, container };
  if (error) {
    table.push({ ...row, error });
    continue;
  }
  const facts = { ...row, codec, Mbps: +megabits.toFixed(2), seconds: +seconds.toFixed(1) };
  try {
    const { mean, worst } = await quality(join(folder, `${i}`), clips[clip], frameRate);
    table.push({ ...facts, SSIM: +mean.toFixed(3), worst: +worst.toFixed(3) });
  } catch (error) {
    table.push({ ...facts, error: `No quality: ${error.stderr?.trim().split('\n')[0] || error.message}` });
  }
}
console.table(table);
removeFolder();
process.exit(table.length === jobs.length && table.every(({ error }) => !error) ? 0 : 1);
