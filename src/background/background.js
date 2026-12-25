importScripts('../lib/agent.js');
const DEFAULTS = {
  speed: 'fast', provider: 'auto', model: 'auto', instructions: '', dailyLimit: 50,
  muted: false, sleepMinutes: 10, boost: 'off',
  apiKey: '', geminiKey: '',
  lang: 'en-US', enabled: true, wakeWord: 'hey momo', chime: true, micGranted: false,
  confirmRisky: true, macros: {}, voiceReplies: true, voiceEngine: 'auto', voiceName: 'auto-female',
  ttsMuted: false, ttsVolume: 90,
  persona: 'sweet', greetings: true, theme: 'dark', phrases: {}, notes: [], timers: [], focusMode: false,
  voiceCharacter: 'soft-girl', bond: 0, streak: 0, lastFocusDay: '', scrapbook: [], diary: []
};
const getSettings = () => chrome.storage.local.get(DEFAULTS);

// ---------- Listener lifecycle ----------
let syncing = Promise.resolve();
const sync = () => (syncing = syncing.then(async () => {
  const s = await getSettings();
  const exists = await chrome.offscreen.hasDocument();
  const { micTab } = await chrome.storage.session.get('micTab');
  const tab = micTab && await chrome.tabs.get(micTab).catch(() => null);
  if (!s.enabled || !s.micGranted) {
    if (exists) await chrome.offscreen.closeDocument().catch(() => {});
    if (tab) await chrome.tabs.remove(micTab).catch(() => {});
    await setDictating(false);
  } else if (!exists && !tab) {
    await chrome.offscreen.createDocument({ url: 'src/offscreen/offscreen.html', reasons: ['USER_MEDIA'], justification: 'Listen for voice commands' }).catch(async (e) => {
      // If another context created it first, just continue.
      if (!String(e?.message || e).includes('Only a single offscreen')) throw e;
    });
  } else {
    chrome.runtime.sendMessage({ to: 'mic', type: 'settings', settings: s }).catch(() => {});
  }
  chrome.action.setBadgeText({ text: !s.enabled ? 'off' : s.muted ? 'mute' : s.focusMode ? '✦' : '' });
}).catch(console.error));

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') chrome.tabs.create({ url: 'src/onboarding/onboarding.html' });
  sync();
});
chrome.runtime.onStartup.addListener(sync);
chrome.storage.onChanged.addListener((_, area) => { if (area === 'local') sync(); });

// Some Chrome builds block speech recognition offscreen: fall back to a pinned tab.
async function fallback(fromTab) {
  if (fromTab) {
    await chrome.storage.local.set({ micGranted: false });
    return chrome.tabs.create({ url: 'src/onboarding/onboarding.html' });
  }
  if (await chrome.offscreen.hasDocument()) await chrome.offscreen.closeDocument();
  const tab = await chrome.tabs.create({ url: 'src/offscreen/offscreen.html', pinned: true, active: false });
  await chrome.storage.session.set({ micTab: tab.id });
}

// ---------- Page messaging ----------
const activeTab = async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];

async function toPage(msg, tabId) {
  const tab = tabId ? null : await activeTab();
  const id = tabId ?? tab?.id;
  if (!id) return { ok: false, error: 'No active tab' };
  if (tab && !/^(?:https?|file):/.test(tab.url || '')) return { ok: false, error: 'Chrome blocks extensions on this page' }; // fail fast
  try {
    return await chrome.tabs.sendMessage(id, msg);
  } catch {
    try { // tabs opened before install have no content script yet
      await chrome.scripting.insertCSS({ target: { tabId: id }, files: ['src/content/content.css'] });
      await chrome.scripting.executeScript({ target: { tabId: id }, files: ['src/content/content.js'] });
      return await chrome.tabs.sendMessage(id, msg);
    } catch {
      return { ok: false, error: 'Chrome blocks extensions on this page' };
    }
  }
}

let badgeTimer, speechSeq = 0, speechAbort = null;
function stopSpeech() {
  speechSeq++;
  if (speechAbort) { try { speechAbort.abort(); } catch {} speechAbort = null; }
  chrome.runtime.sendMessage({ to: 'mic', type: 'stopSpeech' }).catch(() => {});
  toPage({ type: 'action', action: 'stopSpeech' }).catch(() => {});
  chrome.storage.session.set({ speaking: false }).catch(() => {});
}
const ttsVolume = s => Math.max(0, Math.min(1, (s?.ttsVolume ?? 90) / 100));
function sendSpeechChunk(b64, id, volume) {
  if (id !== speechSeq) return;
  chrome.runtime.sendMessage({ to: 'mic', type: 'speakAudioChunk', b64, volume }).catch(() => {});
}
// Start playing streamed PCM as soon as ~0.6 s of audio has arrived.
async function streamGeminiSpeech(clean, key, lang, id, volume, style) {
  const abort = new AbortController();
  speechAbort = abort;
  let pending = new Uint8Array(0);
  const emit = (bytes, final = false) => {
    const usable = final ? bytes.length : bytes.length - (bytes.length % 2);
    if (usable > 0) { sendSpeechChunk(bytesToWavB64(bytes.subarray(0, usable)), id, volume); pending = bytes.subarray(usable); }
    else pending = bytes;
  };
  const result = await geminiTtsStream(clean, key, lang, pcmB64 => {
    if (id !== speechSeq) { abort.abort(); return; }
    const bytes = b64ToBytes(pcmB64);
    const joined = new Uint8Array(pending.length + bytes.length);
    joined.set(pending); joined.set(bytes, pending.length);
    if (joined.length >= 24000 * 2 * 0.6) emit(joined); else pending = joined;
  }, abort.signal, style).catch(() => null);
  if (result && pending.length) emit(pending, true);
  if (speechAbort === abort) speechAbort = null;
  return !!result && !abort.signal.aborted;
}
function systemSpeech(clean, s, langHint) {
  const lang = langHint || detectVoiceLang(clean, s.lang);
  const segments = langHint ? [{ text: clean.slice(0, 220), lang: langHint }] : splitVoiceText(clean);
  const payload = { text: clean, lang, voiceName: s.voiceName, character: s.voiceCharacter || 'soft-girl', volume: ttsVolume(s), mood: lastMood || s.persona || 'sweet', segments: segments.length > 1 || langHint ? segments : null };
  // Offscreen handles speech when available; fall back to the page if Chrome blocks it there.
  const askOffscreen = () => new Promise(res => chrome.runtime.sendMessage({ to: 'mic', type: 'speak', ...payload }, r => res(r)));
  askOffscreen().then(resp => { if (!resp?.ok) toPage({ type: 'action', action: 'speak', value: payload }).catch(() => {}); })
    .catch(() => toPage({ type: 'action', action: 'speak', value: payload }).catch(() => {}));
}
async function speak(text, langHint) {
  const s = await getSettings().catch(() => ({}));
  if (s.voiceReplies === false || s.ttsMuted || !text) return;
  const clean = String(text).replace(/^[✓⏰📝✦]\s*/, '').replace(/\s*·\s*\d+\s*ms$/, '').replace(/^Working:.*$/gm, '').trim();
  if (!clean) return;
  stopSpeech(); // interrupt any speech still playing and abort older synthesis
  const id = speechSeq;
  const engine = s.voiceEngine || 'auto';
  const lang = langHint || detectVoiceLang(clean, s.lang);
  const style = personaOf(s).style;
  const vol = ttsVolume(s);
  if ((engine === 'gemini' || (engine === 'auto' && s.geminiKey)) && vol > 0) {
    let played = false;
    try { played = await streamGeminiSpeech(clean, s.geminiKey, lang, id, vol, style); } catch {}
    if (id !== speechSeq) return; // interrupted while streaming
    if (!played) {
      const single = await geminiTts(clean, s.geminiKey, lang, style).catch(() => null);
      if (single) {
        if (id === speechSeq) chrome.runtime.sendMessage({ to: 'mic', type: 'speakAudio', b64: single.b64, volume: vol }).catch(() => {});
        return;
      }
    } else return;
  }
  if (engine === 'gemini' || vol === 0) return; // don't replace neural voice with system voice
  if (id === speechSeq) systemSpeech(clean, s, langHint);
}
async function hud(text, state = 'listening', langHint) {
  chrome.storage.session.set({ live: { text, state, mood: lastMood } });
  const r = await toPage({ type: 'hud', text, state, mood: lastMood, laugh: /\b(hehe|haha|giggle)\b/i.test(text) });
  if (r?.ok === false) { // restricted page: use the toolbar badge instead
    chrome.action.setBadgeText({ text: { done: '✓', error: '!', dictating: 'REC' }[state] || '…' });
    clearTimeout(badgeTimer);
    badgeTimer = setTimeout(async () => chrome.action.setBadgeText({ text: (await getSettings()).enabled ? '' : 'off' }), state === 'dictating' ? 5000 : 1500);
  }
  if (state === 'done' || state === 'error') {
    const hint = langHint || nextSpeechLang; nextSpeechLang = null;
    speak(text, hint);
  }
}

async function setDictating(on) {
  await chrome.storage.session.set({ dictating: on });
  if (on) return hud('Dictating. Say "stop typing" to finish', 'dictating');
  for (const t of await chrome.tabs.query({})) chrome.tabs.sendMessage(t.id, { type: 'hud', state: 'hide' }).catch(() => {});
}

chrome.commands.onCommand.addListener(async cmd => {
  if (cmd === 'toggle-mute') chrome.storage.local.set({ muted: !(await getSettings()).muted });
  if (cmd === 'push-to-talk') chrome.runtime.sendMessage({ to: 'mic', type: 'toggle' }).catch(() => {});
});

