const COMMANDS = [
  // talk to Momo
  'momo / let\'s chat / I\'m bored / I\'m sad / how are you?', 'tell me a joke / make me laugh / roast me gently', 'compliment me / hype me up / give me an affirmation',
  'vibe check / fortune / give me a tiny mission', 'breathe with me / calm me down', 'surprise me / do something fun', 'dance / party mode', 'my name is ... / call me ...',
  'what\'s our bond? / dear diary ... / read my scrapbook',
  // smart & playful browser
  'browser vibe / how messy is my browser / roast my tabs', 'roast this page', 'pick a random tab / surprise tab', 'focus sprint 25 minutes',
  // browser control
  'new tab', 'close tab', 'close duplicate tabs', 'reopen closed tab / undo close', 'next tab / previous tab', 'switch to tab 3 / switch to tab github',
  'duplicate tab', 'pin tab / unpin tab', 'mute tab / unmute tab', 'mute other tabs / unmute all tabs', 'close other tabs / close tabs to the right', 'move tab to new window',
  'group tabs by domain', 'save session [name] / open session [name]', 'run macro [name]',
  'reload / refresh', 'go back / go forward', 'bookmark this page',
  'open history / downloads / bookmarks', 'search [query] (YouTube when you are on it)', 'search [query] in a new tab',
  'search YouTube for [query]', 'open [site] / go to [site]', 'open the second video / click the third result',
  'point to [button text] (highlight only)', 'click [link or button text]', 'write [text] (types into the page\'s main box)', 'ask [question] (types it and presses Enter)', 'send it', 'type [text]', 'start typing / dictate', 'stop typing',
  'clear text', 'select all', 'press enter / submit', 'scroll down / scroll up / scroll to top / scroll to bottom',
  'summarize this page', 'copy URL / copy title / copy selection', 'read this page / stop reading', 'find on page [text]', 'zoom in / zoom out / reset zoom', 'print page',
  'teach me how to [task] / next step', 'circle [thing] / arrow to [thing] / note [text]', 'clear drawings', 'make the notes blue', 'yes / no (answers a confirmation)',
  'set a timer for 5 minutes / remind me to stretch in 30 minutes', 'cancel timers / check timers', 'start focus mode / stop focus mode',
  'remember [note] / what did I remember about [word] / forget [word]', 'translate this selection to Nepali / Hindi / Spanish…', 'explain this / explain [text]',
  'custom phrase (set in Momo desk, e.g. "good morning = run macro morning")',
  'switch to Hindi / Nepali / Spanish… (speech language)', 'use soft boy voice / voice preview', 'go to sleep', 'stop / cancel (ends an AI task)', 'anything else (needs an AI key)'
];
const $ = id => document.getElementById(id);

// ---- voice commands cheat sheet
const render = () => $('list').replaceChildren(...COMMANDS
  .filter(c => c.toLowerCase().includes($('filter').value.toLowerCase()))
  .map(c => Object.assign(document.createElement('li'), { textContent: c })));
$('filter').oninput = render;
render();

// ---- waveform
$('wave').replaceChildren(...Array.from({ length: 28 }, (_, i) => {
  const bar = document.createElement('i');
  bar.style.animationDelay = `${(i * 97) % 700}ms`;
  bar.style.animationDuration = `${600 + (i * 53) % 500}ms`;
  return bar;
}));

