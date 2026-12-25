const send = (type, data = {}) => chrome.runtime.sendMessage({ to: 'bg', type, ...data }).catch(() => {});
let settings, recognition;
let timers = new Map(), finished = new Set();
let dictating = false, stopped = false, armedUntil = 0, delay = 250;
let heard = new Set(), armed = new Set(); // result indexes in this session

// Audio devices/renderers can fail in offscreen docs; never let that break recognition.
self.addEventListener('unhandledrejection', e => {
  const msg = String(e?.reason?.message || e?.reason || '');
  if (/audio|AudioContext|webaudio/i.test(msg)) { e.preventDefault(); try { disableBoost(); } catch {} }
});
self.addEventListener('error', e => {
  const msg = String(e?.message || e?.error?.message || '');
  if (/audio|AudioContext|webaudio/i.test(msg)) { e.preventDefault?.(); try { disableBoost(); } catch {} }
});

function setSettings(s) {
  const changed = settings && settings.lang !== s.lang;
  if (settings && settings.boost !== s.boost) noTrack = false;
  const wasMuted = settings?.muted;
  settings = s;
  if (s.muted && !wasMuted) {
    try { recognition?.abort(); } catch {}
    disableBoost();
    stopPlayback();
    sleep(false);
  } // releases the mic
  else if (!s.muted && wasMuted) start();
  else if (changed) { try { recognition?.stop(); } catch {} } // restarts with the new accent
}

function distance(a, b) {
  let row = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] !== b[j - 1]));
    row = next;
  }
  return row[b.length];
}

// Fuzzy match, so "hey crome" or "hey chrom" still wakes. Returns the last match.
function findWake(text) {
  const squash = t => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const wake = (settings.wakeWord || 'hey momo').trim();
  const target = squash(wake);
  const size = wake.split(/\s+/).length;
  const tol = Math.max(1, Math.floor(target.length / 4));
  const words = [...text.matchAll(/\S+/g)];
  let best = null;
  for (let i = 0; i < words.length; i++) {
    let found = null;
    for (const n of [size, size + 1, size - 1]) {
      const part = words.slice(i, i + n);
      if (n < 1 || part.length < n) continue;
      const d = distance(squash(part.join('')), target);
      if (d <= tol && (!found || d < found.d)) found = { d, n, start: part[0].index, end: part.at(-1).index + part.at(-1)[0].length };
    }
    if (found) { best = found; i += found.n - 1; }
  }
  return best;
}

function afterWake(text) {
  const m = findWake(text);
  return m ? text.slice(m.end).replace(/^[\s,.!?]+/, '') : null;
}

// Tiny generated sparkle chime (no audio files); melody follows Momo's mood.
const CHIMES = { sweet: [659, 880, 1047], playful: [784, 988, 1319], calm: [523, 659, 784], curious: [698, 880, 1175], sleepy: [440, 523, 659], hyped: [880, 1175, 1568] };
async function chime() {
  if (!settings?.chime) return;
  try {
    const sr = 8000, ms = 330, n = Math.floor(sr * ms / 1000);
    const notes = CHIMES[settings.persona] || CHIMES.sweet;
    const buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    w(36, 'data'); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) {
      const t = i / sr, k = Math.min(2, Math.floor(t / 0.105));
      const a = Math.max(0, 0.16 * (1 - (t % 0.105) / 0.12));
      v.setInt16(44 + i * 2, Math.sin(2 * Math.PI * notes[k] * t) * a * 32767, true);
    }
    const url = URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
    const a = new Audio(url);
    a.volume = 0.5;
    await a.play().catch(() => {});
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch {}
}

async function handleDictation(text, isFinal) {
  touch();
  const stop = text.match(/^(.*?)\s*\b(?:stop typing|stop dictation|stop dictating)\b[.!?]?$/i);
  const rest = afterWake(text);
  const wakeStop = rest !== null && /^stop\b/i.test(rest);
  if (!isFinal) return send('hud', { state: 'dictating', text });
  if (stop || wakeStop) {
    dictating = false;
    const head = wakeStop ? text : stop[1];
    const mark = findWake(head);
    const before = head.slice(0, mark ? mark.start : head.length).trim();
    if (before) send('dictate', { text: before + ' ' });
    return send('stopDictation');
  }
  send('dictate', { text: text + ' ' });
}

