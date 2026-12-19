'use strict';
/*
 * Runtime for the recompiled Dino War: a tiny "Windows 95" made of just the
 * Win32 / DirectDraw / DirectSound / DirectInput calls the game uses.
 *
 * It knows nothing about the browser. Everything outside goes through `host`:
 *   files                 { NAME: Uint8Array } game data files (upper case)
 *   now()                 milliseconds, monotonic (freeze it to pause the game)
 *   present(pixels, pal)  640x480 8-bit pixels + Uint32Array(256) RGBA palette
 *   playSound(id, bytes)  8-bit unsigned mono 22050 Hz; stopSound(id)
 *   saveFile(name, bytes) high score files
 *   joystick(n)           { x, y, buttons } with x/y in -1..1
 *   exited()              the game was quit from its own menu
 */

const FRAME_MS = 1000 / 30;     // see README: enemy cooldowns count frames
const FADE_STEP_MS = 2.5;       // 257 palette steps per fade
const SOUND_RATE = 22050;
const SCREEN_W = 640, SCREEN_H = 480;

const MEM_SIZE = 64 << 20;
const IMAGE_BASE = 0x400000, IMPORT_TABLE_END = 0x421390;
const FS_BASE = 0x300000, STACK_TOP = 0x2ff000;
const SCREEN = 0x310000;        // DirectDraw primary surface (640 x 480 bytes)
const SCRATCH = 0x380000;       // vtables and small strings
const HEAP = 0x500000;
const HOST_FN = 0x70000000;     // "addresses" of functions implemented here
const HWND = 0x100;

const WM = { DESTROY: 2, CLOSE: 0x10, ACTIVATEAPP: 0x1c, KEYDOWN: 0x100, KEYUP: 0x101,
  MOUSEMOVE: 0x200, LBUTTONDOWN: 0x201, LBUTTONUP: 0x202, RBUTTONDOWN: 0x204, RBUTTONUP: 0x205 };

class DinoWar {
  constructor(createGame, image, host) {
    const buf = new ArrayBuffer(MEM_SIZE);
    this.U8 = new Uint8Array(buf);
    this.I32 = new Int32Array(buf);
    this.host = host;
    this.cpu = createGame({ U8: this.U8, U16: new Uint16Array(buf), I32: this.I32 });
    this.U8.set(image, IMAGE_BASE);

    this.fns = [];
    this.scratch = SCRATCH;
    this.heapTop = HEAP;
    this.blocks = new Map();    // heap address -> size
    this.freeLists = new Map(); // size -> [addresses]
    this.handles = new Map();
    this.nextHandle = 0x10;
    this.files = new Map(Object.entries(host.files));
    this.queue = [];            // window messages
    this.keys = new Uint8Array(256);
    this.downTick = new Int32Array(256);
    this.clickTick = -1;
    this.ticks = 0;
    this.palette = new Uint32Array(256).fill(0xff000000);
    this.palettePtr = 0;
    this.buffers = new Map();   // DirectSound buffers
    this.wndProc = 0;
    this.fadeDebt = 0;
    this.spins = 0;
    this.idlePasses = 0;
    this.wakeAt = 0;
    this.suspended = false;
    this.running = true;

    this.installWin32();
    this.directX = this.installDirectX();
    this.I32[FS_BASE >> 2] = -1;
    this.cpu.esp = STACK_TOP;
    this.cpu.w32(STACK_TOP, HOST_FN + this.addFn('returnFromEntry', 0, () => this.exit()));
    this.pc = this.cpu.entry;
    this.post(WM.ACTIVATEAPP, 1, 0);
  }

  // ------------------------------------------------------------ scheduling
  /** Runs the game until its next wait. Call once per animation frame. */
  tick() {
    const t = this.host.now();
    // Half a display frame of slack keeps 30 fps steady on 60 Hz screens.
    if (!this.running || t < this.wakeAt - 4) return;
    this.suspended = false;
    this.ticks++;
    this.spins = 0;
    this.idlePasses = 0;
    this.pc = this.cpu.run(this.pc, this);
  }

