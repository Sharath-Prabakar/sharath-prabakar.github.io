'use strict';
/* Browser side of the port: screen, sound, keyboard, mouse, gamepads, saved scores. */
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
      if (BOARD) handOverBoard();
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

  addEventListener('keydown', e => {
    const key = KEYS[e.code];
    if (!game || !key || e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    if (e.repeat) return;
    held.add(e.code);
    game.key(true, ...key);
  });
  addEventListener('keyup', e => {
    if (held.delete(e.code) && game) { e.preventDefault(); game.key(false, ...KEYS[e.code]); }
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
  $('full').addEventListener('click', e => {
    e.currentTarget.blur();
    if (document.fullscreenElement) document.exitFullscreen(); else $('stage').requestFullscreen();
  });
})();