// ---------- Wake once, stay awake, sleep after quiet ----------
let awake = false, sleepTimer, consumed = new Map(); // consumed = words of each result already acted on
const SPLIT = /(?:,\s*(?:and\s+)?(?:then\s+)?|\s+(?:and then|and|then)\s+)(?=(?:open|go|visit|enter|take|search|google|look up|scroll|click|select|type|write|ask|send|close|new tab|next|previous|switch|reload|refresh|bookmark|pin|mute|press|start|stop|play|find|point|show|highlight)\b)/i;
const VERB = /^(?:open|go|visit|enter|take|look|search|google|find|play|click|type|scroll|close|switch|show|take|write|read|tell|what|where|how|who|new|next|previous|reload|refresh|bookmark|pin|mute|unmute|press|start|stop|dictate|submit|reopen|undo|duplicate|clear|select|fill|add|remove|download|copy|paste|summarize|translate|explain|remember|recall|forget|remind|set|timer|timers|focus|email|compose|sleep|simplify)\b/i;
const EXACT = /^(?:new tab|close (?:this |the )?tab|next tab|previous tab|last tab|reload|refresh|go back|go forward|scroll (?:up|down|to top|to bottom|top|bottom)|duplicate tab|pin tab|unpin tab|mute tab|unmute tab|press enter|submit|undo close|stop|cancel|start typing|dictate|timers|my notes|focus mode|start focus mode|stop focus mode)$/i;
const OPEN = /^(?:open|go to|go in|visit|click|switch to|reopen)\b/i;

function sleep(announce = true) {
  awake = false;
  clearTimeout(sleepTimer);
  send('state', { awake });
  if (announce) {
    const msg = `✓ Sleeping. Say “${settings.wakeWord}” to wake`;
    send('hud', { text: msg, state: 'done' });
  }
}
function touch() { // any activity postpones sleep
  clearTimeout(sleepTimer);
  sleepTimer = setTimeout(sleep, (settings.sleepMinutes || 10) * 60000);
}
const WAKE_LINES = {
  sweet: ['Yes? I’m here!', 'Momo is listening~', 'Hi there! What can I do for you?'],
  playful: ['Ehehe~ I’m on it!', 'Ready for an adventure!', 'Ooh, what are we doing?'],
  calm: ['Yes, I’m here.', 'Listening. Take your time.', 'Momo is here whenever you need me.'],
  curious: ['Hmm? I’m listening!', 'Ooh, tell me!', 'Yes? I’m curious~'],
  sleepy: ['Mmm... I’m here...', 'Yawn... I’m listening.', 'Mm? I’m awake~'],
  hyped: ['Yes yes yes! I’m here!', 'Woo! What are we doing?!', 'I’m ready! Let’s go!']
};
function wakeUp(opts = {}) {
  const wasAsleep = !awake;
  if (!awake) { awake = true; send('state', { awake }); }
  chime();
  touch();
  if (!opts.silent && wasAsleep && settings?.voiceReplies && settings.greetings !== false) {
    const lines = WAKE_LINES[settings.persona] || WAKE_LINES.sweet;
    speakText(lines[Math.floor(Math.random() * lines.length)]);
  } else if (opts.backchannel && wasAsleep) {
    hmm();
  }
}
// tiny "mm-hmm" acknowledgement (no audio file) so Momo feels alive while listening
function hmm() {
  if (!settings?.voiceReplies || settings?.ttsMuted) return;
  try {
    const sr = 8000, ms = 180, n = Math.floor(sr * ms / 1000), buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0,'RIFF'); v.setUint32(4,36+n*2,true); w(8,'WAVE'); w(12,'fmt '); v.setUint32(16,16,true); v.setUint16(20,1,true); v.setUint16(22,1,true);
    v.setUint32(24,sr,true); v.setUint32(28,sr*2,true); v.setUint16(32,2,true); v.setUint16(34,16,true); w(36,'data'); v.setUint32(40,n*2,true);
    for (let i=0;i<n;i++){ const t=i/sr, f=t<0.09?260:330; const a=Math.max(0,0.07*(1-t/(ms/1000))); v.setInt16(44+i*2, Math.sin(2*Math.PI*f*t)*a*32767, true); }
    const a = new Audio(URL.createObjectURL(new Blob([buf], { type: 'audio/wav' })));
    a.volume = Math.min(0.25, (settings?.ttsVolume ?? 90) / 300);
    a.play().catch(()=>{}); setTimeout(()=>{ try{URL.revokeObjectURL(a.src);}catch{} }, 800);
  } catch {}
}
async function momoLaugh() {
  if (!settings?.voiceReplies || settings?.ttsMuted) return;
  try {
    const sr = 8000, notes=[523,659,784,659,988], n=Math.floor(sr*0.34), buf=new ArrayBuffer(44+n*2), v=new DataView(buf);
    const w=(o,s)=>{for(let i=0;i<s.length;i++) v.setUint8(o+i,s.charCodeAt(i));};
    w(0,'RIFF'); v.setUint32(4,36+n*2,true); w(8,'WAVE'); w(12,'fmt '); v.setUint32(16,16,true); v.setUint16(20,1,true); v.setUint16(22,1,true);
    v.setUint32(24,sr,true); v.setUint32(28,sr*2,true); v.setUint16(32,2,true); v.setUint16(34,16,true); w(36,'data'); v.setUint32(40,n*2,true);
    for(let i=0;i<n;i++){ const t=i/sr,k=Math.min(4,Math.floor(t/0.065)); const a=Math.max(0,0.09*(1-(t%0.065)/0.075)); v.setInt16(44+i*2, Math.sin(2*Math.PI*notes[k]*t)*a*32767,true); }
    const a=new Audio(URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }))); a.volume=Math.min(0.28,(settings?.ttsVolume??90)/280);
    a.play().catch(()=>{}); setTimeout(()=>{try{URL.revokeObjectURL(a.src);}catch{}},1000);
  } catch {}
}
async function momoHum() {
  if (!settings?.voiceReplies || settings?.ttsMuted) return;
  try {
    const sr = 8000, notes=[392,440,494,523,494,440], dur=0.16, n=Math.floor(sr*dur*notes.length), buf=new ArrayBuffer(44+n*2), v=new DataView(buf);
    const w=(o,s)=>{for(let i=0;i<s.length;i++) v.setUint8(o+i,s.charCodeAt(i));};
    w(0,'RIFF'); v.setUint32(4,36+n*2,true); w(8,'WAVE'); w(12,'fmt '); v.setUint32(16,16,true); v.setUint16(20,1,true); v.setUint16(22,1,true);
    v.setUint32(24,sr,true); v.setUint32(28,sr*2,true); v.setUint16(32,2,true); v.setUint16(34,16,true); w(36,'data'); v.setUint32(40,n*2,true);
    for(let i=0;i<n;i++){ const t=i/sr,k=Math.min(notes.length-1,Math.floor(t/dur)); const local=t-k*dur; const a=Math.max(0,0.05*Math.sin(Math.PI*local/dur)); v.setInt16(44+i*2, Math.sin(2*Math.PI*notes[k]*t)*a*32767,true); }
    const a=new Audio(URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }))); a.volume=Math.min(0.2,(settings?.ttsVolume??90)/320);
    a.play().catch(()=>{}); setTimeout(()=>{try{URL.revokeObjectURL(a.src);}catch{}},1400);
  } catch {}
}

