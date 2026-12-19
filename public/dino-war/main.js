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
    try { localStorage.setItem(SAVE + name, encode(bytes)); } catch { /* not saved */ }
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
    loadSaved(files);
    game = new DinoWar(createGame, decode(DINO_ASSETS.image), {
      files, present, playSound, stopSound, saveFile, joystick,
      now: () => clock,
      exited: () => {
        game = null;
        ctx.fillRect(0, 0, 640, 480);
        showOverlay('Thanks for playing', 'Your high scores are saved in this browser.', 'Play again');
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
