'use strict';
/* Browser side of the port: screen, sound, keyboard, mouse, touch, gamepads, saved scores. */
/* global DINO_ASSETS, createGame, DinoWar */
(() => {
  const $ = id => document.getElementById(id);
  const canvas = $('screen');
  const ctx = canvas.getContext('2d', { alpha: false });
  const image = ctx.createImageData(640, 480);
  const pixels32 = new Uint32Array(image.data.buffer);
  const { WM, SOUND_RATE } = DinoWar;

  let game = null;
  let clock = 0, lastFrame = 0;
  let muted = false;

  const decode = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const encode = bytes => btoa(String.fromCharCode(...bytes));

  // ---------------------------------------------------------------- sound
  let audio = null, volume = null;
  const voices = new Map();

  function startAudio() {
    if (!audio) {
      audio = new AudioContext();
      volume = audio.createGain();
      volume.gain.value = muted ? 0 : 0.7;
      volume.connect(audio.destination);
    }
    audio.resume();
  }

  function stopSound(id) {
    const v = voices.get(id);
    if (v) { v.onended = null; v.stop(); voices.delete(id); }
  }

  function playSound(id, bytes) {
    stopSound(id);
    if (!audio || !bytes.length) return;
    const buffer = audio.createBuffer(1, bytes.length, SOUND_RATE);
    const out = buffer.getChannelData(0);
    for (let i = 0; i < bytes.length; i++) out[i] = (bytes[i] - 128) / 128;
    const v = audio.createBufferSource();
    v.buffer = buffer;
    v.connect(volume);
    v.onended = () => voices.delete(id);
    v.start();
    voices.set(id, v);
  }

  // ---------------------------------------------------------------- saved high scores
  const SAVE = 'dinowar:';
  function loadSaved(files) {
    try {
      for (const name of ['HISCORE.DAT', 'HISTAGE.DAT']) {
        const saved = localStorage.getItem(SAVE + name);
        if (saved) files[name] = decode(saved);
      }
    } catch { /* storage blocked: play with the original tables */ }
  }
  function saveFile(name, bytes) {
    if (BOARD) { submitNewEntries(name, bytes); return; }
    try { localStorage.setItem(SAVE + name, encode(bytes)); } catch { /* not saved */ }
  }

  // ---------------------------------------------------------------- global leaderboard
  // Only in the online build (tools/pack_assets.py --online DIR --leaderboard URL): the in-game
  // HI-SCORE / HI-STAGE screens show the shared top 10s instead of this browser's own tables.
  const BOARD = DINO_ASSETS.leaderboard || null;
  const TABLES = { 'HISCORE.DAT': 'score', 'HISTAGE.DAT': 'stage' };
  // Name letters are stored as indexes: 2 '.', 3 '-', 4-13 digits, 14-39 A-Z; 0 ends the name.
  const LETTERS = '\0\0.-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const known = {};                     // table name -> latest global table
  // Every row the game has been shown or has sent. A row not in here is a new run from this player
  // (a run that made both tables is saved twice but sent once).
  const seen = new Set();

  function readTable(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), rows = [];
    for (let at = 0; at + 16 <= bytes.length; at += 16) {
      let name = '';
      for (let i = 0; i < 8 && bytes[at + i]; i++) name += LETTERS[bytes[at + i]] || '?';
      rows.push({ name, score: view.getUint32(at + 8, true), stage: view.getUint32(at + 12, true) });
    }
    return rows;
  }
  function writeTable(rows) {
    const bytes = new Uint8Array(160), view = new DataView(bytes.buffer);
    rows.slice(0, 10).forEach((row, r) => {
      [...String(row.name).slice(0, 7)].forEach((c, i) => { bytes[r * 16 + i] = Math.max(0, LETTERS.indexOf(c)); });
      view.setUint32(r * 16 + 8, row.score >>> 0, true);
      view.setUint32(r * 16 + 12, row.stage >>> 0, true);
    });
    return bytes;
  }
  const rowKey = row => `${row.name}|${row.score}|${row.stage}`;

  // The game only takes new tables at the title menu. After a game over it reads HI-STAGE, then
  // HI-SCORE, and inserts the run into each: swapping in the server's tables in between (which
  // already hold the run) would make it insert the run twice.
  const MENU_STATE = 3, STATE = 0x41d6a0;
  let fresh = false;                    // known[] holds tables the game hasn't been given yet
  function useBoard(board) {
    for (const [file, list] of Object.entries(TABLES)) {
      if (!Array.isArray(board[list])) continue;
      known[file] = writeTable(board[list]);
      board[list].forEach(row => seen.add(rowKey(row)));
      fresh = true;
    }
    handOverBoard();
  }
  function handOverBoard() {
    if (!fresh || !game || game.cpu.r32(STATE) !== MENU_STATE) return;
    for (const file of Object.keys(TABLES)) if (known[file]) game.files.set(file, known[file]);
    fresh = false;
  }
  async function callBoard(path, body) {
    const res = await fetch(BOARD + path, body ? {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    } : {});
    if (!res.ok) throw new Error(`leaderboard ${path}: HTTP ${res.status}`);
    useBoard(await res.json());
  }
  // Runs that could not be sent (offline, server down) wait in this browser for the next visit.
  const pending = () => { try { return JSON.parse(localStorage.getItem(SAVE + 'pending')) || []; } catch { return []; } };
  function setPending(rows) { try { localStorage.setItem(SAVE + 'pending', JSON.stringify(rows)); } catch { /* lost */ } }

  async function send(row) {
    try {
      await callBoard('/scores', row);
      setPending(pending().filter(p => rowKey(p) !== rowKey(row)));
    } catch (e) {
      console.warn(e.message);
      if (!pending().some(p => rowKey(p) === rowKey(row))) setPending([...pending(), row]);
    }
  }
  function submitNewEntries(file, bytes) {
    for (const row of readTable(bytes)) {
      if (!row.name || seen.has(rowKey(row))) continue;
      seen.add(rowKey(row));
      send(row);
    }
  }
  // Cloud servers sleep when idle. When the last life is lost, ask for the tables so the server is
  // awake by the time the player has typed a name (the answer is used back at the menu).
  const GAME_OVER = 0x12;
  let lastState = -1;
  function wakeAtGameOver() {
    if (!game) return;
    const state = game.cpu.r32(STATE);
    if (state === GAME_OVER && lastState !== GAME_OVER) callBoard('/leaderboard').catch(e => console.warn(e.message));
    lastState = state;
  }
  if (BOARD) {
    (async () => {
      for (const row of pending()) await send(row);
      try { await callBoard('/leaderboard'); } catch (e) { console.warn(e.message); }
    })();
  }

  // ---------------------------------------------------------------- game life cycle
  function present(pixels, palette) {
    for (let i = 0; i < pixels.length; i++) pixels32[i] = palette[pixels[i]];
    ctx.putImageData(image, 0, 0);
  }

  function joystick(n) {
    const pad = navigator.getGamepads && [...navigator.getGamepads()].filter(Boolean)[n];
    if (!pad) return { x: 0, y: 0, buttons: 0 };
    const down = i => pad.buttons[i] && pad.buttons[i].pressed;
    const axis = (v, neg, pos) => down(neg) ? -1 : down(pos) ? 1 : Math.max(-1, Math.min(1, v || 0));
    return { x: axis(pad.axes[0], 14, 15), y: axis(pad.axes[1], 12, 13), buttons: [0, 1, 2, 3].some(down) ? 1 : 0 };
  }

  function showOverlay(title, message, button) {
    $('title').textContent = title;
    $('message').textContent = message;
    $('start').textContent = button;
    $('overlay').hidden = false;
    $('start').focus();
  }

  function start() {
    startAudio();
    $('overlay').hidden = true;
    $('start').blur();
    const files = {};
    for (const [name, data] of Object.entries(DINO_ASSETS.files)) files[name] = decode(data);
    if (BOARD) {
      for (const file of Object.keys(TABLES)) {
        if (known[file]) files[file] = known[file];
        fresh = false;
        readTable(files[file]).forEach(row => seen.add(rowKey(row)));
      }
    } else {
      loadSaved(files);
    }
    game = new DinoWar(createGame, decode(DINO_ASSETS.image), {
      files, present, playSound, stopSound, saveFile, joystick,
      now: () => clock,
      exited: () => {
        game = null;
        ctx.fillRect(0, 0, 640, 480);
        showOverlay('Thanks for playing', BOARD ? 'High scores go to the global leaderboard.'
          : 'Your high scores are saved in this browser.', 'Play again');
      },
    });
  }

  function frame(t) {
    requestAnimationFrame(frame);
    // The game clock only runs while frames are shown, so a hidden tab pauses the game.
    clock += Math.min(t - lastFrame, 100);
    lastFrame = t;
    if (!game) return;
    try {
      game.tick();
      if (!game) return;   // the game quit during this frame (menu QUIT or the exit prompt)
      if (BOARD) { wakeAtGameOver(); handOverBoard(); }
      typeNext(t);
      showNameBox();
    } catch (e) {
      console.error(e);
      game = null;
      showOverlay('The game crashed', e.message, 'Restart');
    }
  }
  requestAnimationFrame(t => { lastFrame = t; frame(t); });

  // ---------------------------------------------------------------- keyboard
  // KeyboardEvent.code -> [DirectInput scan code, Windows virtual key]
  const KEYS = {
    Escape: [0x01, 27], Tab: [0x0f, 9], Enter: [0x1c, 13], Space: [0x39, 32], Backspace: [0x0e, 8],
    Minus: [0x0c, 189], Comma: [0x33, 188], Period: [0x34, 190], Slash: [0x35, 191], F1: [0x3b, 112],
    ArrowUp: [0xc8, 38], ArrowLeft: [0xcb, 37], ArrowRight: [0xcd, 39], ArrowDown: [0xd0, 40],
    Numpad8: [0x48, 104], Numpad4: [0x4b, 100], Numpad5: [0x4c, 101], Numpad6: [0x4d, 102], NumpadEnter: [0x9c, 13],
  };
  '1234567890'.split('').forEach((c, i) => { KEYS['Digit' + c] = [2 + i, c.charCodeAt(0)]; });
  [['QWERTYUIOP', 0x10], ['ASDFGHJKL', 0x1e], ['ZXCVBNM', 0x2c]].forEach(([row, first]) =>
    row.split('').forEach((c, i) => { KEYS['Key' + c] = [first + i, c.charCodeAt(0)]; }));
  const held = new Set();
  function press(code, down) {
    if (!game || !KEYS[code] || held.has(code) === down) return;
    if (down) held.add(code); else held.delete(code);
    game.key(down, ...KEYS[code]);
  }

  addEventListener('keydown', e => {
    if (!game || !KEYS[e.code] || e.ctrlKey || e.altKey || e.metaKey || e.target === $('name-input')) return;
    e.preventDefault();
    if (!e.repeat) press(e.code, true);
  });
  addEventListener('keyup', e => {
    if (held.has(e.code)) { e.preventDefault(); press(e.code, false); }
  });
  function releaseKeys() {
    for (const code of held) if (game) game.key(false, ...KEYS[code]);
    held.clear();
  }
  addEventListener('blur', releaseKeys);
  document.addEventListener('visibilitychange', () => {
    releaseKeys();
    if (audio) document.hidden ? audio.suspend() : audio.resume();
  });

  // ---------------------------------------------------------------- mouse (menu only)
  function mouse(msg, e) {
    if (!game) return;
    const r = canvas.getBoundingClientRect();
    const scale = Math.min(r.width / 640, r.height / 480);   // object-fit: contain
    const x = (e.clientX - r.left - (r.width - 640 * scale) / 2) / scale;
    const y = (e.clientY - r.top - (r.height - 480 * scale) / 2) / scale;
    game.mouse(msg, Math.max(0, Math.min(639, x | 0)), Math.max(0, Math.min(479, y | 0)));
  }
  canvas.addEventListener('mousemove', e => mouse(WM.MOUSEMOVE, e));
  canvas.addEventListener('mousedown', e => {
    if (e.button === 0) { e.preventDefault(); mouse(WM.LBUTTONDOWN, e); }
  });
  addEventListener('mouseup', e => { if (e.button === 0) mouse(WM.LBUTTONUP, e); });

  // ---------------------------------------------------------------- page buttons
  $('start').addEventListener('click', start);
  $('mute').addEventListener('click', e => {
    muted = !muted;
    if (volume) volume.gain.value = muted ? 0 : 0.7;
    e.currentTarget.textContent = 'Sound: ' + (muted ? 'off' : 'on');
    e.currentTarget.setAttribute('aria-pressed', muted);
    e.currentTarget.blur();     // so Space goes to the game, not the button
  });
  // Whole play area (screen and touch controls); iPhone Safari can't make a page element fullscreen.
  if (!document.fullscreenEnabled) $('full').hidden = true;
  $('full').addEventListener('click', e => {
    e.currentTarget.blur();
    if (document.fullscreenElement) document.exitFullscreen(); else $('play').requestFullscreen().catch(() => {});
  });

  // ---------------------------------------------------------------- touch controls (phones, tablets)
  const touch = matchMedia('(pointer: coarse)');
  const useTouch = on => document.documentElement.classList.toggle('touch', on);
  useTouch(touch.matches);
  touch.addEventListener('change', e => useTouch(e.matches));

  // Joystick: the knob follows the thumb (up to the edge of the base) and the direction it leans
  // most picks the arrow. Back near the centre, or on release, nothing is held.
  const stick = $('stick'), knob = $('knob');
  let arrow = null;
  function aim(e) {
    const r = stick.getBoundingClientRect(), reach = r.width / 2 - 20;
    let x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2;
    const far = Math.hypot(x, y);
    if (far > reach) { x *= reach / far; y *= reach / far; }
    knob.style.transform = `translate(${x}px, ${y}px)`;
    const next = far < r.width * 0.12 ? null
      : Math.abs(x) > Math.abs(y) ? (x < 0 ? 'ArrowLeft' : 'ArrowRight') : (y < 0 ? 'ArrowUp' : 'ArrowDown');
    if (next === arrow) return;
    if (arrow) press(arrow, false);
    if (next) press(next, true);
    arrow = next;
    stick.dataset.dir = next || '';
  }
  function letGo() {
    if (arrow) press(arrow, false);
    arrow = null;
    stick.dataset.dir = '';
    stick.classList.remove('held');
    knob.style.transform = '';
  }
  const capture = (el, e) => { try { el.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ } };
  stick.addEventListener('pointerdown', e => { e.preventDefault(); capture(stick, e); stick.classList.add('held'); aim(e); });
  stick.addEventListener('pointermove', e => { if (stick.classList.contains('held')) aim(e); });
  for (const end of ['pointerup', 'pointercancel', 'lostpointercapture']) stick.addEventListener(end, letGo);
  const push = $('push');
  push.addEventListener('pointerdown', e => { e.preventDefault(); capture(push, e); press('Space', true); });
  for (const end of ['pointerup', 'pointercancel', 'lostpointercapture']) push.addEventListener(end, () => press('Space', false));
  // Long press: no context menu or text selection on phones (the name box still works normally).
  const typingName = e => e.target && e.target.closest && e.target.closest('#name');
  for (const type of ['contextmenu', 'selectstart']) {
    document.addEventListener(type, e => { if (touch.matches && !typingName(e)) e.preventDefault(); });
  }

  // Name entry after a game over: phones have no keys, so a text box types the letters for them.
  const NAME_ENTRY = 0x3d, STATE_ADDRESS = 0x41d6a0;
  const nameBox = $('name'), nameInput = $('name-input');
  const typing = [];
  let typed = '', keyUp = null, lastKey = 0;
  function typeNext(t) {             // one key per couple of frames, like a person typing
    if (keyUp) { press(keyUp, false); keyUp = null; lastKey = t; return; }
    if (!typing.length || t - lastKey < 50) return;
    keyUp = typing.shift();
    press(keyUp, true);
  }
  const keyFor = c => c === '.' ? 'Period' : c === '-' ? 'Minus' : /[0-9]/.test(c) ? 'Digit' + c : 'Key' + c;
  function showNameBox() {
    const show = document.documentElement.classList.contains('touch') && game && game.cpu.r32(STATE_ADDRESS) === NAME_ENTRY;
    if (show === !nameBox.hidden) return;
    nameBox.hidden = !show;
    if (!show) { nameInput.blur(); return; }
    nameInput.value = typed = '';
  }
  nameInput.addEventListener('input', () => {
    const name = nameInput.value.toUpperCase().replace(/[^A-Z0-9.\-]/g, '').slice(0, 7);
    nameInput.value = name;
    let same = 0;
    while (same < typed.length && same < name.length && typed[same] === name[same]) same++;
    for (let i = same; i < typed.length; i++) typing.push('Backspace');
    for (const c of name.slice(same)) typing.push(keyFor(c));
    typed = name;
  });
  nameBox.addEventListener('submit', e => {
    e.preventDefault();
    typing.push('Enter');
    // The game may ask again straight away (HI-STAGE, then HI-SCORE): start that one empty.
    nameInput.value = typed = '';
    nameInput.blur();
  });
})();
