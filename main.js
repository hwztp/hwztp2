import init, { Client, version } from "./twokdesk_web.js";

// 주소 교환 서버 (src/nat.rs의 SERVER와 같아야 한다)
const SERVER = "wss://twokdesk-signal.hwztp.workers.dev";
const $ = (id) => document.getElementById(id);
const now = () => performance.now() * 1000;
const screen_ = $("screen");
const ctx = screen_.getContext("2d", { alpha: false, desynchronized: true });
const ready = init();
ready.then(() => ($("ver").textContent = `버전 ${version()}`));
/** 지금 접속. 없으면 null */
let s = null;

// ───────────── 접속 ─────────────

$("form").onsubmit = async (e) => {
  e.preventDefault();
  if (s) return;
  // 다른 사이트가 이 페이지를 몰래 끼워 넣어 비밀번호를 받지 못하게 한다.
  if (window.top !== window) return note("이 페이지를 새 탭에서 직접 열어 주세요.");
  if (!("VideoDecoder" in window) || !("RTCPeerConnection" in window)) return note("이 브라우저로는 접속할 수 없습니다. 최신 Chrome이나 Edge를 써 주세요.");
  $("go").disabled = true;
  note("접속하는 중…");
  // 소리는 누른 직후에 준비해야 브라우저가 허용한다.
  const audio = new AudioContext({ sampleRate: 48000, latencyHint: "interactive" });
  try {
    await ready;
    s = await connect($("id").value, $("pw").value, audio);
    $("pw").value = "";
    start();
  } catch (err) {
    audio.close();
    s = null;
    note(typeof err === "string" ? err : err.message);
  }
  $("go").disabled = false;
};

const note = (t) => ($("note").textContent = t);

