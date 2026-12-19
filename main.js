const { app, BrowserWindow, Menu, dialog, ipcMain, clipboard, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const iconv = require('iconv-lite');

let win, ready = false, pending = [], manualCheck = false, checkUpdates = () => {};
const sessionFile = () => path.join(app.getPath('userData'), 'session.json');

// ---------- Encoding ----------
const ENCODINGS = [['utf8', 'UTF-8'], ['utf8bom', 'UTF-8 with BOM'], ['utf16le', 'UTF-16 LE'], ['utf16be', 'UTF-16 BE'],
  ['win1252', 'Windows-1252 (Western)'], ['win1250', 'Windows-1250 (Central Europe)'], ['win1251', 'Windows-1251 (Cyrillic)'],
  ['win1256', 'Windows-1256 (Arabic)'], ['gbk', 'GBK (Chinese)'], ['shift_jis', 'Shift_JIS (Japanese)'], ['euc_kr', 'EUC-KR (Korean)']];
const CODEC = { utf8: 'utf8', utf8bom: 'utf8', utf16le: 'utf-16le', utf16be: 'utf-16be', win1252: 'win1252',
  win1250: 'win1250', win1251: 'win1251', win1256: 'win1256', gbk: 'gbk', shift_jis: 'shift_jis', euc_kr: 'euc-kr' };
const BOM = { utf8bom: [0xEF, 0xBB, 0xBF], utf16le: [0xFF, 0xFE], utf16be: [0xFE, 0xFF] };

function decode(buf, enc) {
  if (!enc) {
    if (buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) enc = 'utf8bom';
    else if (buf[0] === 0xFF && buf[1] === 0xFE) enc = 'utf16le';
    else if (buf[0] === 0xFE && buf[1] === 0xFF) enc = 'utf16be';
    else {
      if (buf.includes(0)) throw new Error('Eta binary file, text file na.');
      try { new TextDecoder('utf-8', { fatal: true }).decode(buf); enc = 'utf8'; } catch { enc = 'win1252'; }
    }
  }
  const b = BOM[enc], skip = b && buf.subarray(0, b.length).equals(Buffer.from(b)) ? b.length : 0;
  return { encoding: enc, text: iconv.decode(buf.subarray(skip), CODEC[enc]) };
}
function encode(text, enc) {
  const body = iconv.encode(text, CODEC[enc]);
  return BOM[enc] ? Buffer.concat([Buffer.from(BOM[enc]), body]) : body;
}
function read(file, enc) {
  try {
    if (fs.statSync(file).size > 100 * 1024 * 1024) throw new Error('File ta 100 MB er cheye boro.');
    return { file, ...decode(fs.readFileSync(file), enc) };
  } catch (e) {
    dialog.showErrorBox('File khola gelo na', `${file}\n${e.message}`);
    return null;
  }
}

// ---------- Opening files (double-click, drag & drop, Open) ----------
function openPaths(paths) {
  const files = paths.filter(p => { try { return fs.statSync(p).isFile(); } catch { return false; } })
    .map(f => read(f)).filter(Boolean);
  if (!files.length) return;
  if (ready) {
    win.webContents.send('openFiles', files);
    if (win.isMinimized()) win.restore();
    win.focus();
  } else pending.push(...files);
}
const argFiles = argv => argv.slice(app.isPackaged ? 1 : 2).filter(a => !a.startsWith('--'));
ipcMain.handle('pendingFiles', () => { ready = true; const f = pending; pending = []; return f; });
ipcMain.on('openPaths', (_e, paths) => openPaths(paths));

ipcMain.handle('open', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] });
  return r.filePaths.map(f => read(f)).filter(Boolean);
});
ipcMain.handle('reread', async (_e, file, enc, isDirty) => {
  if (isDirty && (await dialog.showMessageBox(win, { type: 'warning', message: 'Unsaved poriborton harabe.',
    detail: 'Encoding bodle abar khulle ekhon er poriborton gulo chole jabe.', buttons: ['Abar kholo', 'Cancel'],
    defaultId: 1, cancelId: 1 })).response !== 0) return null;
  return read(file, enc);
});
ipcMain.handle('save', async (_e, file, text, name, enc = 'utf8') => {
  if (!file) {
    const r = await dialog.showSaveDialog(win, { defaultPath: name });
    if (r.canceled) return null;
    file = r.filePath;
  }
  try {
    const body = encode(text, enc);
    if (!enc.startsWith('utf') && iconv.decode(body, CODEC[enc]) !== text) {
      const r = await dialog.showMessageBox(win, { type: 'warning', message: 'Kichu character ei encoding e save hobe na.',
        detail: 'Oigulo "?" hoye jabe. Tobuo save korben? (UTF-8 e save korle sob character thik thakbe.)',
        buttons: ['Save koro', 'Cancel'], defaultId: 1, cancelId: 1 });
      if (r.response !== 0) return null;
    }
    fs.writeFileSync(file, body);
    return file;
  } catch (e) { dialog.showErrorBox('Save hoyni', e.message); return null; }
});
ipcMain.handle('confirmClose', async (_e, name) => (await dialog.showMessageBox(win, {
  type: 'warning', message: `"${name}" save kora hoyni. Bondho korben?`,
  buttons: ['Bondho koro', 'Cancel'], defaultId: 1, cancelId: 1
})).response === 0);
ipcMain.handle('rename', (_e, file, newName) => {
  if (/[\\/:*?"<>|]/.test(newName) || /[. ]$/.test(newName)) {
    dialog.showErrorBox('Naam thik nei', 'Naam e \\ / : * ? " < > | thakte pare na, ar . ba space diye sesh hobe na.');
    return null;
  }
  const target = path.join(path.dirname(file), newName);
  if (target.toLowerCase() !== file.toLowerCase() && fs.existsSync(target)) {
    dialog.showErrorBox('Rename hoyni', `"${newName}" naam e file age thekei ache.`);
    return null;
  }
  try { fs.renameSync(file, target); return target; }
  catch (e) { dialog.showErrorBox('Rename hoyni', e.message); return null; }
});
ipcMain.handle('tabMenu', (_e, file, isSplit, pinned) => new Promise(resolve => {
  const pick = id => () => resolve(id);
  Menu.buildFromTemplate([
    { label: 'Rename', click: pick('rename') },
    { label: pinned ? 'Unpin Tab' : 'Pin Tab', click: pick('pin') },
    { label: 'Close', click: pick('close') },
    { label: 'Close Others', click: pick('others') },
    { type: 'separator' },
    { label: 'Compare With...', click: pick('compare') },
    { type: 'separator' },
    { label: 'Split Right', click: pick('splitcols') },
    { label: 'Split Down', click: pick('splitrows') },
    ...(isSplit ? [{ label: 'Single View', click: pick('single') }] : []),
    { type: 'separator' },
    { label: 'Copy Path', enabled: !!file, click: () => { clipboard.writeText(file); resolve(null); } },
    { label: 'Show in Folder', enabled: !!file, click: () => { shell.showItemInFolder(file); resolve(null); } }
  ]).popup({ window: win, callback: () => setTimeout(() => resolve(null), 100) });
}));
ipcMain.handle('exportText', async (_e, text, defaultName) => {
  const r = await dialog.showSaveDialog(win, { title: 'Export', defaultPath: defaultName });
  if (r.canceled) return false;
  try { fs.writeFileSync(r.filePath, text, 'utf8'); return true; }
  catch (e) { dialog.showErrorBox('Export hoyni', e.message); return false; }
});
ipcMain.handle('importSession', async () => {
  const r = await dialog.showOpenDialog(win, { filters: [{ name: 'Kolom backup', extensions: ['json'] }], properties: ['openFile'] });
  if (r.canceled || !r.filePaths[0]) return null;
  try {
    const d = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8').replace(/^\uFEFF/, ''));
    if (d?.app !== 'kolom' || !Array.isArray(d.tabs) || d.tabs.some(t => typeof t.text !== 'string')) throw new Error('Eta Kolom er backup file na.');
    return d;
  } catch (e) { dialog.showErrorBox('Import hoyni', e.message); return null; }
});
ipcMain.on('loadSession', e => {
  try { e.returnValue = JSON.parse(fs.readFileSync(sessionFile(), 'utf8')); }
  catch { e.returnValue = null; }
});
ipcMain.on('saveSession', (e, data) => {
  try { fs.writeFileSync(sessionFile(), JSON.stringify(data)); } catch (err) { console.error(err); }
  e.returnValue = true;
});

// ---------- Auto-update ----------
function setupUpdater() {
  let au;
  try { au = require('electron-updater').autoUpdater; } catch { return; }
  const info = (message, detail) => dialog.showMessageBox(win, { type: 'info', message, detail });
  au.on('update-available', i => { if (manualCheck) { manualCheck = false; info(`Notun version ${i.version} paoa geche.`, 'Background e download hocche. Sesh hole jiggesh korbo.'); } });
  au.on('update-not-available', () => { if (manualCheck) { manualCheck = false; info('Apni latest version e achen.'); } });
  au.on('update-downloaded', i => dialog.showMessageBox(win, { type: 'info', message: `Kolom ${i.version} download hoyeche.`,
    detail: 'Ekhon restart kore update korben?', buttons: ['Restart now', 'Pore'], defaultId: 0, cancelId: 1 })
    .then(r => { if (r.response === 0) au.quitAndInstall(); }));
  au.on('error', e => { console.error('update:', e); if (manualCheck) { manualCheck = false; dialog.showErrorBox('Update check hoyni', String(e.message || e)); } });
  checkUpdates = manual => { manualCheck = manual; au.checkForUpdates().catch(() => {}); };
  if (app.isPackaged) checkUpdates(false);
}

// ---------- Window & menu ----------
function start() {
  win = new BrowserWindow({ width: 1200, height: 800, backgroundColor: '#1d2230', icon: path.join(__dirname, 'icon.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.js') } });
  const item = (label, accelerator, cmd) => ({ label, accelerator, click: () => win.webContents.send('cmd', cmd) });
  const enc = prefix => ENCODINGS.map(([k, l]) => item(l, undefined, `enc:${prefix}:${k}`));
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'File', submenu: [item('New', 'Ctrl+N', 'new'), item('Open', 'Ctrl+O', 'open'),
      item('Save', 'Ctrl+S', 'save'), item('Save As', 'Ctrl+Shift+S', 'saveAs'),
      item('Close Tab', 'Ctrl+W', 'close'), item('Rename File', 'Ctrl+Alt+R', 'rename'),
      { type: 'separator' }, item('Settings...', 'Ctrl+,', 'settings'), { type: 'separator' }, { role: 'quit' }] },
    { label: 'Edit', submenu: [{ role: 'cut' }, { role: 'copy' }, { role: 'paste' },
      item('Find', 'Ctrl+F', 'actions.find'), item('Replace', 'Ctrl+H', 'editor.action.startFindReplaceAction')] },
    { label: 'Import / Export', submenu: [
      item('Import Files...', undefined, 'import:files'),
      item('Import Backup (all tabs)...', undefined, 'import:session'),
      { type: 'separator' },
      item('Export Current Tab As...', undefined, 'export:file'),
      item('Export Backup (all tabs)...', undefined, 'export:session')] },
    { label: 'Encoding', submenu: [{ label: 'Reopen With Encoding', submenu: enc('open') },
      { label: 'Save With Encoding', submenu: enc('save') }] },
    { label: 'Tabs', submenu: [item('Next Tab', 'Ctrl+PageDown', 'next'), item('Previous Tab', 'Ctrl+PageUp', 'prev'),
      { ...item('Next Tab (Ctrl+Tab)', 'Ctrl+Tab', 'next'), visible: false },
      { ...item('Previous Tab (Ctrl+Shift+Tab)', 'Ctrl+Shift+Tab', 'prev'), visible: false },
      item('Reopen Closed Tab', 'Ctrl+Shift+T', 'reopen'),
      { type: 'separator' },
      item('Pin / Unpin Tab', 'Ctrl+Alt+P', 'pin'), item('Compare Tab With...', 'Ctrl+Alt+D', 'compare')] },
    { label: 'View', submenu: [item('Command Palette', 'Ctrl+Shift+P', 'editor.action.quickCommand'),
      item('Word Wrap', 'Alt+Z', 'wrap'), item('Minimap', undefined, 'minimap'),
      item('Line Ending (CRLF/LF)', undefined, 'eol'),
      { type: 'separator' },
      item('Split Right', 'Alt+Shift+2', 'split:cols'), item('Split Down', 'Alt+Shift+8', 'split:rows'),
      item('Single View', 'Alt+Shift+1', 'split:none'),
      item('Show File in Left Pane', 'Ctrl+Alt+Left', 'pane:left'), item('Show File in Right Pane', 'Ctrl+Alt+Right', 'pane:right'),
      { type: 'separator' },
      item('Zoom In', 'Ctrl+=', 'zoom:in'), { ...item('Zoom In (Plus)', 'Ctrl+Plus', 'zoom:in'), visible: false },
      { ...item('Zoom In (Numpad)', 'Ctrl+numadd', 'zoom:in'), visible: false },
      item('Zoom Out', 'Ctrl+-', 'zoom:out'), { ...item('Zoom Out (Numpad)', 'Ctrl+numsub', 'zoom:out'), visible: false },
      item('Reset Zoom', 'Ctrl+0', 'zoom:reset'),
      { type: 'separator' },
      item('Dark Theme', undefined, 'theme:dark'), item('Light Theme', undefined, 'theme:light')] },
    { label: 'Help', submenu: [
      { label: 'Check for Updates...', click: () => app.isPackaged ? checkUpdates(true)
        : dialog.showMessageBox(win, { type: 'info', message: 'Update check shudhu install kora Kolom app e kaj kore.' }) },
      { label: 'About Kolom', click: () => dialog.showMessageBox(win, { type: 'info', title: 'About Kolom',
        message: `Kolom ${app.getVersion()}`, detail: 'Handcrafted with ❤️ by Md Jahid Hasan Emon' }) }] }
  ]));
  win.loadFile('index.html');
  setupUpdater();
  openPaths(argFiles(process.argv));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_e, argv) => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
    openPaths(argFiles(argv));
  });
  app.whenReady().then(start);
}
app.on('window-all-closed', () => app.quit());
