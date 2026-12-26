// Wavly — Electron main process
const { app, BrowserWindow, ipcMain, dialog, session, shell, net } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFile } = require('child_process');

let win = null;
let dirty = false;
let pendingOpen = null;

const AUDIO_RE = /\.(wavly|mp3|wav|m4a|aac|flac|ogg|opus|webm|wma|aiff?)$/i;
function findFileArg(argv) {
  return (argv || []).slice(1).find(a => AUDIO_RE.test(a) && fs.existsSync(a)) || null;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    const f = findFileArg(argv);
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
      if (f) win.webContents.send('open-path', f);
    }
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1460,
    height: 920,
    minWidth: 1080,
    minHeight: 660,
    backgroundColor: '#080b0d',
    title: 'Wavly',
    icon: path.join(__dirname, 'src', 'assets', 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#080b0d', symbolColor: '#bfe9e3', height: 46 },
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false
    }
  });
  win.setMenuBarVisibility(false);
  win.removeMenu();
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
  win.once('ready-to-show', () => { win.show(); });
  win.webContents.on('did-finish-load', () => {
    const f = pendingOpen || findFileArg(process.argv);
    pendingOpen = null;
    if (f) win.webContents.send('open-path', f);
  });
  // Open external links in the default browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.on('close', (e) => {
    if (!dirty) return;
    const choice = dialog.showMessageBoxSync(win, {
      type: 'question', buttons: ['Save and close', 'Close without saving', 'Cancel'], defaultId: 0, cancelId: 2, noLink: true,
      title: 'Save your work?', message: 'Do you want to save this project before you close Wavly?',
      detail: 'Saving keeps every track and edit, so you can come back to it later.'
    });
    if (choice === 1) { clearAuto(); return; }
    e.preventDefault();
    if (choice === 0) win.webContents.send('save-and-quit');
  });
  win.on('closed', () => { win = null; });
}

app.whenReady().then(() => {
  // Allow microphone for voice-over recording
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(['media', 'audioCapture', 'mediaKeySystem', 'clipboard-sanitized-write'].includes(permission));
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => ['media', 'audioCapture'].includes(permission));
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('open-file', (e, p) => { e.preventDefault(); if (win) win.webContents.send('open-path', p); else pendingOpen = p; });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

// ---------- IPC ----------
const AUDIO_FILTER = { name: 'Audio', extensions: ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'webm', 'wma', 'aif', 'aiff'] };
const PROJECT_FILTER = { name: 'Wavly Project', extensions: ['wavly'] };

ipcMain.handle('dialog:open', async (_e, opts = {}) => {
  const filters = [];
  if (opts.project && opts.audio) filters.push({ name: 'Audio or Wavly Project', extensions: [...AUDIO_FILTER.extensions, 'wavly'] });
  if (opts.audio) filters.push(AUDIO_FILTER);
  if (opts.project) filters.push(PROJECT_FILTER);
  filters.push({ name: 'All files', extensions: ['*'] });
  const r = await dialog.showOpenDialog(win, {
    title: opts.title || 'Open',
    properties: ['openFile', ...(opts.multi ? ['multiSelections'] : [])],
    filters
  });
  if (r.canceled) return [];
  return r.filePaths.map(p => ({ path: p, name: path.basename(p) }));
});

ipcMain.handle('fs:read', async (_e, p) => {
  const buf = await fs.promises.readFile(p);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
});

ipcMain.handle('dialog:save', async (_e, opts = {}) => {
  const r = await dialog.showSaveDialog(win, {
    title: opts.title || 'Save',
    defaultPath: opts.defaultName || 'Untitled',
    filters: opts.filters || [{ name: 'All files', extensions: ['*'] }]
  });
  return r.canceled ? null : r.filePath;
});

ipcMain.handle('fs:write', async (_e, p, data) => {
  await fs.promises.writeFile(p, Buffer.from(data));
  return true;
});

ipcMain.handle('dialog:folder', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose a folder', properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle('path:join', (_e, ...parts) => path.join(...parts));

ipcMain.handle('app:version', () => app.getVersion());

ipcMain.handle('open-external', (_e, url) => { if (/^https?:/i.test(url)) shell.openExternal(url); });

ipcMain.on('set-dirty', (_e, d) => { dirty = !!d; });

// Windows built-in speech (SAPI) for spoken "5, 6, 7, 8" count-ins. Runs fully offline.
ipcMain.handle('tts', async (_e, words) => {
  if (process.platform !== 'win32' || !Array.isArray(words) || !words.length) return null;
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wavly-tts-'));
  const safe = words.map(w => String(w).replace(/[^a-zA-Z0-9 ,.!?'-]/g, '').slice(0, 40));
  const lines = [
    'Add-Type -AssemblyName System.Speech',
    '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    'try { $s.SelectVoiceByHints([System.Speech.Synthesis.VoiceGender]::Female) } catch {}',
    '$s.Rate = 1',
    '$s.Volume = 100'
  ];
  safe.forEach((w, i) => {
    const out = path.join(dir, `w${i}.wav`).replace(/'/g, "''");
    lines.push(`$s.SetOutputToWaveFile('${out}')`);
    lines.push(`$s.Speak('${w.replace(/'/g, "''")}')`);
  });
  lines.push('$s.SetOutputToNull()', '$s.Dispose()');
  const script = path.join(dir, 'tts.ps1');
  await fs.promises.writeFile(script, lines.join('\r\n'), 'utf8');
  await new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script],
      { windowsHide: true, timeout: 20000 }, () => resolve());
  });
  const results = [];
  for (let i = 0; i < safe.length; i++) {
    try {
      const b = await fs.promises.readFile(path.join(dir, `w${i}.wav`));
      results.push(new Uint8Array(b.buffer, b.byteOffset, b.byteLength));
    } catch { results.push(null); }
  }
  fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  return results.every(r => r) ? results : null;
});

// ---------- Background safety copy ----------
const autoPath = () => path.join(app.getPath('userData'), 'autosave.wavly');
function clearAuto() { try { fs.rmSync(autoPath(), { force: true }); } catch { /* nothing to clear */ } }
ipcMain.handle('autosave:write', async (_e, data) => { const t = autoPath() + '.tmp'; await fs.promises.writeFile(t, Buffer.from(data)); await fs.promises.rename(t, autoPath()); return true; });
ipcMain.handle('autosave:read', async (_e, full) => {
  try {
    const b = await fs.promises.readFile(autoPath());
    if (full) return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
    const meta = JSON.parse(b.subarray(10, 10 + b.readUInt32LE(6)).toString('utf8'));
    return { name: meta.state.name || 'your song' };
  } catch { return null; }
});
ipcMain.handle('autosave:clear', () => clearAuto());
ipcMain.on('quit-now', () => { dirty = false; if (win) win.close(); });

// ---------- Is there a newer version? (asks GitHub; sends nothing about the user) ----------
ipcMain.handle('update:check', async () => {
  try {
    const r = await net.fetch('https://api.github.com/repos/cogoods7-ctrl/wavly/releases/latest', { headers: { Accept: 'application/vnd.github+json' } });
    if (!r.ok) return null;
    const v = String((await r.json()).tag_name || '').replace(/^v/, ''), num = x => x.split('.').map(n => parseInt(n, 10) || 0), a = num(v), b = num(app.getVersion());
    for (let i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0) ? { version: v, url: 'https://github.com/cogoods7-ctrl/wavly/releases/latest/download/Wavly-Setup.exe' } : null;
  } catch { /* offline is fine */ }
  return null;
});