// ---- Momo desk: timers, notes, custom phrases
const MOOD_COLORS = { sweet: '#ff8dbb', playful: '#ffb703', calm: '#a78bfa', curious: '#22d3ee', sleepy: '#94a3b8', hyped: '#fb7185' };
const MOOD_META = { sweet:{face:'(◕‿◕)', text:'Sweet & close by', sub:"Talk to me… I'm listening."}, playful:{face:'(˵•̀ᴗ•́˵)', text:'Playful & giggly', sub:"Hehe… tell me something fun!"}, calm:{face:'(｡•‿•｡)', text:'Calm & cozy', sub:"I'm here with you."}, curious:{face:'(⊙‿⊙)', text:'Curious', sub:"Hmm... what's on your mind?"}, sleepy:{face:'(－ω－)', text:'Sleepy & soft', sub:"Mmm... still here with you."}, hyped:{face:'(★▽★)', text:'Hyped!', sub:"Yay! Let's do something!"} };
async function cancelTimer(id) {
  const { timers = [] } = await chrome.storage.local.get({ timers: [] });
  await chrome.storage.local.set({ timers: timers.filter(t => t.id !== id) });
  await chrome.alarms.clear('momo-timer-' + id).catch(() => {});
}
async function deleteNote(id) {
  const { notes = [] } = await chrome.storage.local.get({ notes: [] });
  await chrome.storage.local.set({ notes: notes.filter(n => n.id !== id) });
}
function renderDesk(s) {
  const now = Date.now();
  const timers = (s.timers || []).filter(t => t.at > now), notes = s.notes || [], nPhrases = Object.keys(s.phrases || {}).length;
  $('desk').textContent = `${timers.length} timer${timers.length === 1 ? '' : 's'} · ${notes.length} note${notes.length === 1 ? '' : 's'} · ${nPhrases} phrase${nPhrases === 1 ? '' : 's'} · bond ${s.bond || 0} · streak ${s.streak || 0}${s.focusMode ? ' · ✦ Focus' : ''}`;
  $('timerList').replaceChildren(...(timers.length ? timers.map(t => {
    const li = document.createElement('li'), b = document.createElement('b'), x = document.createElement('button');
    b.textContent = `${t.label || 'Timer'} · ${Math.max(1, Math.ceil((t.at - now) / 60000))}m`;
    x.className = 'icon'; x.textContent = '✕'; x.title = 'Cancel timer'; x.onclick = () => cancelTimer(t.id);
    li.append(b, ' ', x); return li;
  }) : [Object.assign(document.createElement('li'), { className: 'dim', textContent: 'No active timers' })]));
  $('noteList').replaceChildren(...(notes.length ? notes.slice().reverse().slice(0, 8).map(n => {
    const li = document.createElement('li'), x = document.createElement('button');
    x.className = 'icon'; x.textContent = '✕'; x.title = 'Delete note'; x.onclick = () => deleteNote(n.id);
    li.append(document.createTextNode(n.text.slice(0, 90) + ' '), x); return li;
  }) : [Object.assign(document.createElement('li'), { className: 'dim', textContent: 'No notes yet' })]));
}

// ---- live status
async function refresh() {
  const [local, sess] = await Promise.all([
    chrome.storage.local.get({ enabled: true, muted: false, ttsMuted: false, micGranted: false, usage: null, dailyLimit: 50,
      theme: 'dark', persona: 'sweet', timers: [], notes: [], phrases: {}, focusMode: false, bond: 0, streak: 0 }),
    chrome.storage.session.get({ awake: false, live: null, chat: [], speaking: false, mood: 'sweet' })
  ]);
  document.body.classList.toggle('light', local.theme === 'light');
  document.documentElement.style.setProperty('--mood', MOOD_COLORS[local.persona] || MOOD_COLORS.sweet);
  $('themeBtn').textContent = local.theme === 'light' ? '🌙' : '☀️';
  renderDesk(local);
  const mood = sess.mood || local.persona || 'sweet';
  const meta = MOOD_META[mood] || MOOD_META.sweet;
  $('moodFace').textContent = meta.face;
  $('moodText').textContent = meta.text;
  $('moodSub').textContent = sess.speaking ? 'Hehe… talking to you~' : meta.sub;
  const on = local.enabled && local.micGranted && !local.muted && sess.awake;
  $('status').textContent = !local.enabled ? 'Off' : !local.micGranted ? 'Microphone setup needed' : local.muted ? 'Microphone muted'
    : sess.speaking ? 'Speaking' : sess.awake ? 'Listening' : `Asleep. Say “${$('wakeWord').value || 'hey momo'}”`;
  $('orb').className = 'orb ' + (local.muted ? 'muted' : on || sess.speaking ? 'on' : '');
  $('wave').className = 'wave' + (on || sess.speaking ? ' on' : '');
  $('usage').textContent = `AI requests today: ${local.usage?.day === new Date().toDateString() ? local.usage.n : 0} of ${local.dailyLimit === 0 ? 'no limit set here' : local.dailyLimit} (counted here; Gemini applies its own quota)`;
  $('mute').setAttribute('aria-pressed', String(local.muted));
  $('ttsMute').setAttribute('aria-pressed', String(!!local.ttsMuted));
  $('ttsMute').textContent = local.ttsMuted ? '🔇' : '🔊';
  $('live').textContent = sess.live?.text || '—';
  $('live').className = sess.live?.state || '';
  const rows = sess.chat.slice().reverse().map(c => {
    const li = document.createElement('li'), b = document.createElement('b');
    b.textContent = c.u;
    li.append(b, ' → ', c.a);
    return li;
  });
  $('chat').replaceChildren(...(rows.length ? rows : [Object.assign(document.createElement('li'), { className: 'dim', textContent: 'Nothing yet' })]));
}
chrome.storage.onChanged.addListener(refresh);