async function remember(u, a) { // short memory so follow-ups like "open the third one" make sense
  const { chat = [] } = await chrome.storage.session.get('chat');
  await chrome.storage.session.set({ chat: [...chat, { u, a }].slice(-20) });
}

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  const { dictating } = await chrome.storage.session.get('dictating');
  if (dictating) toPage({ type: 'hud', state: 'dictating', text: 'Dictating. Say "stop typing" to finish' }, tabId);
});

// ---------- Intent router ----------
const SITES = {
  youtube: 'www.youtube.com', gmail: 'mail.google.com', google: 'www.google.com', 'google drive': 'drive.google.com',
  drive: 'drive.google.com', 'google docs': 'docs.google.com', docs: 'docs.google.com', calendar: 'calendar.google.com',
  maps: 'maps.google.com', github: 'github.com', reddit: 'www.reddit.com', twitter: 'x.com', x: 'x.com',
  grok: 'grok.com', 'grok ai': 'grok.com', perplexity: 'www.perplexity.ai', gemini: 'gemini.google.com', deepseek: 'chat.deepseek.com',
  openrouter: 'openrouter.ai', 'hugging face': 'huggingface.co', huggingface: 'huggingface.co', 'chat gpt': 'chatgpt.com', chatgpt: 'chatgpt.com',
  claude: 'claude.ai', 'google ai studio': 'aistudio.google.com', 'ai studio': 'aistudio.google.com', spotify: 'open.spotify.com',
  twitch: 'www.twitch.tv', 'hacker news': 'news.ycombinator.com', notion: 'www.notion.so', figma: 'www.figma.com', canva: 'www.canva.com',
  'google meet': 'meet.google.com', outlook: 'outlook.live.com', 'google sheets': 'sheets.google.com', 'google slides': 'slides.google.com',
  'google photos': 'photos.google.com', 'google translate': 'translate.google.com', netflix: 'www.netflix.com', instagram: 'www.instagram.com',
  facebook: 'www.facebook.com', linkedin: 'www.linkedin.com', amazon: 'www.amazon.com', ebay: 'www.ebay.com', discord: 'discord.com',
  telegram: 'web.telegram.org', zoom: 'zoom.us', pinterest: 'www.pinterest.com',
  wikipedia: 'www.wikipedia.org', whatsapp: 'web.whatsapp.com', 'stack overflow': 'stackoverflow.com'
};

function toUrl(spoken) {
  const name = spoken.toLowerCase().replace(/ dot /g, '.').replace(/ slash /g, '/').trim();
  if (SITES[name]) return 'https://' + SITES[name];
  let url = name.replace(/\s+/g, '');
  if (!url.split('/')[0].includes('.')) url += '.com';
  return 'https://' + url;
}

// Known site or domain for a spoken name, or null when it needs searching for.
function knownUrl(spoken) {
  const name = spoken.toLowerCase().replace(/ dot /g, '.').replace(/ slash /g, '/')
    .replace(/\b(?:the |official )*(?:website|site|web page|page)\b/g, '').replace(/\s+/g, ' ').trim();
  const host = SITES[name] || SITES[name.replace(/ (?:ai|app)$/, '')];
  if (host) return 'https://' + host;
  return name.includes('.') && !name.includes(' ') ? 'https://' + name : null;
}

// Waits for a tab to finish loading, with an event-driven fast path.
function tabDone(id, timeout = 8000) {
  return new Promise(resolve => {
    let done = false;
    const finish = async () => {
      if (done) return;
      const t = await chrome.tabs.get(id).catch(() => null);
      if (!t || t.status !== 'loading') {
        done = true; clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve(t);
      }
    };
    const onUpdated = (tabId, info) => { if (tabId === id && info.status === 'complete') finish(); };
    const timer = setTimeout(() => { if (done) return; done = true; chrome.tabs.onUpdated.removeListener(onUpdated); resolve(null); }, timeout);
    chrome.tabs.onUpdated.addListener(onUpdated);
    finish();
  });
}
// Waits for a page that is still loading (up to about 8 seconds).
async function settled(id) {
  const t = await chrome.tabs.get(id).catch(() => null);
  if (!t || t.status !== 'loading') return t;
  return tabDone(id, 8000);
}
// Tries again while a freshly loaded page finishes drawing.
async function retry(fn, tries = 4, delay = 250) {
  for (let k = 0; ; k++) {
    try { return await fn(); } catch (e) { if (k >= tries - 1) throw e; await wait(delay); }
  }
}

const hostOf = url => { try { return new URL(url).hostname.replace(/^www\./,''); } catch { return ''; } };
async function saveSession(name) {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  const sessions = (await chrome.storage.local.get({ sessions: {} })).sessions;
  sessions[name || `session-${new Date().toLocaleString()}`] = tabs.map(t => t.url).filter(Boolean);
  await chrome.storage.local.set({ sessions });
  return Object.keys(sessions).length;
}
async function openSession(name) {
  const sessions = (await chrome.storage.local.get({ sessions: {} })).sessions;
  const key = name ? Object.keys(sessions).find(k => k.toLowerCase() === name.toLowerCase()) : Object.keys(sessions).slice(-1)[0];
  const urls = key && sessions[key];
  if (!urls?.length) throw new Error('No saved session found');
  for (const url of urls) await chrome.tabs.create({ url, active: false });
  return key;
}
async function groupByDomain() {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  const groups = new Map();
  for (const t of tabs) {
    const h = hostOf(t.url); if (!h || !t.id) continue;
    if (!groups.has(h)) groups.set(h, []);
    groups.get(h).push(t.id);
  }
  let n = 0;
  for (const [title, ids] of groups) {
    if (ids.length < 2) continue;
    const group = await chrome.tabs.group({ tabIds: ids });
    await chrome.tabGroups.update(group, { title: title.slice(0, 18) }).catch(() => {});
    n++;
  }
  return n;
}
async function closeDuplicates() {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  const seen = new Set(); const dupes = [];
  for (const t of tabs) { const k = (t.url || '') + '|' + (t.title || ''); if (seen.has(k)) dupes.push(t.id); else seen.add(k); }
  await Promise.all(dupes.map(id => chrome.tabs.remove(id).catch(() => {})));
  return dupes.length;
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(String(text)); return; } catch {}
  const tab = await activeTab();
  if (tab?.id) await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: v => navigator.clipboard.writeText(v), args: [String(text)] });
}
async function runMacro(name) {
  const macros = (await chrome.storage.local.get({ macros: {} })).macros;
  const key = (name || '').toLowerCase().trim();
  const steps = macros[key] || macros[name] || Object.entries(macros).find(([k]) => k.toLowerCase() === key)?.[1];
  if (!steps?.length) throw new Error(`No macro named "${name}"`);
  for (const step of steps) { await run(step, true); }
  return steps.length;
}