  suspend(ms) {
    this.wakeAt = Math.max(this.wakeAt + ms, this.host.now());
    this.suspended = true;
  }

  exit() {
    this.running = false;
    this.suspended = true;
    this.host.exited();
  }

  post(msg, wParam, lParam, dik = -1) { this.queue.push([msg, wParam, lParam, dik]); }

  /** dik: DirectInput scan code, vk: Windows virtual key code */
  key(down, dik, vk) {
    this.post(down ? WM.KEYDOWN : WM.KEYUP, vk, 0, dik);
  }

  /** Very short taps and clicks are held for one game frame, or the game would miss them. */
  messageReady() {
    if (!this.queue.length) return false;
    const [msg, , , dik] = this.queue[0];
    if (msg === WM.KEYUP) return this.downTick[dik] !== this.ticks;
    return msg !== WM.LBUTTONUP || this.clickTick !== this.ticks;
  }

  mouse(msg, x, y) { this.post(msg, 0, (y << 16) | (x & 0xffff)); }

  // ------------------------------------------------------------ host calls
  addFn(name, argc, fn) {
    this.fns.push({ name, argc, fn });
    return this.fns.length - 1;
  }

  /** Called by the dispatcher; performs one stdcall host function. */
  call(address) {
    const { r32 } = this.cpu;
    const f = this.fns[address - HOST_FN];
    const esp = this.cpu.esp;
    const args = [];
    for (let i = 1; i <= f.argc; i++) args.push(r32(esp + 4 * i));
    if (f.name !== 'timeGetTime') this.spins = 0;
    this.jump = 0;
    const result = f.fn(...args);
    if (this.jump) return this.jump;    // continues in game code (callbacks)
    const ret = r32(esp);
    this.cpu.esp = esp + 4 + 4 * f.argc;
    this.cpu.eax = result | 0;
    return ret;
  }

  /** Replace the current host call by a call to the game's window procedure. */
  callWndProc(ret, hwnd, msg, wParam, lParam) {
    const { w32 } = this.cpu;
    const sp = this.cpu.esp - 20;
    [ret, hwnd, msg, wParam, lParam].forEach((v, i) => w32(sp + 4 * i, v));
    this.cpu.esp = sp;
    this.jump = this.wndProc;
  }

  str(p) {
    let s = '';
    for (let c; (c = this.U8[p]) !== 0; p++) s += String.fromCharCode(c);
    return s;
  }

  putStr(p, s) {
    for (let i = 0; i < s.length; i++) this.U8[p + i] = s.charCodeAt(i);
    this.U8[p + s.length] = 0;
  }

  allocScratch(n) {
    const p = this.scratch;
    this.scratch += (n + 15) & ~15;
    return p;
  }

  // ------------------------------------------------------------ memory
  alloc(size, zero) {
    size = (Math.max(size, 1) + 15) & ~15;
    const list = this.freeLists.get(size);
    let p = list && list.pop();
    if (!p) {
      p = this.heapTop;
      this.heapTop += size;
      if (this.heapTop > MEM_SIZE) throw new Error('out of emulated memory');
    } else if (zero) this.U8.fill(0, p, p + size);
    this.blocks.set(p, size);
    return p;
  }

  release(p) {
    const size = this.blocks.get(p);
    if (!size) return 0;
    this.blocks.delete(p);
    if (!this.freeLists.has(size)) this.freeLists.set(size, []);
    this.freeLists.get(size).push(p);
    return 1;
  }