async function loadVoices() {
  const pick = () => {
    const voices = speechSynthesis.getVoices().filter(v => /^(?:en|ne|hi)/i.test(v.lang));
    const sel = $('voiceName');
    const keep = sel.value || 'auto-female';
    const opts = [Object.assign(document.createElement('option'), { value: 'auto-female', textContent: 'Auto (best natural voice)' })];
    for (const v of voices) {
      const o = document.createElement('option');
      o.value = v.name; o.textContent = `${v.name} (${v.lang})${v.default ? ' — default' : ''}`;
      opts.push(o);
    }
    sel.replaceChildren(...opts);
    sel.value = [...sel.options].some(o => o.value === keep) ? keep : 'auto-female';
  };
  pick();
  speechSynthesis.onvoiceschanged = pick;
}

// ---- settings
chrome.storage.local.get({ speed: 'fast', provider: 'auto', model: 'auto', instructions: '', dailyLimit: 50, enabled: true, wakeWord: 'hey momo', chime: true, greetings: true, persona: 'sweet', theme: 'dark', phrases: {}, lang: 'en-US', apiKey: '', geminiKey: '', boost: 'off', sleepMinutes: 10, confirmRisky: true, macros: {}, voiceReplies: true, voiceEngine: 'auto', voiceName: 'auto-female', voiceCharacter: 'soft-girl', ttsMuted: false, ttsVolume: 90, bond: 0, streak: 0 }).then(s => {
  $('enabled').checked = s.enabled;
  $('chime').checked = s.chime;
  $('greetings').checked = s.greetings;
  $('persona').value = s.persona || 'sweet';
  $('phrases').value = Object.entries(s.phrases || {}).map(([k, v]) => `${k} = ${v}`).join('\n');
  $('confirmRisky').checked = s.confirmRisky;
  $('voiceReplies').checked = s.voiceReplies;
  $('voiceEngine').value = s.voiceEngine || 'auto';
  $('voiceCharacter').value = s.voiceCharacter || 'soft-girl';
  $('ttsVolume').value = s.ttsVolume ?? 90;
  $('wakeWord').value = s.wakeWord;
  $('lang').value = s.lang;
  $('apiKey').value = s.apiKey;
  $('geminiKey').value = s.geminiKey;
  $('boost').value = s.boost;
  $('sleepMinutes').value = s.sleepMinutes;
  $('speed').value = s.speed;
  $('provider').value = s.provider || 'auto';
  $('model').value = s.model;
  $('instructions').value = s.instructions;
  $('dailyLimit').value = s.dailyLimit;
  $('macros').value = Object.keys(s.macros || {}).length ? JSON.stringify(s.macros, null, 2) : '';
  $('voiceName').value = s.voiceName || 'auto-female';
  loadVoices();
  refresh();
});
for (const id of ['enabled', 'chime', 'greetings', 'confirmRisky', 'voiceReplies']) $(id).onchange = () => chrome.storage.local.set({ [id]: $(id).checked });
for (const id of ['model', 'instructions']) $(id).onchange = () => chrome.storage.local.set({ [id]: $(id).value.trim() });
$('dailyLimit').onchange = () => chrome.storage.local.set({ dailyLimit: Math.min(100000, Math.max(0, Number.isFinite(Number($('dailyLimit').value)) && $('dailyLimit').value !== '' ? Number($('dailyLimit').value) : 50)) });
$('cmdForm').onsubmit = e => { // typed commands behave exactly like spoken ones
  e.preventDefault();
  const text = $('cmd').value.trim();
  if (text) chrome.runtime.sendMessage({ to: 'bg', type: 'command', text });
  $('cmd').value = '';
};
$('orb').onclick = () => chrome.runtime.sendMessage({ to: 'mic', type: 'toggle' }); // talk now, or sleep
for (const id of ['lang', 'boost', 'speed', 'provider', 'voiceName', 'voiceEngine', 'voiceCharacter', 'persona']) $(id).onchange = () => chrome.storage.local.set({ [id]: $(id).value });
$('themeBtn').onclick = () => chrome.storage.local.set({ theme: document.body.classList.contains('light') ? 'dark' : 'light' });
$('ttsVolume').oninput = () => chrome.storage.local.set({ ttsVolume: Number($('ttsVolume').value) });
$('ttsMute').onclick = async () => {
  const ttsMuted = !(await chrome.storage.local.get({ ttsMuted: false })).ttsMuted;
  await chrome.storage.local.set({ ttsMuted });
  if (ttsMuted) chrome.runtime.sendMessage({ to: 'bg', type: 'stopSpeech' });
};
$('stopSpeech').onclick = () => chrome.runtime.sendMessage({ to: 'bg', type: 'stopSpeech' });
$('apiKey').oninput = () => chrome.storage.local.set({ apiKey: $('apiKey').value.trim() });
$('geminiKey').oninput = () => chrome.storage.local.set({ geminiKey: $('geminiKey').value.trim() });
$('wakeWord').onchange = () => {
  $('wakeWord').value = $('wakeWord').value.trim().toLowerCase() || 'hey momo';
  chrome.storage.local.set({ wakeWord: $('wakeWord').value });
};
$('sleepMinutes').onchange = () => chrome.storage.local.set({ sleepMinutes: Math.min(120, Math.max(1, Number($('sleepMinutes').value) || 10)) });
$('mute').onclick = async () => chrome.storage.local.set({ muted: !(await chrome.storage.local.get({ muted: false })).muted });
$('saveMacros').onclick = async () => {
  try {
    const v = $('macros').value.trim();
    const macros = v ? JSON.parse(v) : {};
    if (typeof macros !== 'object' || Array.isArray(macros)) throw new Error('JSON must be an object');
    for (const [k, steps] of Object.entries(macros)) {
      if (!Array.isArray(steps) || !steps.every(s => typeof s === 'string')) throw new Error(`Macro "${k}" must be an array of strings`);
    }
    await chrome.storage.local.set({ macros });
    $('status').textContent = `Saved ${Object.keys(macros).length} macros`;
  } catch (e) { $('status').textContent = 'Macro error: ' + e.message; }
};
$('clearKey').onclick = async () => { await chrome.storage.local.set({ apiKey: '', geminiKey: '' }); $('apiKey').value=''; $('geminiKey').value=''; $('status').textContent = 'API keys cleared'; };
$('clearHistory').onclick = async () => { await chrome.storage.session.set({ chat: [] }); refresh(); };
$('setup').onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('src/onboarding/onboarding.html') });
$('setTimer').onclick = async () => {
  const min = Number($('timerMin').value);
  if (!Number.isFinite(min) || min <= 0) { $('desk').textContent = 'Enter a number of minutes first'; return; }
  const id = String(Date.now()) + Math.floor(Math.random() * 999);
  const timers = (await chrome.storage.local.get({ timers: [] })).timers;
  timers.push({ id, at: Date.now() + Math.round(Math.min(1440, min) * 60000), label: $('timerLabel').value.trim().slice(0, 80) });
  await chrome.storage.local.set({ timers });
  await chrome.alarms.create('momo-timer-' + id, { when: timers.at(-1).at });
  $('timerMin').value = ''; $('timerLabel').value = '';
  $('desk').textContent = `✓ Timer set for ${min} minute${min === 1 ? '' : 's'}`;
};
$('clearTimers').onclick = async () => {
  const timers = (await chrome.storage.local.get({ timers: [] })).timers;
  await Promise.all(timers.map(t => chrome.alarms.clear('momo-timer-' + t.id).catch(() => {})));
  await chrome.storage.local.set({ timers: [] });
};
$('saveNote').onclick = async () => {
  const text = $('noteText').value.trim();
  if (!text) return;
  const notes = (await chrome.storage.local.get({ notes: [] })).notes;
  notes.push({ id: String(Date.now()), text: text.slice(0, 400), at: Date.now() });
  await chrome.storage.local.set({ notes: notes.slice(-100) });
  $('noteText').value = '';
  $('desk').textContent = '✓ Note saved';
};
$('savePhrases').onclick = async () => {
  const phrases = {};
  for (const line of $('phrases').value.split('\n')) {
    const i = line.indexOf('=');
    if (i < 1) continue;
    const k = line.slice(0, i).trim().toLowerCase(), v = line.slice(i + 1).trim();
    if (k && v) phrases[k] = v;
  }
  await chrome.storage.local.set({ phrases });
  $('status').textContent = `Saved ${Object.keys(phrases).length} custom phrases`;
};