async function fire(i, command, count) {
  consumed.set(i, count);
  touch();
  if (/^(?:stop|cancel)$/i.test(command)) { send('cancel'); return; }
  if (/^(?:go to sleep|sleep|stop listening|good ?night)$/i.test(command)) { sleep(); return; }
  const parts = command.split(SPLIT).map(s => s.trim()).filter(Boolean);
  for (let p = 0; p < parts.length; p++) { // "open YouTube and search cats" runs in order
    const result = await send('command', { text: parts[p], more: p < parts.length - 1 });
    if (result?.dictate) { dictating = true; break; }
  }
}

function handle(i, text, isFinal) {
  if (dictating) return handleDictation(text, isFinal);
  const words = text.split(/\s+/).filter(Boolean);
  let from = consumed.get(i) || 0, woke = false;
  const m = findWake(text);
  if (m) {
    const upto = text.slice(0, m.end).split(/\s+/).filter(Boolean).length;
    if (upto > from) { from = upto; consumed.set(i, upto); woke = true; wakeUp(); }
  }
  const command = words.slice(from).join(' ').replace(/^[\s,.!?]+|[\s,.!?]+$/g, '');
  if (!awake) {
    // asleep: only wake word or a direct "Momo..." call can wake her
    if (!m && /^(?:momo|hey momo)\b/i.test(command)) { wakeUp({ silent: true, backchannel: true }); }
    else return;
  }
  const cleaned = command.replace(/^(?:momo|hey momo)[, ]+/i, '').trim();
  const conversational = !VERB.test(cleaned) && (/^(?:momo|hey momo)\b/i.test(command) || /[?]$|\b(i feel|i'm|i am|can we talk|let's chat|talk to me|tell me|how are you|i love|i'm bored|i'm sad|i'm tired|thank you|good morning|good night|joke|sing|roast me|miss you|lonely)\b/i.test(cleaned));
  if (!command) { if (woke) send('hud', { text: 'I’m listening' }); return; }
  if (from === 0 && !VERB.test(cleaned) && !conversational && !(!/^en/i.test(settings.lang) && words.length >= 2)) return; // ignore chatter
  if (conversational && isFinal) { hmm(); fire(i, 'momo ' + cleaned, words.length); return; }
  if (isFinal) { fire(i, command, words.length); return; }
  send('hud', { text: cleaned || command, state: 'listening' });
  // Act as soon as you pause: fixed commands almost at once, open/click a bit later, free-form after a longer pause.
  const wait = EXACT.test(command) ? 250 : OPEN.test(command) && command.split(/\s+/).length >= 2 ? 450 : 1000;
  timers.set(i, setTimeout(() => fire(i, command, words.length), wait));
}

// Quiet-voice boost: an auto-gain stage between the mic and the recognizer.
// Chrome 135+ lets recognition.start() take our processed track instead of the raw mic.
let pipe, noTrack = false;
const MAX_GAIN = { strong: 18 };
function disableBoost() {
  noTrack = true;
  try { clearInterval(pipe?.timer); } catch {}
  try { pipe?.mic?.getTracks?.().forEach(t => t.stop()); } catch {}
  try { if (pipe?.ctx && pipe.ctx.state !== 'closed') pipe.ctx.close().catch(() => {}); } catch {}
  pipe = null;
}
async function boostedTrack() {
  const mode = settings?.boost || 'off';
  if (noTrack || mode === 'off' || !MAX_GAIN[mode]) return null;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (pipe?.mic.getAudioTracks()[0]?.readyState === 'live' && pipe.ctx?.state !== 'closed') {
      if (pipe.ctx.state === 'suspended') await pipe.ctx.resume().catch(() => {});
      return pipe.out.stream.getAudioTracks()[0] || null;
    }
    if (pipe) { try { clearInterval(pipe.timer); } catch {} try { pipe.mic?.getTracks().forEach(t => t.stop()); } catch {} try { if (pipe.ctx?.state !== 'closed') await pipe.ctx.close(); } catch {} pipe = null; }
    const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const ctx = new Ctx(), src = ctx.createMediaStreamSource(mic);
    const gain = ctx.createGain(), limiter = ctx.createDynamicsCompressor(), analyser = ctx.createAnalyser(), out = ctx.createMediaStreamDestination();
    gain.gain.value = 1;
    limiter.threshold.value = -8; limiter.knee.value = 12; limiter.ratio.value = 6;
    src.connect(gain).connect(limiter).connect(out);
    src.connect(analyser);
    ctx.onstatechange = () => {
      if (ctx.state === 'closed' || ctx.state === 'interrupted') disableBoost();
    };
    await ctx.resume().catch(() => {});
    const buf = new Float32Array(analyser.fftSize);
    let floor = 0.002, g = 1;
    const timer = setInterval(() => {
      try {
        if (ctx.state !== 'running') return;
        analyser.getFloatTimeDomainData(buf);
        const rms = Math.sqrt(buf.reduce((a, v) => a + v * v, 0) / buf.length);
        floor = Math.max(0.0005, rms < floor ? rms : floor + (rms - floor) * 0.002); // tracks room noise
        if (rms > floor * 3 && rms > 0.003) { // speech: aim for a steady level
          const want = Math.min(MAX_GAIN[mode] || 1, Math.max(1, 0.1 / rms));
          g = want < g ? want : g + (want - g) * 0.1;
          gain.gain.value = g;
        }
      } catch {}
    }, 100);
    pipe = { mic, ctx, out, timer };
    return out.stream.getAudioTracks()[0] || null;
  } catch (e) {
    console.warn('Boost unavailable, falling back to plain mic:', e?.message || e);
    disableBoost();
    return null;
  }
}

async function start() {
  if (stopped || settings.muted) return;
  const track = await boostedTrack().catch(() => null);
  recognition = new webkitSpeechRecognition();
  Object.assign(recognition, { continuous: true, interimResults: true, lang: settings.lang || 'en-US', maxAlternatives: 5 });
  recognition.onresult = e => {
    delay = 250;
    if (speaking) {
      const top = e.results[e.resultIndex];
      if (top) maybeInterrupt(([...top].find(g => findWake(g.transcript)) || top[0]).transcript);
    }
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      clearTimeout(timers.get(i));
      // Use whichever guess contains the wake word.
      const text = ([...r].find(g => findWake(g.transcript)) || r[0]).transcript.trim();
      handle(i, text, r.isFinal);
    }
  };
  recognition.onerror = e => {
    if (['not-allowed', 'service-not-allowed', 'audio-capture'].includes(e.error)) {
      stopped = true;
      send('fatal', { error: e.error });
    } else if (e.error === 'network') {
      delay = Math.min(delay * 2, 10000);
    }
  };
  // onend always follows onerror, so this is the only restart path.
  recognition.onend = () => {
    timers.forEach(clearTimeout); timers = new Map(); consumed = new Map(); finished = new Set(); heard = new Set(); armed = new Set();
    // If the boosted audio track died, recreate it next time.
    if (pipe && pipe.mic?.getAudioTracks?.()[0]?.readyState !== 'live') { try { clearInterval(pipe.timer); } catch {} try { pipe.ctx?.state !== 'closed' && pipe.ctx.close(); } catch {} pipe = null; noTrack = false; }
    setTimeout(start, delay);
  };
  try { track ? recognition.start(track) : recognition.start(); }
  catch { noTrack = !!track || noTrack; setTimeout(start, 1000); }
}

