// Beads Board: a standalone desktop window for beads-ui (bdui), separate from
// any browser. On launch it registers your beads workspaces with the bdui
// server (starting the server if needed), then opens the UI. The server keeps
// running after you quit; stop it with `bdui stop`.
const { app, BrowserWindow, Menu, dialog, shell } = require('electron');
const { execFile, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = process.env.BEADS_BOARD_PORT || '3000';
const URL = `http://127.0.0.1:${PORT}/`;
const BDUI = path.join(__dirname, 'node_modules', 'beads-ui', 'bin', 'bdui.js');
const HOME = os.homedir();
const CONFIG_PATH = path.join(HOME, '.config', 'beads-board', 'config.json');

/**
 * Config file (all keys optional):
 * {
 *   "scan": ["~/code"],                  // add every child folder that has a .beads/
 *   "workspaces": ["~/notes/planning"]   // add these folders directly
 * }
 */
function readConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    return {
      scan: Array.isArray(raw.scan) ? raw.scan : [],
      workspaces: Array.isArray(raw.workspaces) ? raw.workspaces : [],
    };
  } catch {
    return { scan: [], workspaces: [] };
  }
}

function writeConfig(cfg) {
  fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2) + '\n');
}

const expand = (p) => (p.startsWith('~') ? path.join(HOME, p.slice(1)) : path.resolve(p));
const hasBeads = (d) => fs.existsSync(path.join(d, '.beads'));

function workspaces() {
  const cfg = readConfig();
  const out = new Set();
  for (const root of cfg.scan.map(expand)) {
    let names = [];
    try {
      names = fs.readdirSync(root);
    } catch {
      continue;
    }
    for (const n of names) {
      const d = path.join(root, n);
      if (hasBeads(d)) out.add(d);
    }
    if (hasBeads(root)) out.add(root);
  }
  for (const d of cfg.workspaces.map(expand)) {
    if (hasBeads(d)) out.add(d);
  }
  return [...out];
}

// GUI apps on macOS start with a bare PATH. Ask the user's login shell for
// theirs so `bd` is found wherever it was installed (Homebrew, ~/go/bin, ...).
function loginShellPath() {
  const shellBin = process.env.SHELL || '/bin/zsh';
  try {
    const out = execFileSync(shellBin, ['-ilc', 'echo "__BB__${PATH}__BB__"'], {
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const m = /__BB__(.*)__BB__/.exec(out);
    if (m) return m[1];
  } catch {}
  return '';
}

const PATH = [loginShellPath(), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin', process.env.PATH || '']
  .filter(Boolean)
  .join(':');

function findBd() {
  if (process.env.BD_BIN) return process.env.BD_BIN;
  for (const dir of PATH.split(':')) {
    const p = path.join(dir, 'bd');
    try {
      fs.accessSync(p, fs.constants.X_OK);
      return p;
    } catch {}
  }
  return '';
}

const BD_BIN = findBd();
const ENV = {
  ...process.env,
  ELECTRON_RUN_AS_NODE: '1', // run bdui with Electron's bundled Node
  BD_BIN,
  PATH,
  PORT,
};

function bduiStart(cwd) {
  return new Promise((resolve) => {
    execFile(process.execPath, [BDUI, 'start'], { cwd, env: ENV, timeout: 20000 }, (err, out, errOut) => {
      console.log(`[${cwd}]`, (out || '').trim(), (errOut || '').trim(), err ? err.message : '');
      resolve();
    });
  });
}

async function registerAll() {
  // Sequential: the first call may start the server, the rest register with it.
  for (const dir of workspaces()) await bduiStart(dir);
}

async function waitForServer(ms = 15000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(URL)).ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

function messagePage(html) {
  return `data:text/html;charset=utf-8,${encodeURIComponent(
    `<body style="font:14px -apple-system,system-ui;color:#c9d1d9;background:#0d1117;padding:2em;line-height:1.5">${html}</body>`
  )}`;
}

async function loadBoard(win) {
  if (!BD_BIN) {
    win.loadURL(messagePage(`<h2>bd not found</h2><p>Install <a href="https://github.com/steveyegge/beads" style="color:#4493f8">beads</a> so <code>bd</code> is on your shell's PATH, or set <code>BD_BIN</code>, then reopen Beads Board.</p>`));
    return;
  }
  const dirs = workspaces();
  if (dirs.length === 0) {
    win.loadURL(messagePage(`<h2>No beads workspaces yet</h2><p>Use <b>File &gt; Add Workspace…</b> to pick a folder that has a <code>.beads/</code> directory, or <b>File &gt; Add Folder to Scan…</b> to add every project under a folder.</p><p>Settings live in <code>${CONFIG_PATH}</code>.</p>`));
    return;
  }
  win.loadURL(messagePage('Starting bdui…'));
  await registerAll();
  if (await waitForServer()) {
    win.loadURL(URL);
  } else {
    win.loadURL(messagePage(`bdui did not come up on ${URL}. Run <code>bdui start -d</code> in a workspace to debug.`));
  }
}

async function createWindow() {
  const win = new BrowserWindow({ width: 1400, height: 900, title: 'Beads Board', backgroundColor: '#0d1117' });
  // Links out of the board open in the default browser, not in this window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
  await loadBoard(win);
}

async function addToConfig(key, title) {
  const res = await dialog.showOpenDialog({ title, properties: ['openDirectory'] });
  if (res.canceled || !res.filePaths[0]) return;
  const cfg = readConfig();
  const p = res.filePaths[0].replace(HOME, '~');
  if (!cfg[key].includes(p)) cfg[key].push(p);
  writeConfig(cfg);
  for (const w of BrowserWindow.getAllWindows()) await loadBoard(w);
}

function buildMenu() {
  const rescan = async () => {
    for (const w of BrowserWindow.getAllWindows()) await loadBoard(w);
  };
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'appMenu' },
      {
        label: 'File',
        submenu: [
          { label: 'Add Workspace…', click: () => addToConfig('workspaces', 'Choose a folder with a .beads/ directory') },
          { label: 'Add Folder to Scan…', click: () => addToConfig('scan', 'Choose a folder whose projects have .beads/ directories') },
          { label: 'Open Config File', click: () => { if (!fs.existsSync(CONFIG_PATH)) writeConfig(readConfig()); shell.openPath(CONFIG_PATH); } },
          { type: 'separator' },
          { role: 'close' },
        ],
      },
      { role: 'editMenu' },
      {
        label: 'View',
        submenu: [
          { role: 'reload' },
          { label: 'Rescan Workspaces', accelerator: 'CmdOrCtrl+Shift+R', click: rescan },
          { type: 'separator' },
          { role: 'resetZoom' },
          { role: 'zoomIn' },
          { role: 'zoomOut' },
          { type: 'separator' },
          { role: 'togglefullscreen' },
          { role: 'toggleDevTools' },
        ],
      },
      { role: 'windowMenu' },
    ])
  );
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  app.whenReady().then(() => {
    buildMenu();
    createWindow();
  });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