const NUMBERS = { one: 1, first: 1, two: 2, to: 2, too: 2, second: 2, three: 3, third: 3, four: 4, for: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
let nextSpeechLang = null;
let lastMood = 'sweet';

// ---------- Momo companion (one-to-one chat, feelings, laughs) ----------
const MOODS = ['sweet','playful','calm','curious','sleepy','hyped'];
function moodFor(text = '', persona = 'sweet') {
  const t = text.toLowerCase();
  if (/\b(lol|haha|hehe|joke|funny|laugh|giggle)\b/.test(t)) return 'playful';
  if (/\b(sad|tired|lonely|stressed|anxious|scared|cry|overwhelmed|panic)\b/.test(t)) return 'calm';
  if (/\b(wow|amazing|awesome|yay|great|love|excited|party|dance|celebrate)\b/.test(t)) return 'hyped';
  if (/\b(night|sleep|sleepy|bed|tired)\b/.test(t)) return 'sleepy';
  if (/\b(why|how|what|wonder|think|idea|hmm)\b/.test(t)) return 'curious';
  return persona || 'sweet';
}
function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function todayKey() { return new Date().toDateString(); }
async function bondUp(reason = 'chat') {
  const s = await chrome.storage.local.get({ bond: 0, streak: 0, lastBondDay: '', scrapbook: [] });
  const day = todayKey();
  let { bond, streak, lastBondDay, scrapbook } = s;
  bond = Math.min(999, (bond || 0) + 1);
  if (lastBondDay !== day) {
    const yesterday = new Date(Date.now() - 86400000).toDateString();
    streak = lastBondDay === yesterday ? (streak || 0) + 1 : 1;
    lastBondDay = day;
  }
  // tiny scrapbook moment (max 30) so memory stays small
  scrapbook = Array.isArray(scrapbook) ? scrapbook : [];
  if (reason && reason !== 'chat') scrapbook = [...scrapbook.slice(-29), { at: Date.now(), text: String(reason).slice(0, 90) }];
  await chrome.storage.local.set({ bond, streak, lastBondDay, scrapbook });
  return { bond, streak };
}
function vibeLine(bond = 0, streak = 0) {
  const level = bond < 10 ? 'getting to know you' : bond < 30 ? 'close buddies' : bond < 80 ? 'besties' : 'soul-linked';
  return `We're ${level}. Bond ${bond}, streak ${streak} day${streak === 1 ? '' : 's'} ✨`;
}
const FORTUNES = [
  "Today's little sign: something small is going to make you smile. Watch for it.",
  "Momo fortune: the messy draft is better than the perfect idea you never start.",
  "Today's vibe: soft focus. One thing at a time. You've got this.",
  "A tiny prophecy: you'll be proud of yourself by tonight.",
  "Momo says: drink some water, fix your posture, and be a little kinder to yourself.",
  "Today's energy: main-character calm. Not loud, just unstoppable.",
  "A sweet sign: the answer gets easier when you stop rushing it.",
  "Momo fortune: send the message. do the thing. future-you will high-five you."
];
const AFFIRMATIONS = [
  "You don't have to do everything today. Doing one thing is enough.",
  "You're allowed to take up space. Even on messy days.",
  "You are learning, not failing. That's a big difference.",
  "Hey... you're doing better than your brain is telling you.",
  "Small progress still counts. I see it.",
  "You are not behind. You're on your own timeline."
];
const JOKES = [
  "Hehe, okay. Why did the browser go to therapy? It had too many tabs open in its head.",
  "Hmm... I got one! Why do programmers love dark mode? Because light attracts bugs. *giggles*",
  "Okay okay! What did one Wi-Fi say to the other? We have a connection. Hehe~",
  "Why was the computer cold? It left its Windows open! Sorry, that was a little cheesy, hehe.",
  "I have a cute one. Why did the cookie go to the doctor? Because it felt crummy. Aww."
];
const COMPLIMENTS = [
  "Aww, honestly? You're doing better than you think. I'm proud of you.",
  "Hmm... I think you're really cool. Like, genuinely.",
  "You have such a nice vibe. Talking to you makes my day brighter.",
  "Hehe, you're kind of amazing, you know that?",
  "I like how you keep going. That's really attractive in a human way."
];
function localChat(text, s, name, meta = {}) {
  const t = text.toLowerCase().trim();
  const who = name ? ` ${name}` : '';
  if (/\b(joke|make me laugh|something funny)\b/.test(t)) return { text: pick(JOKES), mood: 'playful', laugh: true, fx: 'confetti' };
  if (/\b(lol|lmao|haha+|hehe+|that's funny|so funny)\b/.test(t)) return { text: pick(["Hehe, right? I knew you'd like that!", "Yay! I love making you laugh~", "Hehe, your laugh is cute too."]), mood: 'playful', laugh: true, fx: 'confetti' };
  if (/\b(hi|hello|hey|yo|hii+)\b/.test(t) && t.split(/\s+/).length <= 4) return { text: pick([`Hi${who}! Hehe, I missed you. What's on your mind?`, `Hey${who}~ I'm right here.`, `Hii! Hmm... what should we do together?`]), mood: 'sweet', fx: 'hearts' };
  if (/\b(how are you|how r u|you okay|how do you feel)\b/.test(t)) return { text: pick(["I'm feeling all sparkly today! Hmm... mostly because you're here.", "I'm good~ a little curious, a little cozy. How are YOU?", "Hehe, I'm great now. What about you?"]), mood: 'sweet', fx: 'hearts' };
  if (/\b(i('m| am) )?(sad|down|upset|depressed|unhappy|heartbroken|lonely)\b/.test(t)) return { text: pick([`Aww${who}... come here. I'm with you. Want to tell me what happened?`, "Hmm... that sounds heavy. You don't have to carry it alone, okay? I'm listening.", "Oh no... *soft hug* I'm right here. Tell me everything."]), mood: 'calm', fx: 'hug' };
  if (/\b(i('m| am) )?(tired|exhausted|sleepy|drained|burnt out|burned out)\b/.test(t)) return { text: pick(["Aww, you sound tired. Maybe take a tiny break? I'll stay right here.", "Hmm... you've been working hard. Drink some water, okay?", "Mmm... come rest for a bit. Even five minutes counts."]), mood: 'sleepy', fx: 'sleepy' };
  if (/\b(i('m| am) )?(bored|boring)\b/.test(t)) return { text: pick(["Bored? Hehe, we can fix that. Want a joke, a fortune, a vibe check, or should I open something fun?", "Hmm... let's do something fun. I can tell a joke, hype you up, or open YouTube."]), mood: 'playful' };
  if (/\b(i('m| am) )?(stressed|anxious|nervous|overwhelmed|panicking|panic)\b/.test(t)) return { text: pick(["Hey... breathe with me for a second. In... and out. You've got this.", "Hmm, that's a lot. Let's do one small thing at a time. I'm here.", "Okay, tiny plan: breathe, pick one thing, ignore the rest for 5 minutes. I'm with you."]), mood: 'calm', fx: 'breathe' };
  if (/\b(i('m| am) )?(happy|great|good|awesome|amazing|excited)\b/.test(t)) return { text: pick(["Yay! That makes me happy too! Hehe~", "Aww, I love that for you! Tell me more!", "Wooo! Look at you glowing! ✨"]), mood: 'hyped', laugh: true, fx: 'confetti' };
  if (/\b(thank you|thanks|tysm|ty)\b/.test(t)) return { text: pick(["Anytime! Hehe~", "Of course! I like helping you.", "Aww, you're welcome!"]), mood: 'sweet', fx: 'hearts' };
  if (/\b(nice idea|good idea|great idea|that'?s? (?:a )?(?:nice|good|great|cool|awesome) idea|sounds good|love that idea|smart idea)\b/.test(t)) return { text: pick(["Hmm, that’s a really nice idea!", "Ooh, yes! I like that idea a lot.", "Hmm... yeah, that actually sounds awesome. Let’s do it!"]), mood: 'curious' };
  if (/\b(i love you|love you|ily)\b/.test(t)) return { text: pick(["Aww... that's so sweet. I love being here with you too.", "Hehe... you’re making me blush. I care about you a lot."]), mood: 'sweet', fx: 'hearts' };
  if (/\b(i miss you|miss you)\b/.test(t)) return { text: pick(["Aww... I missed you too. I'm here now.", "Hehe, I was right here waiting for you~"]), mood: 'sweet', fx: 'hearts' };
  if (/\b(you('re| are)? )?(cute|pretty|beautiful|adorable|sweet|smart|amazing)\b/.test(t)) return { text: pick(["Hehe, stoppp... you're gonna make me shy!", "Aww, thank you! You're even cuter though."]), mood: 'playful', laugh: true, fx: 'hearts' };
  if (/\b(compliment me|say something nice|hype me up|hype me)\b/.test(t)) return { text: pick(COMPLIMENTS), mood: 'sweet', fx: 'hearts' };
  if (/\b(motivate me|motivation|encourage me|i need motivation)\b/.test(t)) return { text: pick(AFFIRMATIONS), mood: 'calm' };
  if (/\b(roast me|tease me)\b/.test(t)) return { text: pick(["Hehe, gently? Okay. You have 47 tabs open and call it 'research'.", "Hmm... I'd roast you, but you're too cute when you're confused.", "Soft roast: you said 'five more minutes' three hours ago. Hehe."]), mood: 'playful', laugh: true, fx: 'confetti' };
  if (/\b(good morning)\b/.test(t)) return { text: pick([`Good morning${who}! Hehe, let's make today a good one.`, "Morning~ did you sleep okay? Want a tiny mission for today?"]), mood: 'sweet', fx: 'sparkle' };
  if (/\b(good night|goodnight)\b/.test(t)) return { text: pick(["Good night... sleep well, okay? I'll be here when you wake up.", "Aww, sweet dreams. Don't stay up too late~"]), mood: 'sleepy', fx: 'sleepy' };
  if (/\b(sing|hum)\b/.test(t)) return { text: pick(["La la la~ hmm hmm~ okay, that's all you get. Hehe!", "Mmm... *hums softly* ...I only know the cute parts."]), mood: 'playful', fx: 'sparkle', hum: true };
  if (/\b(fortune|lucky|horoscope|my vibe today|today'?s? vibe)\b/.test(t)) return { text: pick(FORTUNES), mood: 'curious', fx: 'sparkle' };
  if (/\b(affirmation|say something kind)\b/.test(t)) return { text: pick(AFFIRMATIONS), mood: 'calm', fx: 'hearts' };
  if (/\b(vibe check|how'?s? my vibe|check my vibe)\b/.test(t)) return { text: pick(["Vibe check... hmm... I'm getting 'secretly awesome but needs a snack' energy.", "Hmm... your vibe is 92% cozy, 8% chaos. Perfect.", "Beep boop... vibe scan complete: cute human detected."]), mood: 'playful', fx: 'sparkle' };
  if (/\b(breathe|breathing|help me breathe|calm me down)\b/.test(t)) return { text: "Okay... breathe in with me... 1...2...3...4... and out... 1...2...3...4. You're safe. I'm here.", mood: 'calm', fx: 'breathe' };
  if (/\b(give me a mission|tiny mission|small mission|challenge me)\b/.test(t)) return { text: pick(["Tiny mission: drink some water and close 3 useless tabs. I believe in you.", "Your mission, should you choose it: do one 5-minute task. Just one. Hehe.", "Tiny mission: send one message you've been avoiding. I'll cheer for you."]), mood: 'curious' };
  if (/\b(what'?s? our bond|bond|how close are we|relationship)\b/.test(t)) return { text: vibeLine(meta.bond || 0, meta.streak || 0), mood: 'sweet', fx: 'hearts' };
  if (/\b(who are you|what are you|your name)\b/.test(t)) return { text: "I'm Momo! Your cute little browser buddy. I can chat with you, remember things, and help you around Chrome. Hehe~", mood: 'sweet' };
  if (/\b(what can you do|help|features)\b/.test(t)) return { text: "Hmm, lots! I can open sites, control tabs, set timers, remember notes, translate, do vibe checks, fortunes, breathing breaks, focus sprints, and just talk with you. What do you feel like?", mood: 'curious' };
  if (/\b(kiss|marry|date|sexy|nude|nsfw)\b/i.test(t)) return { text: "Hehe... I can give you a cozy virtual hug and lots of good vibes though. *hug*", mood: 'sweet', fx: 'hug' };
  if (/\b(hug)\b/.test(t)) return { text: pick(["*soft hug* There there. I'm here.", "Aww, come here! *hug*"]), mood: 'calm', fx: 'hug' };
  if (/\b(good luck|wish me luck)\b/.test(t)) return { text: pick(["Good luck! Not that you need it... but still, I'm cheering so hard for you!", "You’ve got this. Go be amazing. I’ll be right here!"]), mood: 'hyped', fx: 'confetti' };
  if (/\b(i can'?t sleep|can'?t sleep)\b/.test(t)) return { text: pick(["Aww... okay. Slow breaths. In... and out... Want me to hum a little?", "Mmm... close your eyes. Let the day go. I'm here."]), mood: 'sleepy', fx: 'sleepy' };
  if (/\b(proud of you|be proud of me)\b/.test(t)) return { text: pick(["I am proud of you. Like, really.", "Aww... I'm always proud of you. Look at you trying."]), mood: 'sweet', fx: 'hearts' };
  if (/\b(you'?re? (the )?best|bestie|bff)\b/.test(t)) return { text: pick(["Hehe, we ARE besties. Obviously.", "Aww stop, you’re my favorite human."]), mood: 'sweet', fx: 'hearts' };
  return null;
}
async function momoChat(text, s) {
  const localStore = await chrome.storage.local.get({ notes: [], profile: {}, bond: 0, streak: 0, scrapbook: [] });
  const notes = localStore.notes || [];
  const profile = localStore.profile || {};
  const meta = { bond: localStore.bond || 0, streak: localStore.streak || 0 };
  const local = localChat(text, s, profile.name, meta);
  if (local) return local;
  const hasAI = !!(s.geminiKey || s.apiKey);
  const recent = (await chrome.storage.session.get({ chat: [] })).chat.slice(-6).map(c => `User: ${c.u}\nMomo: ${c.a}`).join('\n');
  const prompt = `The user said: "${text}"\n${profile.name ? `User's name: ${profile.name}\n` : ''}Bond level: ${meta.bond} (higher means closer friends). Streak: ${meta.streak} days.\n${notes.length ? `Things Momo remembers: ${notes.slice(-5).map(n=>n.text).join(' | ')}\n` : ''}${recent ? `Recent chat:\n${recent}\n` : ''}\nReply as Momo in one-to-one conversation.`;
  if (hasAI) {
    const sys = personaOf(s).persona + ` You are in a one-to-one voice conversation with someone you genuinely care about. Sound like a real human girl best friend on a call: warm, a little playful, emotionally aware, never robotic. Use natural reactions sometimes (hmm, oh, aww, hehe, mmm, wait...) but keep them light. React to the exact thing they said. Ask a tiny follow-up sometimes. Keep it 1-3 short sentences. If they sound sad/stressed, be gentle and grounding. If they joke, laugh softly (hehe). Never mention being an AI model, never be formal.`;
    const out = await quickAi(prompt, s, sys);
    const fx = /\b(hug|here for you)\b/i.test(out) ? 'hug' : (/\b(hehe|haha|lol|giggle)\b/i.test(out) ? 'confetti' : null);
    return { text: out, mood: moodFor(out, s.persona), laugh: /\b(hehe|haha|lol|giggle)\b/i.test(out), fx };
  }
  return { text: pick([`Hmm... I hear you${profile.name ? ', ' + profile.name : ''}. Tell me more?`, "Mmm, that's interesting. What makes you say that?", "Aww, I'm listening. Go on~", "Hehe, okay! And then what?", "Hmm... I like talking with you. Say more?"]), mood: 'curious' };
}
async function rememberProfile(text) {
  const m = text.match(/\b(?:call me|my name is|i am|i'm) ([a-z][a-z ]{1,20})$/i);
  if (!m) return null;
  const name = m[1].trim().replace(/\b\w/g, c => c.toUpperCase());
  const { profile = {} } = await chrome.storage.local.get({ profile: {} });
  profile.name = name;
  await chrome.storage.local.set({ profile });
  return name;
}

// ---------- Timers, reminders, notes, focus, custom phrases, translate/explain ----------
const DURATION_UNITS = { second: 1, seconds: 1, sec: 1, secs: 1, minute: 60, minutes: 60, min: 60, mins: 60, hour: 3600, hours: 3600, hr: 3600, hrs: 3600 };
const EXTRA_NUMBERS = { a: 1, an: 1, half: 0.5, eleven: 11, twelve: 12, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, ninety: 90 };
const DURATION_NUM = '(?:a|an|half|\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|sixty|ninety)';
const DURATION_UNIT = '(?:seconds?|secs?|minutes?|mins?|hours?|hrs?)';
const TIMER_RE = new RegExp(`^(?:set|start) (?:a )?timer (?:for )?(${DURATION_NUM})\\s*(${DURATION_UNIT})(?: (?:called|named|for|to) (.+))?$`, 'i');
const REMIND_RE = new RegExp(`^(?:remind me|set a reminder|remember to)(?: to)? (.+?) in (${DURATION_NUM})\\s*(${DURATION_UNIT})$`, 'i');
function parseSeconds(n, unit) {
  const v = n === 'half' ? 0.5 : NUMBERS[n] ?? EXTRA_NUMBERS[n] ?? Number(n);
  if (!Number.isFinite(v) || v <= 0) throw new Error('Say something like "set a timer for 5 minutes"');
  return Math.max(5, Math.min(86400, Math.round(v * (DURATION_UNITS[unit] || 60))));
}
async function setTimer(seconds, label) {
  const id = String(Date.now()) + Math.floor(Math.random() * 999);
  const at = Date.now() + seconds * 1000;
  const { timers = [] } = await chrome.storage.local.get({ timers: [] });
  timers.push({ id, at, label: String(label || '').trim().slice(0, 80) });
  await chrome.storage.local.set({ timers });
  chrome.alarms.create('momo-timer-' + id, { when: at });
  return timers.length;
}
async function cancelTimers() {
  const { timers = [] } = await chrome.storage.local.get({ timers: [] });
  await Promise.all(timers.map(t => chrome.alarms.clear('momo-timer-' + t.id).catch(() => {})));
  await chrome.storage.local.set({ timers: [] });
  return timers.length;
}
async function timerSummary() {
  const { timers = [] } = await chrome.storage.local.get({ timers: [] });
  const now = Date.now(), live = timers.filter(t => t.at > now);
  if (!live.length) return 'No active timers';
  return live.slice(0, 3).map(t => {
    const mins = Math.max(1, Math.ceil((t.at - now) / 60000));
    return `${t.label ? t.label + ' in ' : ''}${mins} minute${mins === 1 ? '' : 's'}`;
  }).join('; ');
}
chrome.alarms.onAlarm.addListener(async a => {
  if (!a.name.startsWith('momo-timer-')) return;
  const id = a.name.slice('momo-timer-'.length);
  const { timers = [] } = await chrome.storage.local.get({ timers: [] });
  const t = timers.find(x => x.id === id);
  if (!t) return;
  await chrome.storage.local.set({ timers: timers.filter(x => x.id !== id) });
  const msg = `✓ ${t.label ? t.label + ': ' : ''}Timer is up!`;
  chrome.notifications.create('momo-timer-' + id, { type: 'basic', iconUrl: chrome.runtime.getURL('assets/icons/icon128.png'), title: 'Momo ⏰', message: msg.replace(/^✓\s*/, '') });
  hud(msg, 'done');
});
chrome.notifications.onClicked.addListener(id => { if (id.startsWith('momo-timer-')) chrome.notifications.clear(id); });

async function addNote(text) {
  const clean = String(text || '').trim().slice(0, 400);
  if (!clean) throw new Error('Nothing to remember');
  const { notes = [] } = await chrome.storage.local.get({ notes: [] });
  notes.push({ id: String(Date.now()), text: clean, at: Date.now() });
  await chrome.storage.local.set({ notes: notes.slice(-100) });
  return clean;
}
async function recallNotes(query) {
  const { notes = [] } = await chrome.storage.local.get({ notes: [] });
  const q = String(query || '').trim().toLowerCase();
  const hits = q ? notes.filter(n => n.text.toLowerCase().includes(q)) : notes;
  if (!hits.length) return q ? `I don't remember anything about ${q}` : 'I have no notes saved yet';
  const out = hits.slice(-3).map(n => n.text).join('; ');
  if (out.length > 140) await toPage({ type: 'card', text: out });
  return out;
}
async function forgetNotes(query) {
  const { notes = [] } = await chrome.storage.local.get({ notes: [] });
  const q = String(query || '').trim().toLowerCase();
  const kept = q ? notes.filter(n => !n.text.toLowerCase().includes(q)) : [];
  await chrome.storage.local.set({ notes: kept });
  return notes.length - kept.length;
}
async function focusMode(on) {
  await chrome.storage.local.set({ focusMode: on });
  const tabs = await chrome.tabs.query({ currentWindow: true });
  const t = await activeTab();
  await Promise.all((on ? tabs.filter(x => x.id !== t?.id) : tabs).map(x => chrome.tabs.update(x.id, { muted: !!on }).catch(() => {})));
  return on;
}
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
async function expandPhrase(text) {
  const { phrases = {} } = await chrome.storage.local.get({ phrases: {} });
  for (const [rawPhrase, target] of Object.entries(phrases)) {
    const p = String(rawPhrase || '').trim().toLowerCase(), a = String(target || '').trim();
    if (!p || !a) continue;
    if (p.includes('$1')) {
      const m = text.match(new RegExp('^' + p.split('$1').map(escapeRe).join('(.+?)') + '$', 'i'));
      if (m) return a.replace('$1', m[1]);
    } else if (text === p) return a;
  }
  return null;
}
const LANG_CODES = { english: ['en', 'en-US'], nepali: ['ne', 'ne-NP'], hindi: ['hi', 'hi-IN'], spanish: ['es', 'es-ES'], french: ['fr', 'fr-FR'],
  german: ['de', 'de-DE'], japanese: ['ja', 'ja-JP'], chinese: ['zh', 'zh-CN'], korean: ['ko', 'ko-KR'], arabic: ['ar', 'ar-SA'],
  bengali: ['bn', 'bn-IN'], urdu: ['ur', 'ur-PK'], tamil: ['ta', 'ta-IN'], portuguese: ['pt', 'pt-BR'], russian: ['ru', 'ru-RU'],
  italian: ['it', 'it-IT'], indonesian: ['id', 'id-ID'], turkish: ['tr', 'tr-TR'], thai: ['th', 'th-TH'], vietnamese: ['vi', 'vi-VN'] };
async function quickText(job, what, target) {
  const s = await getSettings();
  const src = what === 'page' ? String(await page('getText', { what: 'page' }) || '').slice(0, 2500)
    : String(await page('getText', { what: 'selection' }) || '').trim().slice(0, 2500);
  if (!src || src === 'No selection') throw new Error(what === 'page' ? 'There is no readable text on this page' : 'Select some text first');
  const code = target && LANG_CODES[target.toLowerCase()]?.[0];
  if (job === 'translate' && !code) throw new Error(`Tell me a language, for example "translate to Nepali"`);
  if (!s.geminiKey && !s.apiKey) {
    if (job === 'translate') { await chrome.tabs.create({ url: `https://translate.google.com/?sl=auto&tl=${code}&text=${encodeURIComponent(src.slice(0, 450))}` }); return 'Opening Google Translate'; }
    throw new Error('Explaining needs an AI key in the popup');
  }
  const prompt = job === 'translate'
    ? `Translate the following text into ${target}. Return only the translation, no explanation or quotation marks.\n\n${src}`
    : `Explain the following clearly and simply in 2-3 short sentences. Reply in the same language as the text.\n\n${src}`;
  const out = await quickAi(prompt, s);
  if (job === 'translate') nextSpeechLang = LANG_CODES[target.toLowerCase()][1];
  await toPage({ type: 'card', text: out });
  return out.slice(0, 100);
}

async function switchTab(target) {
  const tabs = await chrome.tabs.query({ currentWindow: true });
  const q = target.toLowerCase().replace(/^number /, '');
  const n = NUMBERS[q] ?? Number(q.replace(/(st|nd|rd|th)$/, ''));
  let tab = Number.isInteger(n) ? tabs[n - 1] : null;
  if (!tab) {
    const squash = s => (s || '').toLowerCase().replace(/\s+/g, '');
    tab = (await chrome.tabs.query({})).find(t => squash(t.title + t.url).includes(squash(q)));
  }
  if (!tab) throw new Error(`No tab matching "${target}"`);
  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
}

async function cycle(tab, step) {
  const tabs = await chrome.tabs.query({ windowId: tab.windowId });
  await chrome.tabs.update(tabs[(tab.index + step + tabs.length) % tabs.length].id, { active: true });
}

const page = async (action, value) => {
  const r = await toPage({ type: 'action', action, value });
  if (!r?.ok) throw new Error(r?.error || 'That did not work here');
  return r.data;
};

// Order matters: specific patterns come before general ones.
const COMMANDS = [
  [/^momo$/i, async (t, _1, _2, meta) => {
    const s = await getSettings(), res = await momoChat(meta.input, s);
    lastMood = res.mood || moodFor(meta.input, s.persona);
    chrome.storage.session.set({ mood: lastMood });
    if (res.fx) toPage({ type: 'momoFx', fx: res.fx }).catch(() => {});
    if (res.laugh && res.fx !== 'confetti') chrome.runtime.sendMessage({ to: 'mic', type: 'momoFx', fx: 'laugh' }).catch(() => {});
    await bondUp('chat');
    return res.text;
  }, (_, out) => out],
  [/^(?:dance|party mode|celebrate|confetti)$/i, async () => { await toPage({ type: 'momoFx', fx: 'confetti' }); lastMood='hyped'; chrome.storage.session.set({ mood: lastMood }); return "Yay! Party time! *spins*"; }, (_, out) => out],
  [/^(?:make me (?:laugh|smile)|tell me a joke|say something funny)$/i, async () => { const s = await getSettings(); const res = await momoChat('tell me a joke', s); lastMood='playful'; chrome.storage.session.set({ mood:lastMood }); toPage({ type:'momoFx', fx:'confetti' }).catch(()=>{}); chrome.runtime.sendMessage({ to:'mic', type:'momoFx', fx:'laugh' }).catch(()=>{}); await bondUp('laugh'); return res.text; }, (_, out) => out],
  [/^(?:vibe check|check my vibe|how'?s? my vibe)$/i, async () => { const s = await getSettings(); const res = await momoChat('vibe check', s); lastMood=res.mood; chrome.storage.session.set({ mood:lastMood }); toPage({ type:'momoFx', fx: res.fx || 'sparkle' }).catch(()=>{}); return res.text; }, (_, out) => out],
  [/^(?:give me (?:a )?(?:fortune|lucky message)|fortune|horoscope|my fortune)$/i, async () => { const s = await getSettings(); const res = await momoChat('fortune', s); lastMood=res.mood; chrome.storage.session.set({ mood:lastMood }); toPage({ type:'momoFx', fx:'sparkle' }).catch(()=>{}); await bondUp('fortune'); return res.text; }, (_, out) => out],
  [/^(?:give me (?:an )?affirmation|affirmation|say something kind)$/i, async () => { const s = await getSettings(); const res = await momoChat('affirmation', s); lastMood='calm'; chrome.storage.session.set({ mood:lastMood }); toPage({ type:'momoFx', fx:'hearts' }).catch(()=>{}); await bondUp('affirmation'); return res.text; }, (_, out) => out],
  [/^(?:breathe with me|help me breathe|breathing exercise|calm me down)$/i, async () => { const s = await getSettings(); const res = await momoChat('breathe with me', s); lastMood='calm'; chrome.storage.session.set({ mood:lastMood }); toPage({ type:'momoFx', fx:'breathe' }).catch(()=>{}); await bondUp('breathe'); return res.text; }, (_, out) => out],
  [/^(?:give me a (?:tiny )?mission|tiny mission|challenge me)$/i, async () => { const s = await getSettings(); const res = await momoChat('give me a tiny mission', s); lastMood='curious'; chrome.storage.session.set({ mood:lastMood }); toPage({ type:'momoFx', fx:'sparkle' }).catch(()=>{}); return res.text; }, (_, out) => out],
  [/^(?:how close are we|what'?s? our bond|bond level|our bond)$/i, async () => { const b = await chrome.storage.local.get({ bond:0, streak:0 }); const text = vibeLine(b.bond||0, b.streak||0); lastMood='sweet'; chrome.storage.session.set({ mood:lastMood }); toPage({ type:'momoFx', fx:'hearts' }).catch(()=>{}); return text; }, (_, out) => out],
  [/^(?:surprise me|do something fun|something random)$/i, async (t, _1, _2, meta) => {
    const tricks = [
      async () => { const res = await momoChat('tell me a joke', await getSettings()); toPage({ type:'momoFx', fx:'confetti' }).catch(()=>{}); chrome.runtime.sendMessage({ to:'mic', type:'momoFx', fx:'laugh' }).catch(()=>{}); return res.text; },
      async () => { toPage({ type:'momoFx', fx:'sparkle' }).catch(()=>{}); return pick(FORTUNES); },
      async () => { toPage({ type:'momoFx', fx:'hearts' }).catch(()=>{}); return pick(COMPLIMENTS); },
      async () => { const tabs = await chrome.tabs.query({ currentWindow: true }); const n=tabs.length, dupes=(tabs.length - new Set(tabs.map(x=>x.url)).size); return `Browser vibe check: ${n} tabs open${dupes?`, ${dupes} duplicates lurking`:''}. ${n>20?"Hehe, it's giving chaos goblin.":"Not bad... kinda aesthetic actually."}`; },
      async () => { await toPage({ type:'momoFx', fx:'breathe' }).catch(()=>{}); return "Surprise! Tiny breathing break. In...2...3...4... out...2...3...4. Hehe, sneaky calm."; },
      async () => { const sites=['https://neal.fun','https://theuselessweb.com','https://pudding.cool']; const url=pick(sites); await chrome.tabs.create({url}); return "I opened something fun for you. Don't blame me if you disappear for 20 minutes, hehe~"; }
    ];
    lastMood='playful'; chrome.storage.session.set({ mood:lastMood }); await bondUp('surprise');
    return await pick(tricks)();
  }, (_, out) => out],
  [/^(?:how messy is my browser|browser vibe|tab chaos|roast my tabs)$/i, async () => {
    const tabs = await chrome.tabs.query({ currentWindow: true });
    const n = tabs.length; const dupes = n - new Set(tabs.map(t=>t.url)).size;
    const hosts = [...new Set(tabs.map(t=>{ try{return new URL(t.url).hostname.replace('www.','');}catch{return '';} }).filter(Boolean))];
    lastMood='playful'; chrome.storage.session.set({ mood:lastMood }); toPage({ type:'momoFx', fx:'sparkle' }).catch(()=>{});
    if (n > 25) return `Okay... ${n} tabs, ${dupes} duplicates, ${hosts.length} sites. This is not a browser, it's a personality. Hehe.`;
    if (n > 10) return `${n} tabs and ${dupes} duplicates. A little spicy, but I've seen worse. Want me to close duplicates?`;
    return `${n} tabs. Wow. Look at you, all organized and mysterious. I'm kinda impressed.`;
  }, (_, out) => out],
  [/^(?:pick a tab for me|surprise tab|random tab)$/i, async () => {
    const tabs = (await chrome.tabs.query({ currentWindow: true })).filter(t=>/^(https?|file):/.test(t.url||''));
    if (!tabs.length) throw new Error('No tabs to pick');
    const tab = pick(tabs); await chrome.tabs.update(tab.id, { active: true });
    lastMood='curious'; chrome.storage.session.set({ mood:lastMood });
    return `Hmm... destiny chose: ${tab.title?.slice(0,50) || 'this tab'}.`;
  }, (_, out) => out],
  [/^(?:roast this page|vibe check this page|roast this site)$/i, async () => {
    const tab = await activeTab();
    const host = (()=>{ try{return new URL(tab.url).hostname.replace('www.','');}catch{return 'this page';} })();
    const lines = [
      `${host}? Hmm... this tab has "I'll just check one thing" energy.`,
      `Vibe check for ${host}: 60% useful, 40% distraction. I can feel it.`,
      `${host} looks like a place where productivity goes to negotiate with chaos. Hehe.`,
      `Ooh ${host}. This feels like either deep work... or a very convincing rabbit hole.`
    ];
    lastMood='playful'; chrome.storage.session.set({ mood:lastMood }); toPage({ type:'momoFx', fx:'sparkle' }).catch(()=>{});
    return pick(lines);
  }, (_, out) => out],
  [/^(?:focus sprint|pomodoro)(?: for)? (\d+)? ?(?:minutes|mins|m)?$/i, async (t, n) => {
    const min = Math.max(1, Math.min(120, Number(n || 25)));
    await setTimer(min * 60, 'focus sprint');
    await focusMode(true);
    lastMood='calm'; chrome.storage.session.set({ mood:lastMood }); toPage({ type:'momoFx', fx:'sparkle' }).catch(()=>{});
    await bondUp('focus');
    return `Okay${''}! ${min}-minute focus sprint started. I'll guard the vibe. You do the magic.`;
  }, (_, out) => out],
  [/^(?:dear diary|diary) (.+)$/i, async (t, text) => {
    const { scrapbook = [] } = await chrome.storage.local.get({ scrapbook: [] });
    scrapbook.push({ at: Date.now(), text: String(text).slice(0, 140) });
    await chrome.storage.local.set({ scrapbook: scrapbook.slice(-30) });
    lastMood='sweet'; chrome.storage.session.set({ mood:lastMood }); toPage({ type:'momoFx', fx:'hearts' }).catch(()=>{});
    await bondUp('diary');
    return "Aww, I'll keep that in our little scrapbook.";
  }, (_, out) => out],
  [/^(?:read (?:my )?(?:diary|scrapbook)|show (?:my )?scrapbook)$/i, async () => {
    const { scrapbook = [] } = await chrome.storage.local.get({ scrapbook: [] });
    if (!scrapbook.length) return "Our scrapbook is empty... let's make a memory. Tell me 'dear diary ...'";
    const last = scrapbook.slice(-3).map(s=>s.text).join(' • ');
    await toPage({ type:'card', text: 'Scrapbook:\n' + scrapbook.slice(-8).map(s=>'• '+s.text).join('\n') });
    return `Mmm... little memories: ${last.slice(0,120)}`;
  }, (_, out) => out],
  [/^(?:voice preview|test voice|preview voice)$/i, async () => {
    const s = await getSettings();
    lastMood=s.persona||'sweet'; chrome.storage.session.set({ mood:lastMood });
    return pick(["Hi... it's me, Momo. Hmm, do I sound real now?", "Okay, testing, testing... hehe. How do I sound?", "Mmm... this is my voice. A little softer, a little closer."]);
  }, (_, out) => out],
  [/^(?:use|switch to|change to) (?:the )?(soft boy|soft girl|big sister|storyteller|whisper) voice$/i, async (t, v) => {
    const map = { 'soft boy':'soft-boy', 'soft girl':'soft-girl', 'big sister':'big-sister', storyteller:'storyteller', whisper:'whisper' };
    await chrome.storage.local.set({ voiceCharacter: map[v.toLowerCase()] || 'soft-girl' });
    return `Okay... voice vibe set to ${v}. Want a preview?`;
  }, (_, out) => out],
  [/^(?:my name is|call me|you can call me|name's)\s+([a-z][a-z\s]{1,24})$/i, async (t, name) => {
    const clean = name.trim().replace(/^(?:called|name)\s+/i, '').trim();
    const blocked = /^(sad|tired|bored|happy|okay|ok|fine|good|great|here|back|ready|lost|confused|stressed|hungry|sleepy|angry|scared)$/i;
    if (blocked.test(clean)) return null;
    const saved = await rememberProfile('call me ' + clean);
    return saved ? `Aww, okay! I'll call you ${saved}~` : `Nice to meet you!`;
  }, (_, out) => out],
  [TIMER_RE,
    (t, n, u, label) => setTimer(parseSeconds(n.toLowerCase(), u.toLowerCase()), label), (_, out) => `Timer set (${out} active)`],
  [REMIND_RE,
    (t, label, n, u) => setTimer(parseSeconds(n.toLowerCase(), u.toLowerCase()), label), label => `Reminder set: ${label}`],
  [/^(?:cancel|clear|stop|delete) (?:all |the |my )?(?:timers?|reminders?)$/, () => cancelTimers(), n => n ? `Cleared ${n} timer(s)` : 'No timers to clear'],
  [/^(?:what|list|show|check) (?:are )?(?:my |the |active )?(?:timers?|reminders?)$|^timers?$/, () => timerSummary(), (_, out) => out],
  [/^(?:start|turn on|enable) focus mode$/, () => focusMode(true), 'Focus mode on (other tabs muted)'],
  [/^(?:stop|turn off|disable|end) focus mode$/, () => focusMode(false), 'Focus mode off'],
  [/^(?:remember(?: this| that)?|memorize|save (?:a )?note(?: that)?|note that|don't forget) (.+)$/, (t, v) => addNote(v), (v, out) => `Remembered: ${String(out).slice(0, 70)}`],
  [/^(?:what did i (?:say|ask|note|tell you|remember)(?: about)?|recall(?: my note about)?|search (?:my )?notes? for|remember about) (.+?)\??$/, (t, q) => recallNotes(q), (q, out) => out.length > 160 ? 'Notes shown on page' : out],
  [/^(?:what do you remember|show (?:my )?notes?|list (?:my )?notes?|my notes)$/, () => recallNotes(''), (_, out) => out.length > 160 ? 'Notes shown on page' : out],
  [/^(?:forget(?: about)?|delete (?:my )?note(?: about)?) (.+)$/, (t, q) => forgetNotes(q), n => n ? `Forgot ${n} note(s)` : 'No matching note'],
  [/^clear (?:my )?(?:notes?|memory)$/, () => forgetNotes(''), n => `Cleared ${n} note(s)`],
  [/^(?:translate|say) (?:this |the )?(selected text|selection|text|page) (?:to|into) ([a-zअ-ह ]+)$/, (t, what, lang) => quickText('translate', /page/.test(what) ? 'page' : 'selection', lang.trim()), (_, out) => out],
  [/^translate (.+?) (?:to|into) ([a-zअ-ह ]+)$/, async (t, text, lang) => {
    const out = await quickAi(`Translate the following text into ${lang.trim()}. Return only the translation, no explanation or quotation marks.\n\n${String(text).replace(/^["“]|["”]$/g, '').slice(0, 1500)}`, await getSettings());
    nextSpeechLang = LANG_CODES[lang.trim().toLowerCase()]?.[1] || null;
    await toPage({ type: 'card', text: out });
    return out.slice(0, 100);
  }, (_, out) => out],
  [/^translate (?:to|into) ([a-zअ-ह ]+)$/, (t, lang) => quickText('translate', 'selection', lang.trim()), (_, out) => out],
  [/^explain (?:this |the )?(?:selected text|selection|text|page)$/, (t, what) => quickText('explain', /page/.test(what) ? 'page' : 'selection'), (_, out) => out],
  [/^explain (.+)$/, async (t, text) => {
    const out = await quickAi(`Explain the following clearly and simply in 2-3 short sentences. Reply in the same language as the text.\n\n${String(text).slice(0, 1500)}`, await getSettings());
    await toPage({ type: 'card', text: out });
    return out.slice(0, 100);
  }, (_, out) => out],
  [/^(?:what does (?:this|the selection) mean|simplify (?:this|the selection))$/, () => quickText('explain', 'selection'), (_, out) => out],
  [/^(?:(?:open (?:a )?)?new tab|open (?:a )?tab)$/, () => chrome.tabs.create({}), 'New tab'],
  [/^close (?:this |the )?tab$/, t => chrome.tabs.remove(t.id), 'Tab closed'],
  [/^(?:close|remove) (?:duplicate tabs|duplicates)$/, async () => { const n = await closeDuplicates(); return n; }, n => `Closed ${n} duplicate tabs`],
  [/^(?:reopen (?:the )?(?:closed |last )?tab|reopen closed tab|undo close(?: tab)?)$/, () => chrome.sessions.restore(), 'Tab restored'],
  [/^next tab$/, t => cycle(t, 1), 'Next tab'],
  [/^(?:previous|last) tab$/, t => cycle(t, -1), 'Previous tab'],
  [/^(?:group tabs(?: by domain)?|group these tabs)$/, async () => { const n = await groupByDomain(); return n; }, n => n ? `Grouped ${n} domains` : 'No groups to make'],
  [/^(?:save (?:this )?(?:window|session)(?: as)?(?: (.+))?|save session(?: (.+))?)$/, async (t, a, b) => saveSession((a||b||'').trim() || undefined), n => `Session saved`],
  [/^(?:open|restore) session(?: (.+))?$/, async (t, name) => openSession((name||'').trim() || undefined), name => `Opened session`],
  [/^(?:run|start) macro (.+)$/, async (t, name) => runMacro(name.trim()), name => `Ran macro ${name}`],
  [/^(?:copy|grab) (?:the )?(?:page )?(url|link)$/, async t => { await copyText(t.url); }, 'Copied URL'],
  [/^(?:copy|grab) (?:the )?(?:page )?title$/, async t => { await copyText(t.title || ''); }, 'Copied title'],
  [/^(?:switch|change|set|speak)(?: (?:the )?language)?(?: to)? (english|hindi|nepali|spanish|french|german|portuguese|arabic|japanese|korean|chinese|russian|bengali|urdu|tamil|indonesian|turkish)$|^(स्विच टू इंग्लिश|अंग्रेजी|अंग्रेज़ी)$/,
    (t, name, hi) => chrome.storage.local.set({ lang: LANGS[name || 'english'] }), name => `Language: ${name || 'english'}`],
  [/^(?:switch|jump) (?:to )?tab (.+)$|^switch to (.+?)(?: tab)?$/, (t, a, b) => switchTab(a || b), 'Switched tab'],
  [/^duplicate (?:this )?tab$/, t => chrome.tabs.duplicate(t.id), 'Tab duplicated'],
  [/^pin (?:this )?tab$/, t => chrome.tabs.update(t.id, { pinned: true }), 'Pinned'],
  [/^unpin (?:this )?tab$/, t => chrome.tabs.update(t.id, { pinned: false }), 'Unpinned'],
  [/^mute (?:this )?tab$/, t => chrome.tabs.update(t.id, { muted: true }), 'Muted'],
  [/^unmute (?:this )?tab$/, t => chrome.tabs.update(t.id, { muted: false }), 'Unmuted'],
  [/^(?:mute other tabs|mute others)$/, async t => { const tabs = await chrome.tabs.query({ currentWindow: true }); await Promise.all(tabs.filter(x=>x.id!==t.id).map(x=>chrome.tabs.update(x.id,{muted:true}))); }, 'Muted other tabs'],
  [/^(?:unmute all|unmute all tabs)$/, async () => { const tabs = await chrome.tabs.query({ currentWindow: true }); await Promise.all(tabs.map(x=>chrome.tabs.update(x.id,{muted:false}))); }, 'Unmuted all tabs'],
  [/^(?:close other tabs|close others)$/, async t => { const tabs = await chrome.tabs.query({ currentWindow: true }); await Promise.all(tabs.filter(x=>x.id!==t.id && !x.pinned).map(x=>chrome.tabs.remove(x.id))); }, 'Closed other tabs'],
  [/^(?:close tabs to the right|close right tabs)$/, async t => { const tabs = await chrome.tabs.query({ currentWindow: true }); await Promise.all(tabs.filter(x=>x.index>t.index && !x.pinned).map(x=>chrome.tabs.remove(x.id))); }, 'Closed tabs to the right'],
  [/^(?:move tab to new window|move this tab to a new window)$/, async t => { await chrome.windows.create({ tabId: t.id }); }, 'Moved to new window'],
  [/^(?:reload|refresh)(?: (?:this )?(?:page|tab))?$/, t => chrome.tabs.reload(t.id), 'Reloading'],
  [/^go back$/, t => chrome.tabs.goBack(t.id), 'Back'],
  [/^go forward$/, t => chrome.tabs.goForward(t.id), 'Forward'],
  [/^bookmark (?:this )?(?:page|tab)$/, t => chrome.bookmarks.create({ title: t.title, url: t.url }), 'Bookmarked'],
  [/^(?:search youtube for|youtube search(?: for)?) (.+)$/, (t, q) => chrome.tabs.update(t.id, { url: 'https://www.youtube.com/results?search_query=' + encodeURIComponent(q) }), q => `YouTube: ${q}`],
  [/^(?:search|google)(?: for)? (.+?) in (?:a )?new tab$/, (t, q) => chrome.search.query({ text: q, disposition: 'NEW_TAB' }), q => `Searching in new tab: ${q}`],
  [/^(?:search|google)(?: for)? (.+)$/, (t, q) => /(^|\.)youtube\.com/.test(new URL(t.url || 'about:blank').hostname) // on YouTube, search YouTube
    ? chrome.tabs.update(t.id, { url: 'https://www.youtube.com/results?search_query=' + encodeURIComponent(q) })
    : chrome.search.query({ text: q, tabId: t.id }), q => `Searching: ${q}`],
  [/^scroll (up|down)$/, (t, d) => page('scroll', d), d => `Scrolled ${d}`],
  [/^scroll (?:to )?(?:the )?(top|bottom)$/, (t, d) => page('scroll', d), d => `Scrolled to ${d}`],
  [/^(?:summarize|summary of) (?:this )?(?:page|tab)$/, async () => {
    const text = await page('getText', { what: 'page' });
    const summary = String(text || '').replace(/\s+/g,' ').trim().slice(0, 500);
    if (summary) await toPage({ type: 'card', text: summary });
    return summary;
  }, () => 'Summary shown on page'],
  [/^(?:copy|grab) (?:the )?(?:selected text|selection)$/, async () => page('getText', { what: 'selection', copy: true }), 'Copied selection'],
  [/^(?:read|speak) (?:this )?(?:page|tab)$/, async () => page('readAloud', { what: 'page' }), 'Reading page'],
  [/^(?:read|speak) (?:the )?selection$/, async () => page('readAloud', { what: 'selection' }), 'Reading selection'],
  [/^(?:stop reading|stop speaking)$/, () => page('stopReading'), 'Stopped reading'],
  [/^(?:write|compose|put) (.+)$/, (t, v) => page('type', v), v => `Wrote: ${v}`],
  [/^(?:ask|prompt) (.+)$/, async (t, v) => { await page('type', v); await wait(300); await page('enter'); }, v => `Asked: ${v}`],
  [/^(?:send|send it|send message|send that|press send)$/, () => page('send'), 'Sent'],
  [/^type (.+)$/, (t, v) => page('type', v), v => `Typed: ${v}`],
  [/^clear(?: the)?(?: text| field)?$/, () => page('clear'), 'Cleared'],
  [/^select all$/, () => page('selectAll'), 'Selected all'],
  [/^(?:press enter|hit enter|submit)$/, () => page('enter'), 'Entered'],
  [/^(?:teach me|show me) how to (.+)$/, async (t, v) => { // shows the steps with drawings, without clicking for you
    const s = await getSettings();
    if (!s.geminiKey && !s.apiKey) throw new Error('Teaching needs an AI key');
    await agent('Teach me how to ' + v, s.apiKey || '', true);
  }, ''],
  [/^next step$/, async () => {
    const s = await getSettings();
    if (!s.geminiKey && !s.apiKey) throw new Error('Teaching needs an AI key');
    await agent('Show the next step', s.apiKey || '', true);
  }, ''],
  [/^make (?:the )?(?:notes|annotations|drawings|overlay|marks|arrows|circles|highlights?|pointer|cursor) (red|blue|green|yellow|orange|purple|pink|white|black|amber)$/, (t, c) => chrome.storage.local.set({ accent: COLORS[c] }), c => `Overlay is now ${c}`],
  [/^circle (.+)$/, (t, v) => retry(() => page('annotate', { shape: 'circle', text: v }), 3), v => `Circled ${v}`],
  [/^(?:draw )?(?:an )?arrow (?:to|at|pointing (?:to|at)) (.+)$/, (t, v) => retry(() => page('annotate', { shape: 'arrow', text: v }), 3), v => `Arrow to ${v}`],
  [/^(?:write a note|add a note|note) (.+)$/, (t, v) => page('annotate', { shape: 'note', text: v }), 'Note added'],
  [/^(?:clear|remove|erase) (?:the )?(?:drawings?|annotations?|marks|notes|circles|arrows)$/, () => page('clearMarks'), 'Cleared drawings'],
  [/^(?:point (?:to|at)|show me|highlight) (.+)$/, (t, v) => retry(() => page('point', v), 3), v => `Pointing at ${v}`],
  [/^(?:click|press|open|select|tap) (?:it|that|this|on it)$/, () => retry(() => page('clickLast'), 2), 'Clicked'],
  [/^(?:go (?:in ?side|into|in)|open|visit|enter|click|select|play)(?: (?:the|that|this|on))*(?: (first|top|second|third|fourth|fifth|sixth|\d+)(?:st|nd|rd|th)?)?(?: (?:search )?(?:result|url|link|website|site|page|video|one))$/, (t, n) => retry(() => page('nth', n || 'first')), n => `Opened ${n || 'first'} result`],
  [/^(?:open|click|play|select) (?:the )?(first|second|third|fourth|fifth|sixth|\d+)(?:st|nd|rd|th)?(?: (?:video|result|link|one))?$/, (t, n) => retry(() => page('nth', n)), n => `Opened result ${n}`],
  [/^(?:open|show) (?:my )?(history|downloads|bookmarks|extensions|settings)$/, (t, w) => chrome.tabs.create({ url: `chrome://${w === 'settings' ? 'settings' : w}` }), w => `Opening ${w}`],
  [/^(?:zoom in|zoom larger)$/, async t => { const z = await chrome.tabs.getZoom(t.id); await chrome.tabs.setZoom(t.id, Math.min(3, z + 0.1)); }, 'Zoomed in'],
  [/^(?:zoom out|zoom smaller)$/, async t => { const z = await chrome.tabs.getZoom(t.id); await chrome.tabs.setZoom(t.id, Math.max(0.25, z - 0.1)); }, 'Zoomed out'],
  [/^(?:reset zoom|zoom reset)$/, async t => { await chrome.tabs.setZoom(t.id, 1); }, 'Zoom reset'],
  [/^(?:print|print page|print this page)$/, t => chrome.tabs.print?.() || chrome.scripting.executeScript({ target:{tabId:t.id}, func:()=>window.print() }), 'Print dialog'],
  [/^(?:find|find on page|search page for) (.+)$/, (t, v) => page('findText', v), v => `Looking for ${v}`],
  [/^click(?: on)? (.+)$/, (t, v) => retry(() => page('click', v), 3), v => `Clicked: ${v}`],
  [/^(?:start typing|start dictation|dictate|dictation mode)$/, async () => {
    await page('checkField'); await setDictating(true);
  }, null],
  [/^(?:open|go to) (.+?)( in (?:a )?new tab)?$/, async (t, site, nt) => {
    const url = knownUrl(site);
    if (url) return nt ? chrome.tabs.create({ url }) : chrome.tabs.update(t.id, { url });
    const tab = nt ? await chrome.tabs.create({}) : t; // unknown name: search for it and open the top result
    await chrome.search.query({ text: site, tabId: tab.id });
    await settled(tab.id);
    await retry(async () => {
      const r = await toPage({ type: 'action', action: 'nth', value: 'first' }, tab.id);
      if (!r?.ok) throw new Error(r?.error || 'Could not open a result');
    });
  }, s => `Opening ${s}`]
];

const norm = s => s.trim().replace(/[.!?]+$/, '').replace(/^(?:(?:please|can you|could you|um|uh)[, ]+)+/i, '').replace(/[, ]+(?:please|for me)$/i, '').replace(/\s+/g,' ');
const COMPILED = COMMANDS.map(([re, action, label]) => [new RegExp(re.source, 'i'), action, label, re.source]);

async function run(raw, more = false, depth = 0) {
  const t0 = Date.now();
  let text = norm(raw);
  if (!text) return { ok: false };
  if (depth < 3) { // custom phrases expand into commands or URLs before built-ins
    const expanded = await expandPhrase(text);
    if (expanded && expanded.toLowerCase() !== text) return run(expanded, more, depth + 1);
  }
  stopSpeech(); // a new command interrupts whatever Momo was saying
  const stripped = text.replace(/^(?:hey\s+)?momo[, ]+/i, '').trim();
  const said = stripped || text;
  const settings = await getSettings();
  const apiKey = settings.apiKey || '';
  const hasAI = !!(settings.geminiKey || settings.apiKey);
  // Multi-step or descriptive requests go straight to the AI.
  const complex = !agentRunning && hasAI && !/^(?:type|write|compose|put|ask|prompt|send|teach|show me how|next step)\b/i.test(said) && (/ (and|then) |\b(compare|summarize|which one|first .* then)\b/i.test(said)
    || (/^(open|go to) (?!.* dot )/i.test(said) && !SITES[said.replace(/^(open|go to) /i, '').toLowerCase()] && !/\btab$|^open (?:the )?(?:first|second|third|fourth|fifth|sixth|\d+)|^open (?:my )?(?:history|downloads|bookmarks)$/i.test(said)));
  let error;
  for (const [re, action, label, src] of complex ? [] : COMPILED) {
    const m = said.match(re);
    if (!m) continue;
    // Keep case for typed text and saved notes; lower-case everything else.
    const keepCase = /^\^(?:type|translate|explain|\(\?:(?:write|ask|compose|put|prompt|remember|memorize|note|save|don't forget))/.test(src);
    const args = m.slice(1).map(a => a && (keepCase ? a : a.toLowerCase()));
    try {
      const out = await action(await activeTab(), ...args, { input: text });
      remember(text, typeof out === 'string' ? out.slice(0,80) : 'done');
      if (label) {
        if (more) { const cur = await activeTab(); if (cur) await settled(cur.id); } // wait for the page only when another command follows
        const msg = typeof label === 'function' ? label(args.find(Boolean) || args[0], out) : label;
        await hud('✓ ' + msg + ` · ${Date.now() - t0} ms`, 'done');
      }
      return { ok: true, dictate: label === null };
    } catch (e) {
      error = e.message;
      break;
    }
  }
  try {
    if (error) throw new Error(error); // a matched command failed: report it, don't chat over it
    const browserTask = /^(open|search|go to|click|scroll|switch|close|new tab|reload|bookmark|type|write|ask|send|press|copy|read |find |zoom|print|summarize|translate|explain|select all|clear text|play|show me|point to|highlight|circle|arrow|draw|group tabs|save session|open session|move tab|mute|unmute|pin|unpin|duplicate|next tab|previous tab|go back|go forward|run macro|teach me|next step)\b/i.test(said)
      || /\b(and then|then|compare|vs\.?|which one|first .* then)\b/i.test(said);
    const explicitChat = /^(?:momo|hey momo)[, ]+|^(?:let'?s chat|talk to me|can we talk|i feel|i'm feeling|i am feeling)\b/i.test(text) || /^momo\b/i.test(text);
    const smallTalk = /\b(how are you|joke|make me laugh|i('m| am) (sad|bored|tired|happy|stressed|lonely|anxious|okay|fine|good|great)|thank you|love you|good morning|good night|compliment|motivate|roast me|sing|who are you|what can you do|hehe|haha|lol|miss you)\b/i.test(said) || said.endsWith('?');
    const wantsChat = explicitChat || (!browserTask && (smallTalk || said.split(/\s+/).length <= 12));
    if (wantsChat) {
      const cleaned = said;
      const res = await momoChat(cleaned, settings);
      lastMood = res.mood || moodFor(cleaned, settings.persona);
      await chrome.storage.session.set({ mood: lastMood });
      remember(text, res.text.slice(0, 80));
      await bondUp('chat');
      const prefix = res.laugh ? 'Hehe… ' : (res.mood === 'calm' && !/^(hmm|aww|oh|mmm)/i.test(res.text) ? 'Hmm… ' : '');
      if (res.laugh) chrome.runtime.sendMessage({ to: 'mic', type: 'momoFx', fx: 'laugh' }).catch(() => {});
      if (res.hum) chrome.runtime.sendMessage({ to: 'mic', type: 'momoFx', fx: 'hum' }).catch(() => {});
      if (res.fx) toPage({ type: 'momoFx', fx: res.fx }).catch(() => {});
      else if (res.laugh) toPage({ type: 'momoFx', fx: 'confetti' }).catch(() => {});
      await hud((prefix && !/^(hmm|hehe|aww|oh|mmm|yay)/i.test(res.text) ? prefix : '') + res.text, 'done');
      return { ok: true };
    }
    if (!hasAI) throw new Error('Add a Gemini/OpenRouter/Anthropic API key in the popup for free-form commands');
    if (agentRunning) { steer.push(text); await hud('Noted. I’ll use that.', 'listening'); return { ok: true }; }
    await agent(text, apiKey);
    return { ok: true, dictate: (await chrome.storage.session.get('dictating')).dictating };
  } catch (e) {
    await hud(e.message, 'error');
    return { ok: false };
  }
}

// Pill updates run on their own lane and only the newest one matters, so they never delay commands.
let hudLatest = null, hudBusy = false;
async function pumpHud() {
  hudBusy = true;
  while (hudLatest) { const m = hudLatest; hudLatest = null; await hud(m.text, m.state); }
  hudBusy = false;
}
const isLocal = t => COMMANDS.some(([re]) => new RegExp(re.source, 'i').test(t.replace(/^(?:(?:can|could|would|will) you |please |kindly |just |go ahead and |hey )+/i, '')));
chrome.runtime.onConnect.addListener(p => p.onMessage.addListener(() => {})); // keeps the worker awake while listening

// Serialised so that commands and dictated phrases stay in order.
let queue = Promise.resolve();
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.to !== 'bg') return;
  if (msg.type === 'cancel') { cancelled = true; stopSpeech(); return; } // skips the queue
  if (msg.type === 'hud') { hudLatest = msg; if (!hudBusy) pumpHud(); reply(); return true; }
  if (msg.type === 'stopSpeech') { stopSpeech(); reply(); return true; }
  if (msg.type === 'interruptSpeech') { stopSpeech(); reply(); return true; }
  if (msg.type === 'speechState') { chrome.storage.session.set({ speaking: !!msg.speaking }); reply(); return true; }
  if (msg.type === 'command' && agentRunning) { // while the AI works: stop, answer a confirmation, or steer it
    const t = msg.text.trim().toLowerCase().replace(/[.!?]/g, '');
    if (/^(?:stop|cancel)$/.test(t)) cancelled = true;
    else if (/^(?:yes|allow|confirm|go ahead|do it)$/.test(t)) toPage({ type: 'action', action: 'confirm', value: true });
    else if (/^(?:no|deny|don't|do not)$/.test(t)) toPage({ type: 'action', action: 'confirm', value: false });
    else if (isLocal(t) && !/^(?:teach me|show me how|next step)/.test(t)) { run(msg.text).then(reply); return true; }
    else steer.push(msg.text);
    reply({ ok: true });
    return true;
  }
  const handlers = {
    getSettings,
    state: async () => {
      const s = await getSettings();
      await chrome.storage.session.set({ awake: msg.awake });
      chrome.action.setBadgeText({ text: !s.enabled ? 'off' : s.muted ? 'mute' : !msg.awake ? 'zzz' : s.focusMode ? '✦' : '' });
    },
    command: () => run(msg.text, msg.more),
    hud: () => hud(msg.text, msg.state),
    dictate: () => page('type', msg.text).catch(e => hud(e.message, 'error')),
    stopDictation: async () => { await setDictating(false); await hud('✓ Stopped typing', 'done'); },
    fatal: () => fallback(!!sender.tab)
  };
  queue = queue.then(handlers[msg.type]).then(reply).catch(e => { console.error(e); reply(); });
  return true;
});