function humanizeSpeechText(text) {
  let t = String(text || '')
    .replace(/^✓\s*/, 'Okay, ')
    .replace(/^⏰\s*/, '')
    .replace(/^✦\s*/, '')
    .replace(/\s*·\s*\d+\s*ms$/, '')
    .replace(/^Working:.*$/gm, '')
    .replace(/\bhttps?:\/\/\S+/g, '')
    .replace(/\bwww\.\S+/g, '')
    .replace(/[_*`#~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  // make confirmations sound human, not robotic
  t = t.replace(/^Opened\b/i, 'Okay, opened')
       .replace(/^Opening\b/i, 'Okay, opening')
       .replace(/^Scrolled\b/i, 'Okay, scrolled')
       .replace(/^Searching\b/i, 'Okay, searching')
       .replace(/^Switched tab\b/i, 'Okay, switched tabs')
       .replace(/^Tab closed\b/i, 'Okay, closed it')
       .replace(/^New tab\b/i, 'Okay, new tab')
       .replace(/^Copied\b/i, 'Copied it')
       .replace(/^I couldn't finish that\b/i, "Hmm... I couldn't finish that one")
       .replace(/^No action taken\b/i, "Hmm, I wasn't sure what to do there");
  return t;
}
function splitSpeechChunks(text) {
  const clean = humanizeSpeechText(text);
  if (!clean) return [];
  const parts = clean.match(/[^.!?\n]+[.!?…]?/g) || [clean];
  const out = [];
  let buf = '';
  for (const p of parts.map(s => s.trim()).filter(Boolean)) {
    if ((buf + ' ' + p).trim().length > 170 && buf) { out.push(buf.trim()); buf = p; }
    else buf = (buf ? buf + ' ' : '') + p;
  }
  if (buf) out.push(buf.trim());
  return out.slice(0, 6);
}
function voiceTune(lang = '', mood = 'sweet', character = 'soft-girl') {
  const isEn = /^en/i.test(lang || '');
  const moodBase = {
    sweet:   { rate: 0.95, pitch: 1.10 },
    playful: { rate: 1.01, pitch: 1.16 },
    calm:    { rate: 0.90, pitch: 1.03 },
    curious: { rate: 0.97, pitch: 1.12 },
    sleepy:  { rate: 0.86, pitch: 0.98 },
    hyped:   { rate: 1.05, pitch: 1.20 }
  }[mood] || { rate: 0.95, pitch: 1.08 };
  const chars = {
    'soft-girl':   { rate: 0.00, pitch: 0.06 },
    'big-sister':  { rate: -0.02, pitch: -0.02 },
    'soft-boy':    { rate: -0.04, pitch: -0.18 }, // softer human boy vibe
    'storyteller': { rate: -0.06, pitch: -0.06 },
    'whisper':     { rate: -0.10, pitch: -0.02 }
  }[character] || { rate: 0, pitch: 0 };
  let rate = moodBase.rate + chars.rate;
  let pitch = moodBase.pitch + chars.pitch;
  if (!isEn) { rate -= 0.03; pitch -= 0.02; }
  // tiny natural variation so it doesn't sound canned
  rate += (Math.random() - 0.5) * 0.04;
  pitch += (Math.random() - 0.5) * 0.03;
  return { rate: Math.max(0.75, Math.min(1.2, rate)), pitch: Math.max(0.75, Math.min(1.35, pitch)) };
}
function pickVoice(name, lang = '', character = 'soft-girl') {
  const voices = speechSynthesis.getVoices();
  if (!voices.length) return null;
  if (name && name !== 'auto-female') {
    const exact = voices.find(v => v.name === name);
    if (exact) return exact;
  }
  const want = /^ne/i.test(lang) ? 'ne' : /^hi/i.test(lang) ? 'hi' : /^en/i.test(lang) ? 'en' : (lang || 'en').slice(0, 2).toLowerCase();
  const matching = voices.filter(v => (v.lang || '').toLowerCase().startsWith(want));
  const pool = matching.length ? matching : voices;
  const wantBoy = character === 'soft-boy';
  const score = v => {
    const n = (v.name || '').toLowerCase(), l = (v.lang || '').toLowerCase();
    let s = 0;
    if (l.startsWith(want)) s += 30;
    if (/natural|neural|premium|enhanced|online/.test(n)) s += 45; // biggest factor for "not robotic"
    if (/google/.test(n)) s += 12;
    if (wantBoy) {
      if (/male|man|boy/.test(n)) s += 14;
      if (/aaron|reed|evan|tom|gordon|arthur|daniel|alex|rishi|prabhat|madhur/.test(n)) s += 20;
      if (/microsoft.*(guy|ryan|christopher|eric|prabhat|madhur).*(online|natural)/.test(n)) s += 40;
      if (/female|woman|girl|samantha|victoria|karen|aria|jenny|zira/.test(n)) s -= 12;
    } else {
      if (/siri/.test(n) && /female|voice 2|voice 4/.test(n)) s += 28;
      if (/samantha|victoria|karen|tessa|moira|fiona|ava|allison|susan|zoe|serena/.test(n)) s += 26;
      if (/google uk english female|google us english/.test(n)) s += 24;
      if (/microsoft.*(aria|jenny|zira|ava|sonia|libby|neerja|swara|hema|sara).*(online|natural)/.test(n)) s += 40;
      if (/microsoft.*(aria|jenny|zira|ava|sonia|libby|neerja|swara|hema|sara)/.test(n)) s += 22;
      if (/female|woman|girl/.test(n)) s += 12;
      if (/male|man|boy|daniel|alex|fred|rishi/.test(n)) s -= 18;
    }
    if (/compact/.test(n)) s -= 12;
    if (v.localService === false) s += 4; // remote voices are often higher quality
    if (v.default) s += 2;
    return s;
  };
  return pool.slice().sort((a, b) => score(b) - score(a))[0] || voices[0] || null;
}
let speaking = false, lastSpoken = '';
function setSpeaking(on) {
  if (speaking === on) return;
  speaking = on;
  send('speechState', { speaking: on });
}
function speakText(text, opts = {}) {
  if (typeof speechSynthesis === 'undefined') return false;
  const t = humanizeSpeechText(text);
  if (!t || !settings?.voiceReplies || settings?.ttsMuted) return false;
  stopPlayback();
  lastSpoken = t.toLowerCase();
  const vol = typeof opts.volume === 'number' ? Math.max(0, Math.min(1, opts.volume)) : Math.max(0, Math.min(1, (settings?.ttsVolume ?? 90) / 100));
  const segments = Array.isArray(opts.segments) && opts.segments.length ? opts.segments : null;
  const chunks = segments ? null : splitSpeechChunks(t);
  const list = segments
    ? segments.map(p => ({ text: String(p.text || '').trim(), lang: p.lang || opts.lang || settings.lang || 'en-US' })).filter(p => p.text)
    : (chunks || []).map(c => ({ text: c, lang: opts.lang || settings.lang || 'en-US' }));
  if (!list.length) return false;
  const mood = opts.mood || settings?.persona || 'sweet';
  try {
    speechSynthesis.cancel();
    list.forEach((p, i) => {
      const u = new SpeechSynthesisUtterance(String(p.text).slice(0, 240));
      const lang = p.lang || opts.lang || settings.lang || 'en-US';
      const character = opts.character || settings?.voiceCharacter || 'soft-girl';
      const v = pickVoice(opts.voiceName || settings.voiceName, lang, character);
      if (v) { u.voice = v; u.lang = v.lang || lang; } else { u.lang = lang; }
      const tune = voiceTune(lang, mood, character);
      // whisper vibe = softer
      u.rate = tune.rate; u.pitch = tune.pitch; u.volume = character === 'whisper' ? Math.max(0.15, vol * 0.65) : vol;
      u.onstart = () => setSpeaking(true);
      u.onend = () => { if (i === list.length - 1) setSpeaking(false); };
      u.onerror = () => { if (i === list.length - 1) setSpeaking(false); };
      // small natural pause between chunks
      const gap = character === 'storyteller' ? 180 : (character === 'whisper' ? 140 : 90);
      if (i === 0) speechSynthesis.speak(u);
      else setTimeout(() => { if (speaking || i === 0) speechSynthesis.speak(u); }, gap);
    });
    return true;
  } catch (e) { setSpeaking(false); return false; }
}

// Sequential WAV chunk playback (uses Audio with Blob/data URLs; avoids offscreen WebAudio renderer errors).
let audioQueue = [], audioPlaying = false, audioEl;
function stopPlayback() {
  audioQueue = [];
  if (audioEl) { try { audioEl.onended = audioEl.onerror = null; audioEl.pause(); } catch {} audioEl = null; }
  try { speechSynthesis.cancel(); } catch {}
  setSpeaking(false);
}
function pumpAudio() {
  if (audioPlaying) return;
  const next = audioQueue.shift();
  if (!next) { audioEl = null; setSpeaking(false); return; }
  audioPlaying = true;
  try {
    const a = new Audio('data:audio/wav;base64,' + next.b64);
    a.volume = typeof next.volume === 'number' ? Math.max(0, Math.min(1, next.volume)) : 0.95;
    a.onended = a.onerror = () => { audioPlaying = false; pumpAudio(); };
    audioEl = a;
    setSpeaking(true);
    a.play().catch(() => { audioPlaying = false; setSpeaking(false); });
  } catch { audioPlaying = false; pumpAudio(); }
}
function playAudio(b64, volume) { stopPlayback(); audioQueue.push({ b64, volume }); pumpAudio(); }
function playAudioChunk(b64, volume) { audioQueue.push({ b64, volume }); pumpAudio(); }

// Barge-in: if the user talks while Momo is speaking, stop playback unless it's our own echo.
function maybeInterrupt(text) {
  if (!speaking) return;
  const norm = s => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ' ').trim();
  const said = norm(text).split(/\s+/).slice(0, 3).join(' ');
  const own = norm(lastSpoken).split(/\s+/).slice(0, 3).join(' ');
  if (said && said === own) return;
  stopPlayback();
  send('interruptSpeech');
}

chrome.runtime.onMessage.addListener((msg, _, reply) => {
  if (msg.to !== 'mic') return;
  if (msg.type === 'settings') setSettings(msg.settings);
  else if (msg.type === 'speakAudio') playAudio(msg.b64, msg.volume);
  else if (msg.type === 'speakAudioChunk') playAudioChunk(msg.b64, msg.volume);
  else if (msg.type === 'stopSpeech') stopPlayback();
  else if (msg.type === 'speak') { const ok = speakText(msg.text, msg); reply?.({ ok }); return true; }
  else if (msg.type === 'momoFx' && msg.fx === 'laugh') momoLaugh();
  else if (msg.type === 'momoFx' && msg.fx === 'hum') momoHum();
  else if (msg.type === 'toggle' && settings && !settings.muted) { // hotkey or orb: talk now, or sleep
    if (awake) sleep(); else { wakeUp(); send('hud', { text: 'I’m listening' }); speakText('I am listening.', msg); }
  }
});
let port; // a quiet open connection keeps Chrome from putting the background worker to sleep
const keep = () => { port = chrome.runtime.connect({ name: 'keepalive' }); port.onDisconnect.addListener(() => setTimeout(keep, 1000)); };
keep();
setInterval(() => { try { port.postMessage(1); } catch { /* reconnects on its own */ } }, 20000);
send('getSettings').then(s => { setSettings(s); send('state', { awake: false }); start(); });