async function connect(id, pw, audio) {
  const c = new Client(id, pw);
  const pc = new RTCPeerConnection({ iceServers: [{ urls: ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"] }] });
  // 순서와 재전송은 안쪽 연결이 맡으므로 통로는 UDP처럼 쓴다.
  const dc = pc.createDataChannel("twokdesk", { ordered: false, maxRetransmits: 0 });
  dc.binaryType = "arraybuffer";
  const done = (e) => (pc.close(), e);
  await pc.setLocalDescription();
  await Promise.race([new Promise((r) => (pc.onicegatheringstatechange = () => pc.iceGatheringState === "complete" && r())), sleep(2500)]);
  const n = crypto.randomUUID();
  // 상대가 풀 수 없는 .local 주소는 뺀다. 같은 공유기에서는 상대 쪽 주소로 연결된다.
  const sdp = pc.localDescription.sdp.split("\r\n").filter((l) => !/^a=candidate.*\.local /.test(l)).join("\r\n");
  const card = JSON.stringify({ addrs: [], web: { n, sdp } });
  const ws = new WebSocket(`${SERVER}/r/${c.room()}/client`);
  ws.binaryType = "arraybuffer";
  let timer, limit, proved, answered, old;
  try {
    await new Promise((ok, no) => {
      ws.onerror = () => no("주소 교환 서버에 연결하지 못했습니다.");
      ws.onopen = () => {
        ws.send(c.signal_next(card));
        timer = setInterval(() => ws.readyState === 1 && ws.send(c.signal_next(card)), 700);
      };
      ws.onmessage = async (e) => {
        const r = c.signal_in(new Uint8Array(e.data), card);
        if (r.length) ws.send(r);
        const st = c.status();
        if (st === "wrong") return no("비밀번호가 틀렸습니다.");
        if (st.startsWith("wait:")) return no(`여러 번 틀려 잠겼습니다. ${Math.ceil(st.slice(5) / 60)}분 뒤에 다시 시도해 주세요.`);
        const t = c.take_card();
        const w = t && JSON.parse(t).web;
        if (t) proved ??= now();
        if (w?.n === n) answered = true;
        if (answered && !(w?.v >= 2)) old = true;
        // 비밀번호는 맞는데 브라우저용 답이 계속 없으면 상대 프로그램이 예전 버전이다.
        if (proved && !answered && now() - proved > 8e6) return no("상대 PC의 twokdesk가 브라우저 접속을 지원하지 않는 예전 버전입니다. 상대 PC에서 새 twokdesk.exe로 바꿔 주세요.");
        if (t) note("비밀번호를 확인했습니다. 연결하는 중…");
        if (w?.n === n && !pc.remoteDescription && pc.signalingState === "have-local-offer") await pc.setRemoteDescription({ type: "answer", sdp: w.sdp }).catch((x) => no(x.message));
      };
      dc.onopen = ok;
      limit = setTimeout(() => no(c.status() === "ready" ? old ? "상대 PC에서 돌고 있는 twokdesk가 예전 버전입니다. 상대 PC에서 새 twokdesk를 열어 '조종할 수 있게 하기'를 껐다 켜 주세요." : `비밀번호는 맞지만 통로가 열리지 않습니다. ${/ srflx /.test(sdp) ? "" : "지금 네트워크가 바깥 연결을 많이 제한하는 것 같습니다. "}다른 네트워크(휴대폰 테더링 등)에서 시도해 주세요.` : "상대 PC를 찾지 못했습니다. 아이디와, 상대 PC에서 twokdesk가 켜져 있는지 확인해 주세요."), 20000);
    });
  } catch (e) {
    throw done(e);
  } finally {
    clearInterval(timer);
    clearTimeout(limit);
    ws.close();
  }
  c.open();
  return { c, pc, dc, audio, id: 0, rx: new Map(), sum: [0, 0, 0, 0], shown: 0, bytes: 0, t0: now(), files: new Map(), got: [], held: new Set(), hidden: false, cursor: "default", set: null, names: [] };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function start() {
  const me = s;
  $("login").hidden = true;
  $("view").hidden = false;
  document.title = "twokdesk — 원격 접속 중";
  screen_.focus();
  me.dc.onmessage = (e) => {
    me.c.packet(now(), new Uint8Array(e.data));
    pump(me);
  };
  me.timer = setInterval(() => pump(me), 4);
  me.pc.onconnectionstatechange = () => ["failed", "closed"].includes(me.pc.connectionState) && end("연결이 끊겼습니다.");
  me.dc.onclose = () => end("연결이 끊겼습니다.");
  me.audio.audioWorklet.addModule("audio.js").then(() => {
    me.player = new AudioWorkletNode(me.audio, "player", { numberOfInputs: 0, outputChannelCount: [2] });
    me.player.connect(me.audio.destination);
  });
  decoder(me);
}

function pump(me) {
  if (me !== s) return;
  const c = me.c;
  c.tick(now());
  if (c.connected() && !me.set) {
    me.set = { monitor: 0, fps: 60, max_mbps: 20, height: 0, mute_host: false, privacy: false, lock_on_end: false };
    // 메뉴에는 지난 접속에서 고른 값이 남아 있을 수 있어 실제 설정에 맞춘다.
    [$("height").value, $("fps").value, $("mbps").value] = [me.set.height, me.set.fps, me.set.max_mbps];
    $("mute").checked = $("privacy").checked = false;
    send({ Version: version() });
    send({ Hello: { name: "브라우저", monitors: [], mac: "", service: false } });
    send({ Set: me.set });
  }
  for (let f; (f = c.frame()); ) decode(me, f);
  for (let a; (a = c.audio()); ) me.player?.port.postMessage(a.buffer, [a.buffer]);
  for (let m; (m = c.msg()); ) message(me, JSON.parse(m));
  for (let p; (p = c.out()); ) if (me.dc.readyState === "open" && me.dc.bufferedAmount < 1 << 20) me.dc.send(p);
  if (c.dead()) end(c.said_bye() ? "상대 PC에서 연결을 끝냈습니다." : "연결이 끊겼습니다.");
}

function end(why) {
  const me = s;
  if (!me) return;
  s = null;
  clearInterval(me.timer);
  me.c.close();
  for (let p; (p = me.c.out()); ) if (me.dc.readyState === "open") me.dc.send(p);
  if (me.dec && me.dec.state !== "closed") me.dec.close();
  me.audio.close();
  setTimeout(() => me.pc.close(), 200);
  document.exitPointerLock?.();
  if (document.fullscreenElement) document.exitFullscreen();
  $("view").hidden = $("menu").hidden = $("toast").hidden = $("cursor").hidden = true;
  $("login").hidden = false;
  document.title = "twokdesk";
  note(why);
}
addEventListener("pagehide", () => end(""));

// 메시지 전송. 밀려 있으면 false
const send = (m) => (s ? s.c.send(JSON.stringify(m)) : false);

// ───────────── 화면 ─────────────

function decoder(me) {
  me.dec = new VideoDecoder({
    output(f) {
      const r = me.rx.get(f.timestamp);
      me.rx.delete(f.timestamp);
      if (screen_.width !== f.displayWidth || screen_.height !== f.displayHeight) [screen_.width, screen_.height] = [f.displayWidth, f.displayHeight];
      ctx.drawImage(f, 0, 0);
      f.close();
      if (!r) return;
      const v = [r[1], r[2], (now() - r[0]) / 1000];
      v.forEach((x, i) => (me.sum[i] += x));
      me.sum[3] += v[0] + v[1] + v[2];
      me.shown++;
    },
    error() {
      // 디코더가 멈추면 새로 만들고 처음 화면부터 다시 받는다.
      if (me === s) decoder(me), me.c.key_frame();
    },
  });
  me.dec.configure({ codec: "avc1.640034", optimizeForLatency: true });
  me.need = true;
}

function decode(me, f) {
  const { key, encode_ms, network_ms } = f;
  const data = f.data();
  f.free();
  if (me.need && !key) return;
  me.need = false;
  const timestamp = ++me.id;
  me.rx.set(timestamp, [now(), encode_ms, network_ms]);
  me.bytes += data.length;
  me.dec.decode(new EncodedVideoChunk({ type: key ? "key" : "delta", timestamp, data }));
  const t = now() - me.t0;
  if (t > 1e6 && me.shown) {
    const a = me.sum.map((x) => (x / me.shown).toFixed(1));
    me.last = { 전체: +a[3], 인코딩: +a[0], 전송: +a[1], 디코딩: +a[2], fps: Math.round((me.shown * 1e6) / t), w: screen_.width, h: screen_.height };
    $("stat").textContent = `${me.name ?? ""} ${a[3]}ms · ${me.last.fps}fps · ${((me.bytes * 8) / t).toFixed(1)}Mbps`;
    $("stat").title = `인코딩 ${a[0]} · 전송 ${a[1]} · 디코딩 ${a[2]} (모니터에 표시되는 시간은 빠짐)`;
    me.sum = [0, 0, 0, 0];
    me.shown = me.bytes = 0;
    me.t0 = now();
  }
}

// ───────────── 상대가 보낸 것 ─────────────

function message(me, m) {
  const [k, v] = typeof m === "string" ? [m] : Object.entries(m)[0];
  if (k === "Version") me.version = v;
  else if (k === "Hello") {
    me.name = v.name;
    // 버전을 보내지 않는 예전 프로그램은 1로 본다. (src/proto.rs의 VERSION)
    const host = me.version ?? 1;
    if (host < version()) toast(`상대 PC의 twokdesk가 예전 버전입니다. (상대 PC ${host}, 이 페이지 ${version()}) 상대 PC의 twokdesk.exe를 새 파일로 바꾸고 다시 켜 주세요.`);
    if (host > version()) toast(`이 페이지가 예전 버전입니다. (상대 PC ${host}, 이 페이지 ${version()}) Ctrl+F5로 새로 고침해 주세요.`);
    $("monitor").replaceChildren(...v.monitors.map((n, i) => new Option(n, i)));
  } else if (k === "Cursor") {
    me.hidden = !v.visible;
    me.pos = [v.x, v.y];
    mouseMode();
    drawCursor();
  } else if (k === "CursorShape") {
    const c = new OffscreenCanvas(v.w, v.h), g = c.getContext("2d"), d = g.createImageData(v.w, v.h);
    for (let i = 0; i < v.px.length; i += 4) [d.data[i], d.data[i + 1], d.data[i + 2], d.data[i + 3]] = [v.px[i + 2], v.px[i + 1], v.px[i], v.px[i + 3]];
    g.putImageData(d, 0, 0);
    c.convertToBlob().then((b) => {
      const r = new FileReader();
      r.onload = () => {
        screen_.style.cursor = `url(${r.result}) ${v.hot[0]} ${v.hot[1]}, default`;
        me.hot = v.hot;
        Object.assign($("cursor").style, { width: `${v.w}px`, height: `${v.h}px`, backgroundImage: `url(${r.result})` });
        drawCursor();
      };
      r.readAsDataURL(b);
    });
  } else if (k === "Notice") toast(v);
  else if (k === "ClipText") navigator.clipboard.writeText(v).catch(() => (me.clip = v));
  else if (k === "File") file(me, v);
}

function toast(t, ...nodes) {
  $("toast").replaceChildren(t, ...nodes);
  $("toast").hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => ($("toast").hidden = true), nodes.length ? 60000 : 5000);
}

// ───────────── 파일 ─────────────

function file(me, m) {
  const [k, v] = typeof m === "string" ? [m] : Object.entries(m)[0];
  if (k === "Begin") me.files.set(v.id, { name: v.name.split("/").pop(), parts: [] });
  else if (k === "Data") me.files.get(v.id)?.parts.push(new Uint8Array(v.data));
  else if (k === "Abort") me.files.delete(v.id);
  else if (k === "End" && me.files.has(v.id)) {
    me.got.push(me.files.get(v.id));
    me.files.delete(v.id);
  } else if (k === "BatchEnd" && me.got.length) {
    // 브라우저는 누르기 전에는 파일을 저장하지 못한다.
    const links = me.got.map((f) => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob(f.parts));
      a.download = a.textContent = f.name;
      return a;
    });
    me.got = [];
    toast(`파일 ${links.length}개를 받았습니다. 눌러서 저장하세요.`, ...links);
  }
}

let fileId = 1;
async function sendFiles(list) {
  const total = [...list].reduce((a, f) => a + f.size, 0) || 1;
  let sent = 0;
  const put = async (m) => {
    while (s && !send({ File: m })) await sleep(5);
    if (!s) throw "끊김";
  };
  try {
    for (const f of list) {
      const id = fileId++;
      await put({ Begin: { id, name: f.name, size: f.size, clip: false } });
      for (let at = 0; at < f.size; at += 60000) {
        const d = new Uint8Array(await f.slice(at, at + 60000).arrayBuffer());
        await put({ Data: { id, data: Array.from(d) } });
        sent += d.length;
        toast(`파일 보내는 중 ${Math.floor((sent / total) * 100)}%`);
      }
      await put({ End: { id } });
    }
    await put("BatchEnd");
    toast(`파일 ${list.length}개를 보냈습니다. 상대 PC의 다운로드\\twokdesk 폴더에 있습니다.`);
  } catch {}
}
$("file").onchange = (e) => sendFiles(e.target.files);
$("view").ondragover = (e) => e.preventDefault();
$("view").ondrop = (e) => (e.preventDefault(), sendFiles(e.dataTransfer.files));

// ───────────── 마우스 ─────────────

const game = () => s && ($("mouse").value === "2" || ($("mouse").value === "0" && s.hidden));
function mouseMode() {
  if (!game() && document.pointerLockElement) document.exitPointerLock();
  // 브라우저는 사용자가 누른 순간에만 마우스를 가둘 수 있어, 게임 모드는 화면을 한 번 눌러야 시작된다.
}
const lock = () => screen_.requestPointerLock({ unadjustedMovement: true })?.catch?.(() => screen_.requestPointerLock());

/** 원격 화면이 실제로 그려진 영역 */
function area() {
  const r = screen_.getBoundingClientRect(), k = Math.min(r.width / screen_.width, r.height / screen_.height);
  const [w, h] = [screen_.width * k, screen_.height * k];
  return { x: r.left + (r.width - w) / 2, y: r.top + (r.height - h) / 2, w, h };
}
function at(e) {
  const a = area();
  return { x: (e.clientX - a.x) / a.w, y: (e.clientY - a.y) / a.h };
}
/** 브라우저는 게임 모드에서 커서를 숨기므로, 상대 커서가 보이는 상황이면 그 위치에 직접 그린다. */
function drawCursor() {
  const on = s?.pos && s.hot && !s.hidden && !!document.pointerLockElement;
  $("cursor").hidden = !on;
  if (!on) return;
  const a = area();
  $("cursor").style.transform = `translate(${a.x + s.pos[0] * a.w - s.hot[0]}px, ${a.y + s.pos[1] * a.h - s.hot[1]}px)`;
}
document.addEventListener("pointerlockchange", drawCursor);
addEventListener("resize", drawCursor);
screen_.onpointermove = (e) => {
  if (!s) return;
  if (document.pointerLockElement) (e.movementX || e.movementY) && send({ MouseRel: { dx: Math.round(e.movementX), dy: Math.round(e.movementY) } });
  else send({ MouseAbs: at(e) });
};
const BUTTON = [0, 2, 1, 3, 4];
screen_.onpointerdown = (e) => {
  screen_.focus();
  $("menu").hidden = true;
  if (game() && !document.pointerLockElement) lock();
  else if (!document.pointerLockElement) screen_.setPointerCapture(e.pointerId), send({ MouseAbs: at(e) });
  send({ Button: { b: BUTTON[e.button], down: true } });
  clip();
};
// 여러 단추를 함께 누르면 브라우저가 pointerdown/up 대신 mousedown/up만 보내므로 두 번째부터는 여기서 받는다.
screen_.onmousedown = (e) => (e.preventDefault(), e.buttons & (e.buttons - 1) && send({ Button: { b: BUTTON[e.button], down: true } }));
screen_.onmouseup = (e) => (e.preventDefault(), send({ Button: { b: BUTTON[e.button], down: false } }));
screen_.oncontextmenu = (e) => e.preventDefault();
let wheel = [0, 0];
screen_.addEventListener("wheel", (e) => {
  e.preventDefault();
  const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1;
  wheel = [wheel[0] + e.deltaX * unit * 1.2, wheel[1] - e.deltaY * unit * 1.2];
  const [x, y] = wheel.map(Math.trunc);
  if (x || y) send({ Wheel: { x, y } }), (wheel = [wheel[0] - x, wheel[1] - y]);
}, { passive: false });

// ───────────── 키보드 ─────────────

// 물리 키 → Windows 스캔 코드. e로 시작하면 확장 키
const KEYS = Object.fromEntries((
  "Escape 1 Digit1 2 Digit2 3 Digit3 4 Digit4 5 Digit5 6 Digit6 7 Digit7 8 Digit8 9 Digit9 a Digit0 b Minus c Equal d Backspace e_ Tab f " +
  "KeyQ 10 KeyW 11 KeyE 12 KeyR 13 KeyT 14 KeyY 15 KeyU 16 KeyI 17 KeyO 18 KeyP 19 BracketLeft 1a BracketRight 1b Enter 1c ControlLeft 1d " +
  "KeyA 1e KeyS 1f KeyD 20 KeyF 21 KeyG 22 KeyH 23 KeyJ 24 KeyK 25 KeyL 26 Semicolon 27 Quote 28 Backquote 29 ShiftLeft 2a Backslash 2b " +
  "KeyZ 2c KeyX 2d KeyC 2e KeyV 2f KeyB 30 KeyN 31 KeyM 32 Comma 33 Period 34 Slash 35 ShiftRight 36 NumpadMultiply 37 AltLeft 38 Space 39 CapsLock 3a " +
  "F1 3b F2 3c F3 3d F4 3e F5 3f F6 40 F7 41 F8 42 F9 43 F10 44 NumLock x45 ScrollLock 46 Numpad7 47 Numpad8 48 Numpad9 49 NumpadSubtract 4a " +
  "Numpad4 4b Numpad5 4c Numpad6 4d NumpadAdd 4e Numpad1 4f Numpad2 50 Numpad3 51 Numpad0 52 NumpadDecimal 53 IntlBackslash 56 F11 57 F12 58 " +
  "NumpadEnter x1c ControlRight x1d NumpadDivide x35 PrintScreen x37 AltRight x38 Home x47 ArrowUp x48 PageUp x49 ArrowLeft x4b ArrowRight x4d " +
  "End x4f ArrowDown x50 PageDown x51 Insert x52 Delete x53 ContextMenu x5d"
).split(" ").reduce((a, v, i, l) => (i % 2 ? [...a, [l[i - 1], v]] : a), []).map(([k, v]) => [k, { scan: parseInt(v.replace(/[x_]/g, ""), 16), ext: v[0] === "x" }]));

// 한/영, 한자, Windows 키는 키보드마다 스캔 코드가 달라 키 이름(0x100 + 가상 키)으로 보낸다. (src/input.rs의 BY_NAME)
Object.assign(KEYS, { Hangul: { scan: 0x115, ext: false }, Hanja: { scan: 0x119, ext: false }, MetaLeft: { scan: 0x15b, ext: true }, MetaRight: { scan: 0x15c, ext: true } });

/** 어느 키인지. 한국어 키보드의 한/영은 브라우저에 따라 Lang1, 오른쪽 Alt, HangulMode로 다르게 온다. */
function nameOf(e, korean) {
  if (e.key === "HangulMode" || e.code === "Lang1" || e.keyCode === 21 || (korean && e.code === "AltRight")) return "Hangul";
  if (e.key === "HanjaMode" || e.code === "Lang2" || e.keyCode === 25) return "Hanja";
  return e.code;
}
const korean = navigator.languages.some((l) => l.startsWith("ko"));

const key = (code, down) => KEYS[code] && send({ Key: { ...KEYS[code], down } });
const typing = (e) => !s || (e.target !== screen_ && e.target !== document.body);
addEventListener("keydown", (e) => {
  if (typing(e)) return;
  e.preventDefault();
  if (e.ctrlKey && e.altKey && e.shiftKey && e.code === "KeyQ") return end("연결을 끝냈습니다.");
  if (e.ctrlKey && e.code === "KeyV" && !e.repeat) return paste(e);
  // 한/영과 한자 키는 떼는 신호가 오지 않는 브라우저가 있어 바로 뗀다.
  const k = nameOf(e, korean);
  if (k === "Hangul" || k === "Hanja") return e.repeat || (key(k, true), key(k, false));
  s.held.add(e.code);
  key(e.code, true);
}, true);
addEventListener("keyup", (e) => {
  if (!s || !s.held.delete(e.code)) return;
  e.preventDefault();
  key(e.code, false);
}, true);
const release = () => s && (s.held.clear(), send("ReleaseAll"));
addEventListener("blur", release);
document.addEventListener("visibilitychange", () => document.hidden && release());

// ───────────── 클립보드 ─────────────

/** 상대가 복사한 글자를 권한 때문에 넣지 못했으면 다음에 누를 때 다시 넣는다. */
function clip() {
  if (s?.clip) navigator.clipboard.writeText(s.clip).then(() => (s.clip = null), () => {});
}
/** 붙여넣기 전에 이 PC에서 복사한 글자를 먼저 보낸다. */
async function paste(e) {
  s.held.add(e.code);
  try {
    const t = await navigator.clipboard.readText();
    if (t && t !== s?.sentClip) {
      s.sentClip = t;
      send({ ClipText: t });
      await sleep(80);
    }
  } catch {}
  key("KeyV", true);
  if (!s?.held.has("KeyV")) key("KeyV", false);
}

// ───────────── 메뉴 ─────────────

const chord = (...k) => (k.forEach((c) => key(c, true)), k.reverse().forEach((c) => key(c, false)));
$("view").addEventListener("click", async (e) => {
  const a = e.target.dataset?.do;
  if (!a || !s) return;
  if (a === "quit") return end("연결을 끝냈습니다.");
  if (a === "menu") {
    $("menu").hidden = !$("menu").hidden;
    return e.target.setAttribute("aria-expanded", !$("menu").hidden);
  }
  if (a === "send") return $("file").click();
  if (a === "full") {
    if (document.fullscreenElement) document.exitFullscreen();
    else {
      await $("view").requestFullscreen({ navigationUI: "hide" });
      // Chrome과 Edge에서는 전체 화면일 때 Windows 키와 Alt+Tab도 상대에게 보낼 수 있다.
      await navigator.keyboard?.lock?.().catch(() => {});
    }
  }
  if (a === "keys-han") key("Hangul", true);
  if (a === "keys-win") chord("MetaLeft");
  if (a === "keys-alttab") chord("AltLeft", "Tab");
  if (a === "cad") send({ Power: "CtrlAltDel" });
  if (a === "fetch") send({ File: "Pick" });
  screen_.focus();
});
$("menu").addEventListener("change", (e) => {
  if (!s?.set || e.target.id === "file") return;
  if (e.target.id === "mouse") return mouseMode();
  s.set = { ...s.set, monitor: +$("monitor").value || 0, fps: +$("fps").value, max_mbps: +$("mbps").value, height: +$("height").value, mute_host: $("mute").checked, privacy: $("privacy").checked };
  send({ Set: s.set });
});

// 자동 확인용: 지금 상태를 읽기만 한다.
window.twokdesk = () => (s ? { connected: s.c.connected(), rtt: s.c.rtt_ms(), ...s.last } : { note: $("note").textContent });