  // ------------------------------------------------------------ Win32
  installWin32() {
    const { r32, w32, w16 } = this.cpu;
    const { U8, host } = this;
    const zero = () => 0, one = () => 1;
    const commandLine = this.allocScratch(16), environment = this.allocScratch(16);
    this.putStr(commandLine, 'DINOWAR.EXE');

    const systemTime = p => {
      const d = new Date();
      [d.getFullYear(), d.getMonth() + 1, d.getDay(), d.getDate(), d.getHours(), d.getMinutes(),
        d.getSeconds(), d.getMilliseconds()].forEach((v, i) => w16(p + 2 * i, v));
      return 0;
    };
    const nextMessage = (p, remove) => {
      const [msg, w, l, dik] = this.queue[0];
      if (remove) this.queue.shift();
      if (msg === WM.LBUTTONDOWN) this.clickTick = this.ticks;
      if (dik >= 0) {
        this.keys[dik] = msg === WM.KEYDOWN ? 0x80 : 0;
        if (msg === WM.KEYDOWN) this.downTick[dik] = this.ticks;
      }
      [HWND, msg, w, l, host.now() | 0, 0, 0].forEach((v, i) => w32(p + 4 * i, v));
      return msg;
    };
    const write = (h, p, n) => {
      const f = this.handles.get(h);
      if (!f) return 0;
      const end = f.pos + n;
      if (end > f.data.length) { const d = new Uint8Array(end); d.set(f.data); f.data = d; }
      f.data.set(U8.subarray(p, p + n), f.pos);
      f.pos = end;
      f.dirty = true;
      return n;
    };

    const api = {
      // --- KERNEL32: C runtime start-up and files
      GetVersion: [0, () => 0xc0000004],        // Windows 95
      GetCommandLineA: [0, () => commandLine],
      GetStartupInfoA: [1, p => { U8.fill(0, p, p + 68); }],
      GetModuleHandleA: [1, () => IMAGE_BASE],
      GetModuleFileNameA: [3, (h, p) => { this.putStr(p, 'C:\\DINOWAR.EXE'); return 14; }],
      GetEnvironmentStrings: [0, () => environment],
      GetEnvironmentStringsW: [0, zero],
      FreeEnvironmentStringsA: [1, one],
      FreeEnvironmentStringsW: [1, one],
      GetStdHandle: [1, zero],
      SetStdHandle: [2, one],
      SetHandleCount: [1, n => n],
      GetFileType: [1, h => this.handles.has(h) ? 1 : 0],
      GetACP: [0, () => 1252],
      GetOEMCP: [0, () => 437],
      GetCPInfo: [2, (cp, p) => { U8.fill(0, p, p + 20); w32(p, 1); U8[p + 4] = 63; return 1; }],
      GetStringTypeA: [5, zero],
      GetStringTypeW: [4, zero],
      MultiByteToWideChar: [6, zero],
      WideCharToMultiByte: [8, zero],
      CompareStringA: [6, zero],
      CompareStringW: [6, zero],
      SetEnvironmentVariableA: [2, zero],
      LoadLibraryA: [1, zero],
      GetProcAddress: [2, zero],
      GetLastError: [0, () => 2],
      RtlUnwind: [4, zero],
      UnhandledExceptionFilter: [1, zero],
      SetUnhandledExceptionFilter: [1, zero],
      IsBadReadPtr: [2, zero],
      IsBadWritePtr: [2, zero],
      IsBadCodePtr: [1, zero],
      GetCurrentProcess: [0, () => -1],
      ExitProcess: [1, () => this.exit()],
      TerminateProcess: [2, () => this.exit()],
      GetLocalTime: [1, systemTime],
      GetSystemTime: [1, systemTime],
      GetTimeZoneInformation: [1, () => -1],
      FileTimeToLocalFileTime: [2, zero],
      FileTimeToSystemTime: [2, zero],
      FindFirstFileA: [2, () => -1],
      FindNextFileA: [2, zero],
      FindClose: [1, one],
      HeapCreate: [3, one],
      HeapDestroy: [1, one],
      HeapAlloc: [3, (h, flags, n) => this.alloc(n, flags & 8)],
      HeapFree: [3, (h, flags, p) => this.release(p)],
      HeapReAlloc: [4, (h, flags, p, n) => {
        const q = this.alloc(n, flags & 8), old = this.blocks.get(p) || 0;
        U8.copyWithin(q, p, p + Math.min(old, n));
        this.release(p);
        return q;
      }],
      VirtualAlloc: [4, (p, n) => {
        if (p) return p;        // commit inside a reserved range
        this.heapTop = (this.heapTop + 0xffff) & ~0xffff;
        p = this.heapTop;
        this.heapTop += (n + 0xffff) & ~0xffff;
        return p;
      }],
      VirtualFree: [3, one],
      CreateFileA: [7, (name, access, share, sec, disposition) => {
        const path = this.str(name).toUpperCase();
        const create = disposition === 1 || disposition === 2;
        if (!create && !this.files.has(path)) return -1;
        const h = this.nextHandle += 4;
        this.handles.set(h, { path, pos: 0, data: create ? new Uint8Array(0) : this.files.get(path), dirty: create });
        return h;
      }],
      ReadFile: [5, (h, p, n, read) => {
        const f = this.handles.get(h);
        if (!f) return 0;
        const part = f.data.subarray(f.pos, f.pos + n);
        U8.set(part, p);
        f.pos += part.length;
        w32(read, part.length);
        return 1;
      }],
      WriteFile: [5, (h, p, n, written) => { w32(written, write(h, p, n)); return 1; }],
      SetFilePointer: [4, (h, offset, high, from) => {
        const f = this.handles.get(h);
        if (!f) return -1;
        return f.pos = offset + (from === 0 ? 0 : from === 1 ? f.pos : f.data.length);
      }],
      SetEndOfFile: [1, one],
      FlushFileBuffers: [1, one],
      CloseHandle: [1, h => {
        const f = this.handles.get(h);
        if (f && f.dirty) { this.files.set(f.path, f.data); host.saveFile(f.path, f.data); }
        this.handles.delete(h);
        return 1;
      }],

      // --- USER32: one window and its message queue
      LoadIconA: [2, one],
      LoadCursorA: [2, one],
      SetCursor: [1, zero],
      GetSystemMetrics: [1, n => n === 0 ? SCREEN_W : SCREEN_H],
      GetWindowLongA: [2, () => IMAGE_BASE],
      RegisterClassA: [1, p => { this.wndProc = r32(p + 4); return 1; }],
      CreateWindowExA: [12, () => HWND],
      DestroyWindow: [1, one],
      ShowWindow: [2, one],
      UpdateWindow: [1, one],
      TranslateMessage: [1, zero],
      WaitMessage: [0, () => { this.suspend(FRAME_MS); return 1; }],
      PeekMessageA: [5, (p, hwnd, lo, hi, remove) => {
        if (this.messageReady()) { nextMessage(p, remove & 1); return 1; }
        // Once per main loop pass. A second pass without drawing means the game is idling.
        if (++this.idlePasses > 1) this.suspend(FRAME_MS);
        return 0;
      }],
      GetMessageA: [4, p => nextMessage(p, true) === 0x12 ? 0 : 1],
      PostQuitMessage: [1, code => { this.post(0x12, code, 0); }],
      DispatchMessageA: [1, p => {
        const ret = r32(this.cpu.esp), m = [r32(p), r32(p + 4), r32(p + 8), r32(p + 12)];
        this.cpu.esp += 8;
        this.callWndProc(ret, ...m);
      }],
      SendMessageA: [4, (...m) => {
        const ret = r32(this.cpu.esp);
        this.cpu.esp += 20;
        this.callWndProc(ret, ...m);
      }],
      DefWindowProcA: [4, (hwnd, msg) => {
        if (msg !== WM.CLOSE) return 0;
        const ret = r32(this.cpu.esp);
        this.cpu.esp += 20;
        this.callWndProc(ret, hwnd, WM.DESTROY, 0, 0);
      }],
      MessageBoxA: [4, (hwnd, body) => { throw new Error('Dino War: ' + this.str(body)); }],
      wsprintfA: [0, () => { throw new Error('wsprintfA: only used for CD audio'); }],

      // --- WINMM
      timeGetTime: [0, () => {
        // The game busy-waits on this; give the browser a frame when it spins.
        if (++this.spins > 64) this.suspend(1);
        return host.now() | 0;
      }],
      mciSendStringA: [4, one],                 // no CD drive, so no CD music
      joyGetNumDevs: [0, () => 2],
      joyGetDevCapsA: [3, (n, p) => {
        U8.fill(0, p, p + 404);                 // sizeof(JOYCAPS); the game passes a larger size
        w32(p + 40, 0xffff);                    // wXmax
        w32(p + 48, 0xffff);                    // wYmax
        w32(p + 108, 4);                        // wMaxButtons
        return 0;
      }],
      joyGetPos: [2, (n, p) => {
        const j = host.joystick(n);
        w32(p, (j.x + 1) * 32767);
        w32(p + 4, (j.y + 1) * 32767);
        w32(p + 8, 32767);
        w32(p + 12, j.buttons);
        return 0;
      }],

      // --- DirectX entry points
      DirectDrawCreate: [3, (guid, out) => { w32(out, this.directX.ddraw); return 0; }],
      DirectInputCreateA: [4, (inst, version, out) => { w32(out, this.directX.dinput); return 0; }],
      DirectSoundCreate: [3, (guid, out) => { w32(out, this.directX.dsound); return 0; }],
    };
    for (const [name, slot] of Object.entries(this.cpu.imports)) {
      const [argc, fn] = api[name] || [0, () => { throw new Error('missing Win32 function ' + name); }];
      if (slot >= IMPORT_TABLE_END) throw new Error('unexpected import table layout');
      w32(slot, HOST_FN + this.addFn(name, argc, fn));
    }
  }

