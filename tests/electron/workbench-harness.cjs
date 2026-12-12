// Opt-in native UI harness. Run with Electron after `npm run package`.
const { app, BrowserWindow, dialog } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const repo = path.resolve(__dirname, '../..');
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'photography-workbench-qa-'));
const photos = path.join(fixture, 'photos');
const userData = path.join(fixture, 'userdata');
const choices = [];
const exportChoices = [];
const importSource = path.join(fixture, 'import-source'), importDestination = path.join(fixture, 'import-destination');
const namedFixtures = Object.fromEntries(['reconcile-a','reconcile-b','classification','duplicates','mixed-media','import-empty-target','task-source','task-target','task-classification','byte-scan','browser-trash'].map(name => [name,path.join(fixture,name)]));
Object.assign(namedFixtures, { photos, 'import-source': importSource, 'import-destination': importDestination });
fs.mkdirSync(photos); fs.mkdirSync(userData);
fs.mkdirSync(importSource); fs.mkdirSync(importDestination);
dialog.showOpenDialog = async () => choices.length ? { canceled: false, filePaths: [choices.shift()] } : { canceled: true, filePaths: [] };
dialog.showSaveDialog = async () => exportChoices.length ? { canceled: false, filePath: exportChoices.shift() } : { canceled: true };
// Pause only a synthetic fixture's root stat to inspect a pending cleanup safely.
let heldRoot = null, releaseReads = null, heldRead = Promise.resolve(), heldReadCount = 0;
const originalLstat = fs.promises.lstat.bind(fs.promises);
fs.promises.lstat = async (target, ...args) => {
  if (heldRoot && path.resolve(String(target)) === heldRoot) { heldReadCount++; await heldRead; }
  return originalLstat(target, ...args);
};
// Pause each synthetic hash stream after its first chunk, leaving actual byte progress visible.
let heldBytes = false;
const heldStreams = new Set();
const originalReadStream = fs.createReadStream;
fs.createReadStream = (target, options) => {
  const stream = originalReadStream(target, options);
  if (heldBytes && path.resolve(String(target)).startsWith(`${namedFixtures['byte-scan']}${path.sep}`)) {
    stream.once('data', () => { stream.pause(); heldStreams.add(stream); });
    stream.once('close', () => heldStreams.delete(stream));
  }
  return stream;
};
// Optional, fixture-only pauses. Hold the second temporary copy or the first
// completed rename so the test can request a real stop after a successful write.
const boundaryTest = process.env.PHOTO_QA_BOUNDARIES === '1';
let boundary = '', reached = false, releaseBoundary, copies = 0;
let closeRequest = null;
if (boundaryTest) {
  const hold = () => new Promise(resolve => { reached = true; releaseBoundary = resolve; });
  const originalOpen = fs.promises.open.bind(fs.promises);
  const originalRename = fs.promises.rename.bind(fs.promises);
  fs.promises.open = async (file, flags, ...rest) => {
    const handle = await originalOpen(file, flags, ...rest);
    if (boundary === 'copy' && flags === 'wx' && path.dirname(String(file)) === namedFixtures['task-target']
      && /^\.photography-import-[0-9a-f-]+\.partial$/.test(path.basename(String(file))) && ++copies === 2) {
      await hold();
    }
    return handle;
  };
  fs.promises.rename = async (from, to) => {
    await originalRename(from, to);
    const scope = namedFixtures['task-classification'];
    if (boundary === 'move' && !reached && path.dirname(from) === scope
      && path.dirname(to) === path.join(scope, 'JPG') && /[01]\.JPG$/.test(from)) await hold();
  };
  const show = dialog.showMessageBox.bind(dialog);
  dialog.showMessageBox = async (parent, options) => {
    closeRequest = { title: options.title, buttons: options.buttons, defaultId: options.defaultId };
    // CI chooses "continue". An interactive run may exercise the native dialog instead.
    const answer = process.env.PHOTO_QA_NATIVE_CLOSE === '1' ? await show(parent, options) : { response: options.defaultId };
    closeRequest.response = answer.response;
    return answer;
  };
}
app.setPath('userData', userData);
process.env.XDG_DATA_HOME = path.join(fixture, 'desktop-home');
process.env.XDG_DATA_DIRS = path.join(fixture, 'desktop-system');
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('ozone-platform', 'x11');
app.commandLine.appendSwitch('remote-debugging-port', process.env.PHOTO_QA_CDP_PORT || '9229');
app.on('browser-window-created', (_event, window) => window.webContents.setBackgroundThrottling(false));

