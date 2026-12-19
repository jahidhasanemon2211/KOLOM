require.config({ paths: { vs: 'node_modules/monaco-editor/min/vs' } });
require(['vs/editor/editor.main'], () => {
  const $ = id => document.getElementById(id);
  const { KeyMod: M, KeyCode: K, KeyMod: { chord } } = monaco;
  const C = M.CtrlCmd, S = M.Shift;

  // ---------- Theme ----------
  const findColors = (cur, curB, oth, othB, ruler) => ({
    'editor.findMatchBackground': cur, 'editor.findMatchBorder': curB,
    'editor.findMatchHighlightBackground': oth, 'editor.findMatchHighlightBorder': othB,
    'editorOverviewRuler.findMatchForeground': ruler, 'minimap.findMatchHighlight': ruler
  });
  monaco.editor.defineTheme('kolom-dark', { base: 'vs-dark', inherit: true, rules: [],
    colors: { ...findColors('#e8590c', '#ffffff', '#a67c00', '#ffd43b', '#ffd43b'),
      'editor.background': '#1d2230', 'editorGutter.background': '#1d2230', 'minimap.background': '#1d2230',
      'editor.lineHighlightBackground': '#252b3d', 'editorLineNumber.foreground': '#5b6482',
      'editorLineNumber.activeForeground': '#c9d1e3' } });
  monaco.editor.defineTheme('kolom-light', { base: 'vs', inherit: true, rules: [],
    colors: findColors('#ff922b', '#000000', '#ffe066', '#f08c00', '#f08c00') });
  const CLOSE = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  const PIN = '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><path d="M14 3l7 7-2 1-3-1-4 4 1 4-2 2-4-4-5 5-1-1 5-5-4-4 2-2 4 1 4-4-1-3z"/></svg>';
  const FONT = "'Cascadia Code', Consolas, 'Courier New', monospace";
  const ENC = { utf8: 'UTF-8', utf8bom: 'UTF-8 BOM', utf16le: 'UTF-16 LE', utf16be: 'UTF-16 BE', win1252: 'Windows-1252',
    win1250: 'Windows-1250', win1251: 'Windows-1251', win1256: 'Windows-1256', gbk: 'GBK', shift_jis: 'Shift_JIS', euc_kr: 'EUC-KR' };

  // ---------- Settings ----------
  const DEFAULTS = { fontSize: 14, tabSize: 4, insertSpaces: true, wordWrap: false, minimap: true, theme: 'dark' };
  let settings = { ...DEFAULTS };
  try {
    const raw = localStorage.getItem('kolom-settings');
    if (raw) settings = { ...DEFAULTS, ...JSON.parse(raw) };
    else {
      const f = +localStorage.getItem('kolom-font');
      if (f) settings.fontSize = f;
      if (localStorage.getItem('kolom-theme') === 'light') settings.theme = 'light';
    }
  } catch {}
  settings.fontSize = Math.min(40, Math.max(8, +settings.fontSize || 14));
  settings.tabSize = Math.min(8, Math.max(1, +settings.tabSize || 4));
  settings.theme = settings.theme === 'light' ? 'light' : 'dark';
  function applySettings() {
    document.documentElement.dataset.theme = settings.theme;
    monaco.editor.setTheme('kolom-' + settings.theme);
    $('theme').setAttribute('aria-checked', settings.theme === 'dark');
    const o = { fontSize: settings.fontSize, wordWrap: settings.wordWrap ? 'on' : 'off', minimap: { enabled: settings.minimap } };
    panes.forEach(p => p.ed.updateOptions(o));
    diff?.updateOptions({ fontSize: settings.fontSize, wordWrap: o.wordWrap });
    tabs.forEach(t => t.model.updateOptions({ tabSize: settings.tabSize, insertSpaces: settings.insertSpaces }));
    try { localStorage.setItem('kolom-settings', JSON.stringify(settings)); } catch {}
  }
  const setTheme = n => { settings.theme = n; applySettings(); };
  $('theme').onclick = () => setTheme(settings.theme === 'dark' ? 'light' : 'dark');

  // ---------- Sublime shortcuts ----------
  monaco.editor.addKeybindingRules([
    [C | S | K.KeyD, 'editor.action.copyLinesDownAction'],
    [C | S | K.UpArrow, 'editor.action.moveLinesUpAction'],
    [C | S | K.DownArrow, 'editor.action.moveLinesDownAction'],
    [C | S | K.KeyL, 'editor.action.insertCursorAtEndOfEachLineSelected'],
    [C | K.KeyJ, 'editor.action.joinLines'],
    [C | K.KeyM, 'editor.action.jumpToBracket'],
    [C | S | K.KeyM, 'editor.action.selectToBracket'],
    [C | S | K.Space, 'editor.action.smartSelect.expand'],
    [C | S | K.Slash, 'editor.action.blockComment'],
    [C | K.KeyR, 'editor.action.quickOutline'],
    [K.F9, 'editor.action.sortLinesAscending'],
    [chord(C | K.KeyK, C | K.KeyU), 'editor.action.transformToUppercase'],
    [chord(C | K.KeyK, C | K.KeyL), 'editor.action.transformToLowercase']
  ].map(([keybinding, command]) => ({ keybinding, command, when: 'editorTextFocus' })));

  // ---------- State ----------
  const closed = [], panes = [];
  let tabs = [], active = null, untitled = 0, diff = null, diffTabs = [], drag = null;
  function zoom(d) {
    settings.fontSize = d === 0 ? 14 : Math.min(40, Math.max(8, settings.fontSize + d));
    applySettings();
  }
  $('editor').addEventListener('wheel', e => {
    if (!e.ctrlKey) return;
    e.preventDefault(); e.stopPropagation();
    zoom(e.deltaY < 0 ? 1 : -1);
  }, { passive: false, capture: true });
  let layout = 'cols', fp, editor, renaming = null, timer;

  const name = t => t.file ? t.file.split(/[\\/]/).pop() : t.title;
  const dirty = t => t.model.getAlternativeVersionId() !== t.saved;
  const text = t => t.model.getValue();

  // ---------- Panes (split view) ----------
  function makePane() {
    const el = document.createElement('div');
    el.className = 'pane';
    $('editor').append(el);
    const p = { el, tab: null, ed: monaco.editor.create(el, {
      automaticLayout: true, model: null, fontSize: settings.fontSize, fontFamily: FONT, padding: { top: 10 },
      smoothScrolling: true, cursorBlinking: 'smooth', cursorSmoothCaretAnimation: 'on', scrollBeyondLastLine: false,
      dropIntoEditor: { enabled: false }, wordWrap: settings.wordWrap ? 'on' : 'off', minimap: { enabled: settings.minimap } }) };
    p.ed.onDidFocusEditorText(() => focusPane(p));
    p.ed.onDidChangeCursorSelection(() => { if (p === fp) updateStatus(); });
    panes.push(p);
    return p;
  }
  function focusPane(p) { fp = p; editor = p.ed; active = p.tab; render(); }
  function split(mode) {
    if (mode === 'none') {
      if (panes.length > 1) {
        const gone = panes.find(p => p !== fp);
        panes.splice(panes.indexOf(gone), 1);
        gone.ed.dispose(); gone.el.remove();
        focusPane(fp); fp.ed.focus(); later();
      }
      return;
    }
    layout = mode;
    $('editor').className = mode;
    if (panes.length === 1) {
      if (fp.tab) fp.tab.view = fp.ed.saveViewState();
      show(fp.tab, makePane());
    }
    later();
  }

  // ---------- Tabs ----------
  function add({ file = null, text: value = '', title, unsaved = false, encoding = 'utf8', pinned = false }) {
    const old = file && tabs.find(t => t.file === file);
    if (old) return show(old);
    const uri = monaco.Uri.file(file || `/untitled/${Date.now()}-${++untitled}`);
    const model = monaco.editor.createModel(value, undefined, uri);
    const t = { file, model, encoding, pinned, title: title || `new ${untitled}` };
    model.updateOptions({ tabSize: settings.tabSize, insertSpaces: settings.insertSpaces });
    t.saved = unsaved ? -1 : model.getAlternativeVersionId();
    model.onDidChangeContent(() => { render(); later(); });
    tabs.push(t);
    if (!file && title) setLang(t, title);
    show(t);
    return t;
  }
  function show(t, p = fp) {
    closeDiff();
    if (p.tab) p.tab.view = p.ed.saveViewState();
    p.tab = t;
    p.ed.setModel(t.model);
    if (t.view) p.ed.restoreViewState(t.view);
    focusPane(p); p.ed.focus(); later();
  }
  function render() {
    if (renaming && $('tabs').querySelector('input')) return;
    $('tabs').replaceChildren(...tabs.map(t => {
      const el = document.createElement('div');
      el.className = 'tab' + (t === active ? ' on' : panes.some(p => p.tab === t) ? ' alt' : '');
      if (t === renaming) {
        const i = document.createElement('input');
        i.value = name(t);
        i.onkeydown = e => {
          if (e.key === 'Enter') finishRename(t, i.value);
          else if (e.key === 'Escape') finishRename(t, null);
        };
        i.onblur = () => finishRename(t, i.value);
        el.append(i);
        return el;
      }
      if (dirty(t)) { const d = document.createElement('span'); d.className = 'dot'; el.append(d); }
      const lb = document.createElement('span');
      if (t.pinned) { el.classList.add('pinned'); const pn = document.createElement('span'); pn.className = 'pin'; pn.innerHTML = PIN; el.append(pn); }
      lb.className = 'label'; lb.textContent = name(t); lb.title = t.file || name(t);
      el.append(lb);
      el.draggable = true;
      el.ondragstart = e => { drag = t; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('application/x-kolom-tab', '1'); };
      el.ondragover = e => { if (drag) e.preventDefault(); };
      el.ondrop = e => {
        if (!drag || drag === t) return;
        e.preventDefault();
        const to = tabs.indexOf(t);
        tabs.splice(tabs.indexOf(drag), 1);
        tabs.splice(to, 0, drag);
        drag = null; groupPins(); render(); later();
      };
      el.ondragend = () => { drag = null; };
      el.onclick = () => show(t);
      el.oncontextmenu = async e => {
        e.preventDefault();
        const a = await api.tabMenu(t.file, panes.length > 1, !!t.pinned);
        if (a === 'rename') startRename(t);
        else if (a === 'pin') togglePin(t);
        else if (a === 'compare') pickCompare(t);
        else if (a === 'close') close(t);
        else if (a === 'splitcols' || a === 'splitrows') {
          if (panes.length === 1) show(t);
          split(a === 'splitcols' ? 'cols' : 'rows');
          show(t, panes[1]);
        }
        else if (a === 'single') split('none');
        else if (a === 'others') for (const o of tabs.filter(x => x !== t && !x.pinned)) await close(o);
      };
      if (!t.pinned) {
        const x = document.createElement('button');
        x.className = 'x'; x.innerHTML = CLOSE; x.title = 'Close';
        x.onclick = e => { e.stopPropagation(); close(t); };
        el.append(x);
      }
      return el;
    }));
    $('tabs').querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    updateStatus(); arrows();
  }
  function groupPins() { tabs = [...tabs.filter(t => t.pinned), ...tabs.filter(t => !t.pinned)]; }
  function togglePin(t) { if (!t) return; t.pinned = !t.pinned; groupPins(); render(); later(); }
  function arrows() {
    const t = $('tabs');
    $('tabL').disabled = t.scrollLeft <= 0;
    $('tabR').disabled = t.scrollLeft + t.clientWidth >= t.scrollWidth - 1;
  }
  function updateStatus() {
    if (!active) return;
    const pos = fp.ed.getPosition(), sel = fp.ed.getSelection();
    const n = sel ? active.model.getValueLengthInRange(sel) : 0;
    $('path').textContent = $('path').title = active.file || 'Save kora hoyni';
    $('pos').textContent = pos ? `Ln ${pos.lineNumber}, Col ${pos.column}` + (n ? ` (${n} selected)` : '') : '';
    const l = active.model.getLanguageId();
    $('lang').textContent = l === 'plaintext' ? 'Plain Text' : l;
    $('eol').textContent = active.model.getEOL() === '\n' ? 'LF' : 'CRLF';
    $('enc').textContent = ENC[active.encoding] || 'UTF-8';
  }

  // ---------- Rename ----------
  function setLang(t, nm) {
    const ext = '.' + nm.split('.').pop().toLowerCase();
    const lang = nm.includes('.') && monaco.languages.getLanguages().find(l => l.extensions?.includes(ext));
    monaco.editor.setModelLanguage(t.model, lang ? lang.id : 'plaintext');
  }
  function startRename(t) {
    if (!t) return;
    renaming = null; render();
    renaming = t; render();
    const i = $('tabs').querySelector('input');
    if (!i) return;
    i.focus();
    const dot = i.value.lastIndexOf('.');
    i.setSelectionRange(0, dot > 0 ? dot : i.value.length);
  }
  async function finishRename(t, value) {
    if (renaming !== t) return;
    renaming = null;
    const v = (value ?? '').trim();
    if (v && v !== name(t)) {
      if (t.file) {
        const f = await api.rename(t.file, v);
        if (f) t.file = f;
      } else t.title = v;
      setLang(t, v);
      later();
    }
    render();
    editor.focus();
  }

  // ---------- Save / close ----------
  async function save(t, as) {
    const version = t.model.getAlternativeVersionId();
    const file = await api.save(as ? null : t.file, text(t), name(t), t.encoding);
    if (!file) return;
    t.file = file; t.saved = version;
    setLang(t, file.split(/[\\/]/).pop());
    render(); later();
  }
  async function close(t) {
    if (dirty(t) && !(await api.confirmClose(name(t)))) return;
    const i = tabs.indexOf(t);
    if (i < 0) return;
    tabs.splice(i, 1);
    closed.push({ file: t.file, title: t.title, text: text(t), unsaved: dirty(t), encoding: t.encoding, pinned: t.pinned });
    const fb = tabs[Math.max(0, i - 1)];
    panes.forEach(p => {
      if (p.tab !== t) return;
      p.tab = null;
      p.ed.setModel(fb ? fb.model : null);
      if (fb) { p.tab = fb; if (fb.view) p.ed.restoreViewState(fb.view); }
    });
    if (diffTabs.includes(t)) closeDiff();
    t.model.dispose();
    if (!tabs.length) add({});
    else { active = fp.tab; render(); later(); }
  }

  // ---------- Modal, settings, compare ----------
  function openModal(title, build) {
    const card = $('card'), h = document.createElement('h3');
    h.textContent = title;
    card.replaceChildren(h);
    build(card);
    $('modal').hidden = false;
  }
  function closeModal() { $('modal').hidden = true; editor.focus(); }
  $('modal').onmousedown = e => { if (e.target === $('modal')) closeModal(); };
  const button = (label, fn) => { const b = document.createElement('button'); b.className = 'btn'; b.textContent = label; b.onclick = fn; return b; };
  function row(label, input) {
    const r = document.createElement('label'), s = document.createElement('span');
    r.className = 'row'; s.textContent = label; r.append(s, input);
    return r;
  }
  function openSettings() {
    openModal('Settings', c => {
      const num = (key, min, max) => {
        const i = document.createElement('input');
        i.type = 'number'; i.min = min; i.max = max; i.value = settings[key];
        i.onchange = () => { settings[key] = Math.min(max, Math.max(min, +i.value || DEFAULTS[key])); i.value = settings[key]; applySettings(); };
        return i;
      };
      const check = key => {
        const i = document.createElement('input');
        i.type = 'checkbox'; i.checked = settings[key];
        i.onchange = () => { settings[key] = i.checked; applySettings(); };
        return i;
      };
      const select = (key, opts) => {
        const s = document.createElement('select');
        opts.forEach(([v, l]) => s.add(new Option(l, v)));
        s.value = String(settings[key]);
        s.onchange = () => { settings[key] = typeof DEFAULTS[key] === 'number' ? +s.value : s.value; applySettings(); };
        return s;
      };
      c.append(row('Theme', select('theme', [['dark', 'Dark'], ['light', 'Light']])),
        row('Font size', num('fontSize', 8, 40)),
        row('Tab size', select('tabSize', [[2, '2'], [4, '4'], [8, '8']])),
        row('Spaces diye indent', check('insertSpaces')),
        row('Word wrap', check('wordWrap')),
        row('Minimap', check('minimap')));
      const a = document.createElement('div');
      a.className = 'actions';
      a.append(button('Reset', () => { settings = { ...DEFAULTS }; applySettings(); openSettings(); }), button('Done', closeModal));
      c.append(a);
    });
  }
  function pickCompare(a) {
    if (!a) return;
    const others = tabs.filter(t => t !== a);
    openModal(others.length ? `Compare "${name(a)}" with...` : 'Compare', c => {
      if (!others.length) {
        const p = document.createElement('p');
        p.textContent = 'Compare korar jonno aro ekta tab khulun.';
        c.append(p, button('OK', closeModal));
        return;
      }
      const list = document.createElement('div');
      list.className = 'list';
      others.forEach(o => {
        const b = document.createElement('button');
        b.textContent = name(o);
        b.onclick = () => { closeModal(); startDiff(a, o); };
        list.append(b);
      });
      c.append(list);
    });
  }
  function startDiff(a, b) {
    closeDiff();
    $('diffTitle').textContent = `${name(a)}  ⟷  ${name(b)}`;
    $('diffInline').checked = false;
    $('diff').hidden = false;
    diff = monaco.editor.createDiffEditor($('diffEd'), { automaticLayout: true, originalEditable: false, renderSideBySide: true,
      fontSize: settings.fontSize, fontFamily: FONT, wordWrap: settings.wordWrap ? 'on' : 'off',
      minimap: { enabled: false }, scrollBeyondLastLine: false });
    diff.setModel({ original: a.model, modified: b.model });
    diffTabs = [a, b];
  }
  function closeDiff() {
    if (!diff) return;
    diff.setModel(null); diff.dispose();
    diff = null; diffTabs = [];
    $('diff').hidden = true;
    editor?.focus();
  }
  $('diffClose').onclick = closeDiff;
  $('diffNext').onclick = () => diff?.goToDiff('next');
  $('diffPrev').onclick = () => diff?.goToDiff('previous');
  $('diffInline').onchange = e => diff?.updateOptions({ renderSideBySide: !e.target.checked });
  window.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (!$('modal').hidden) closeModal(); else if (diff) closeDiff();
  });

  // ---------- Session ----------
  const persist = () => api.saveSession({
    tabs: tabs.map(t => ({ file: t.file, title: t.title, text: text(t), unsaved: dirty(t), encoding: t.encoding, pinned: t.pinned })),
    panes: panes.map(p => tabs.indexOf(p.tab)),
    focus: panes.indexOf(fp), layout
  });
  const later = () => { clearTimeout(timer); timer = setTimeout(persist, 800); };

  // ---------- Menu commands ----------
  api.onCmd(async c => {
    if (c === 'new') add({});
    else if (c === 'open') (await api.open()).forEach(add);
    else if (c === 'import:files') (await api.open()).forEach(add);
    else if (c === 'import:session') {
      const d = await api.importSession();
      d?.tabs.forEach(t => { const nt = add({ title: String(t.name || 'imported'), text: t.text, unsaved: true }); if (nt) setLang(nt, nt.title); });
    }
    else if (c === 'export:file') { if (active) api.exportText(text(active), name(active)); }
    else if (c === 'export:session') api.exportText(JSON.stringify({ app: 'kolom', version: 1,
      tabs: tabs.map(t => ({ name: name(t), text: text(t) })) }, null, 2), 'kolom-backup.json');
    else if (c === 'settings') openSettings();
    else if (c === 'pin') togglePin(active);
    else if (c === 'compare') pickCompare(active);
    else if (c.startsWith('enc:save:')) { active.encoding = c.slice(9); active.saved = -1; render(); later(); }
    else if (c.startsWith('enc:open:')) {
      if (!active.file) return;
      const r = await api.reread(active.file, c.slice(9), dirty(active));
      if (r) { active.model.setValue(r.text); active.encoding = r.encoding; active.saved = active.model.getAlternativeVersionId(); render(); later(); }
    }
    else if (c === 'save') save(active);
    else if (c === 'saveAs') save(active, true);
    else if (c === 'close') close(active);
    else if (c === 'rename') startRename(active);
    else if (c.startsWith('split:')) split(c.slice(6));
    else if (c.startsWith('zoom:')) zoom({ in: 1, out: -1, reset: 0 }[c.slice(5)]);
    else if (c === 'pane:left' || c === 'pane:right') {
      const t = active;
      if (!t) return;
      if (panes.length === 1) split('cols');
      show(t, panes[c === 'pane:left' ? 0 : 1]);
    }
    else if (c.startsWith('theme:')) setTheme(c.slice(6));
    else if (c === 'next' || c === 'prev') show(tabs[(tabs.indexOf(active) + (c === 'next' ? 1 : tabs.length - 1)) % tabs.length]);
    else if (c === 'reopen') { if (closed.length) add(closed.pop()); }
    else if (c === 'wrap') { settings.wordWrap = !settings.wordWrap; applySettings(); }
    else if (c === 'minimap') { settings.minimap = !settings.minimap; applySettings(); }
    else if (c === 'eol') { active.model.pushEOL(active.model.getEOL() === '\n' ? 1 : 0); render(); }
    else { editor.focus(); editor.trigger('menu', c); }
  });

  // ---------- Start ----------
  $('newtab').onclick = () => add({});
  $('tabL').onclick = () => $('tabs').scrollBy({ left: -240, behavior: 'smooth' });
  $('tabR').onclick = () => $('tabs').scrollBy({ left: 240, behavior: 'smooth' });
  $('tabs').addEventListener('scroll', arrows);
  window.addEventListener('resize', arrows);
  $('tabs').addEventListener('wheel', e => { if (e.deltaY) $('tabs').scrollLeft += e.deltaY; });
  fp = makePane(); editor = fp.ed;
  applySettings();
  const s = api.loadSession();
  if (s?.tabs?.length) {
    untitled = s.tabs.length;
    s.tabs.forEach(add);
    const pick = i => tabs[i] || tabs[0];
    if (s.panes?.length > 1) { split(s.layout || 'cols'); show(pick(s.panes[1]), panes[1]); }
    show(pick(s.panes ? s.panes[0] : s.active), panes[0]);
    focusPane(panes[s.focus === 1 && panes[1] ? 1 : 0]);
  } else add({});
  api.onOpenFiles(files => files.forEach(add));
  api.pendingFiles().then(files => files.forEach(add));
  window.addEventListener('beforeunload', persist);
});