  // ------------------------------------------------------------ DirectX (COM)
  /** methods: { vtableIndex: [name, argc, fn] }, argc includes `this`. */
  comClass(className, methods) {
    const { w32 } = this.cpu;
    const vtable = this.allocScratch(4 * 40);
    for (let i = 0; i < 40; i++) {
      const [name, argc, fn] = methods[i] ||
        ['#' + i, 0, () => { throw new Error(`missing ${className} method ${i}`); }];
      w32(vtable + 4 * i, HOST_FN + this.addFn(className + '.' + name, argc, fn));
    }
    return () => { const p = this.allocScratch(4); w32(p, vtable); return p; };
  }

  installDirectX() {
    const { r32, w32, r16 } = this.cpu;
    const { U8, host } = this;
    const ok = () => 0;
    const release = ['Release', 1, ok];

    const updatePalette = () => {
      const p = this.palettePtr;
      for (let i = 0; i < 256; i++) {
        this.palette[i] = 0xff000000 | U8[p + 4 * i + 2] << 16 | U8[p + 4 * i + 1] << 8 | U8[p + 4 * i];
      }
    };
    const present = () => host.present(U8.subarray(SCREEN, SCREEN + SCREEN_W * SCREEN_H), this.palette);

    const newPalette = this.comClass('IDirectDrawPalette', {
      2: release,
      6: ['SetEntries', 5, (self, flags, start, count, entries) => {
        U8.copyWithin(this.palettePtr + 4 * start, entries, entries + 4 * count);
        updatePalette();
        this.fadeDebt += FADE_STEP_MS;
        if (this.fadeDebt >= 1000 / 60) {       // a fade is running: show this step
          present();
          this.suspend(this.fadeDebt);
          this.fadeDebt = 0;
        }
        return 0;
      }],
    });
    const newSurface = this.comClass('IDirectDrawSurface', {
      2: release,
      12: ['GetAttachedSurface', 3, (self, caps, out) => { w32(out, newSurface()); return 0; }],
      25: ['Lock', 5, (self, rect, desc) => {
        w32(desc + 0x10, SCREEN_W);             // lPitch
        w32(desc + 0x24, SCREEN);               // lpSurface
        return 0;
      }],
      27: ['Restore', 1, ok],
      31: ['SetPalette', 2, ok],
      32: ['Unlock', 2, () => { present(); this.suspend(FRAME_MS); return 0; }],
    });
    const newDirectDraw = this.comClass('IDirectDraw', {
      2: release,
      5: ['CreatePalette', 5, (self, flags, entries, out) => {
        this.palettePtr = this.allocScratch(1024);
        U8.copyWithin(this.palettePtr, entries, entries + 1024);
        w32(out, newPalette());
        return 0;
      }],
      6: ['CreateSurface', 4, (self, desc, out) => { w32(out, newSurface()); return 0; }],
      20: ['SetCooperativeLevel', 3, ok],
      21: ['SetDisplayMode', 4, ok],
    });

    const newSoundBuffer = this.comClass('IDirectSoundBuffer', {
      2: ['Release', 1, self => { host.stopSound(self); this.buffers.delete(self); return 0; }],
      4: ['GetCurrentPosition', 3, (self, play, write) => {
        const b = this.buffers.get(self);
        const pos = Math.min(b.size - 1, (host.now() - b.start) * SOUND_RATE / 1000) | 0;
        if (play) w32(play, pos);
        if (write) w32(write, pos);
        return 0;
      }],
      9: ['GetStatus', 2, (self, status) => {
        const b = this.buffers.get(self);
        const playing = b.playing && (host.now() - b.start) * SOUND_RATE / 1000 < b.size;
        w32(status, playing ? 1 : 0);
        return 0;
      }],
      11: ['Lock', 8, (self, offset, bytes, p1, n1, p2, n2) => {
        const b = this.buffers.get(self);
        w32(p1, b.data + offset);
        w32(n1, bytes);
        if (p2) w32(p2, 0);
        if (n2) w32(n2, 0);
        return 0;
      }],
      12: ['Play', 4, self => {
        const b = this.buffers.get(self);
        let end = b.data + b.size;              // trim the silence padding
        while (end > b.data && U8[end - 1] === 0x80) end--;
        b.start = host.now();
        b.playing = true;
        host.playSound(self, U8.slice(b.data, end));
        return 0;
      }],
      13: ['SetCurrentPosition', 2, ok],
      15: ['SetVolume', 2, ok],
      18: ['Stop', 1, self => {
        const b = this.buffers.get(self);
        if (b.playing) host.stopSound(self);
        b.playing = false;
        return 0;
      }],
      19: ['Unlock', 5, ok],
      20: ['Restore', 1, ok],
    });
    const newDirectSound = this.comClass('IDirectSound', {
      2: release,
      3: ['CreateSoundBuffer', 4, (self, desc, out) => {
        const size = r32(desc + 8), format = r32(desc + 16);
        if (r16(format + 2) !== 1 || r32(format + 4) !== SOUND_RATE || r16(format + 14) !== 8) {
          throw new Error('unexpected sound format');
        }
        const p = newSoundBuffer();
        this.buffers.set(p, { size, data: this.alloc(size), start: 0, playing: false });
        w32(out, p);
        return 0;
      }],
      6: ['SetCooperativeLevel', 3, ok],
    });

    const newKeyboard = this.comClass('IDirectInputDevice', {
      2: release,
      7: ['Acquire', 1, ok],
      8: ['Unacquire', 1, ok],
      9: ['GetDeviceState', 3, (self, size, out) => { U8.set(this.keys, out); return 0; }],
      11: ['SetDataFormat', 2, ok],
      13: ['SetCooperativeLevel', 3, ok],
    });
    const newDirectInput = this.comClass('IDirectInput', {
      2: release,
      3: ['CreateDevice', 4, (self, guid, out) => { w32(out, newKeyboard()); return 0; }],
    });

    return { ddraw: newDirectDraw(), dsound: newDirectSound(), dinput: newDirectInput() };
  }
}

DinoWar.WM = WM;
DinoWar.SOUND_RATE = SOUND_RATE;
if (typeof module !== 'undefined') module.exports = DinoWar;