(async () => {
  execFileSync('node', [path.join(__dirname, 'prepare-workbench-fixture.cjs'), fixture], { stdio: 'inherit' });
  for (const name of ['task-source', 'task-target', 'task-classification']) fs.mkdirSync(namedFixtures[name]);
  fs.mkdirSync(namedFixtures['browser-trash']);
  for (let index = 1; index <= 205; index++) fs.copyFileSync(path.join(photos, 'IMG_0000.JPG'), path.join(namedFixtures['browser-trash'], `shot-${String(index).padStart(3, '0')}.JPG`));
  for (const name of ['ambiguous.JPG', 'ambiguous.PNG']) fs.copyFileSync(path.join(photos, 'IMG_0000.JPG'), path.join(namedFixtures['browser-trash'], name));
  fs.writeFileSync(path.join(namedFixtures['browser-trash'], 'shot-001.RW2'), 'synthetic RAW');
  for (const name of ['shot-001.JPG.xmp', 'shot-001.xmp', 'ambiguous.xmp']) fs.writeFileSync(path.join(namedFixtures['browser-trash'], name), `<xmp>${name}</xmp>`);
  const byteFolder = path.join(namedFixtures['byte-scan'], '很长的查重目录'.repeat(5));
  fs.mkdirSync(byteFolder, { recursive: true });
  for (let index = 0; index < 3; index++) fs.writeFileSync(path.join(byteFolder, `相同内容的大文件-${index}.JPG`), Buffer.alloc(2 * 1024 * 1024, 7));
  for (const name of ['task-source', 'task-classification']) {
    for (let index = 0; index < 2; index++) {
      const file = path.join(namedFixtures[name], `${index}.JPG`);
      fs.writeFileSync(file, Buffer.alloc(8192, index + 1));
      fs.utimesSync(file, new Date('2026-11-06T00:00:00Z'), new Date('2026-11-06T00:00:00Z'));
    }
  }
  require(path.join(repo, '.vite/build/main.js'));
  await app.whenReady();
  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://127.0.0.1');
      const window = BrowserWindow.getAllWindows()[0];
      if (!window) throw new Error('Window not ready');
      if (url.pathname === '/fixture') { response.setHeader('Content-Type','application/json');response.end(JSON.stringify({root:fixture,paths:namedFixtures}));return; }
      if (boundaryTest) {
        if (url.pathname === '/hold-boundary') {
          const kind = url.searchParams.get('kind');
          if (!['copy', 'move'].includes(kind) || boundary) throw new Error('Invalid or pending boundary');
          boundary = kind; copies = 0; reached = false; closeRequest = null;
          response.end('armed'); return;
        }
        if (url.pathname === '/boundary-state') {
          response.end(JSON.stringify({ reached, closeRequest })); return;
        }
        if (url.pathname === '/release-boundary') {
          boundary = ''; releaseBoundary?.(); releaseBoundary = undefined; reached = false;
          response.end('released'); return;
        }
        if (reached && url.pathname === '/reload-ignoring-cache') {
          window.webContents.reloadIgnoringCache(); response.end('reloading'); return;
        }
        if (reached && url.pathname === '/try-close') {
          window.close(); response.end('requested'); return;
        }
      }
      if (url.pathname === '/hold-bytes') { heldBytes = true; response.end('held'); return; }
      if (url.pathname === '/release-bytes') { heldBytes = false; for (const stream of heldStreams) stream.resume(); heldStreams.clear(); response.end('released'); return; }
      if (url.pathname === '/read-state') { response.end(JSON.stringify({ count: heldReadCount })); return; }
      if (url.pathname === '/renderer-state') {
        const contents = window.webContents;
        response.end(JSON.stringify({
          menuVisible: window.isMenuBarVisible(),
          crashed: contents.isCrashed(),
          loading: contents.isLoadingMainFrame(),
          process: contents.getOSProcessId(),
        }));
        return;
      }
      if (url.pathname === '/crash-renderer') {
        const gone = new Promise(resolve => window.webContents.once('render-process-gone', resolve));
        process.kill(window.webContents.getOSProcessId(), 'SIGKILL'); await gone; response.end('crashed'); return;
      }
      if (url.pathname === '/reload-renderer') { window.webContents.reload(); response.end('reloading'); return; }
      if (url.pathname === '/report-export') {
        const directory = path.join(fixture, 'report-exports'); fs.mkdirSync(directory, { recursive: true });
        const file = path.join(directory, `report-${randomUUID()}.json`);
        exportChoices.push(file); response.end(file); return;
      }
      if (url.pathname === '/hold-reads') {
        const named = url.searchParams.get('fixture');
        if (!Object.hasOwn(namedFixtures, named) || releaseReads) throw new Error('Invalid fixture or reads already held');
        heldRoot = namedFixtures[named]; heldReadCount = 0; heldRead = new Promise(resolve => { releaseReads = resolve; });
        response.end('held'); return;
      }
      if (url.pathname === '/release-reads') {
        heldRoot = null; releaseReads?.(); releaseReads = null; response.end('released'); return;
      }
      if (url.pathname === '/choose') {
        const named = url.searchParams.get('fixture');
        if (!Object.hasOwn(namedFixtures,named)) throw new Error('Invalid fixture');
        choices.push(namedFixtures[named]); response.end('queued'); return;
      }
      if (url.pathname === '/zoom') {
        const factor = Number(url.searchParams.get('factor'));
        if (factor < 1 || factor > 1.5 || !Number.isFinite(factor)) throw new Error('Invalid zoom');
        window.webContents.setZoomFactor(factor); response.end('ok'); return;
      }
      const width = Number(url.searchParams.get('width') || 1280), height = Number(url.searchParams.get('height') || 800);
      if (width < 1080 || width > 1920 || height < 680 || height > 1200 || !Number.isFinite(width + height)) throw new Error('Invalid size');
      window.setContentSize(width, height);
      await new Promise(resolve => setTimeout(resolve, 250));
      if (url.pathname === '/size') { response.end(JSON.stringify(window.getContentSize())); return; }
      if (url.pathname !== '/capture') { response.statusCode = 404; response.end(); return; }
      const screenshot = await window.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true });
      response.setHeader('Content-Type', 'image/png'); response.end(screenshot.toPNG());
    } catch (error) { response.statusCode = 500; response.end(String(error)); }
  });
  server.listen(Number(process.env.PHOTO_QA_HTTP_PORT || 9230), '127.0.0.1');
  app.on('will-quit', () => server.close());
  console.log(`Isolated UI fixture: ${fixture}`);
})().catch(error => { console.error(error); app.exit(1); });
