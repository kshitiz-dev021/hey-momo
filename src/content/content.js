(() => {
  // A newer copy replaces an orphaned one left over from before an extension reload.
  try { window.__heyChrome?.dispose(); } catch { /* old context is gone */ }
  let accent = '#ffb703'; // overlay colour, changed by "make the notes blue"
  const MOOD_COLORS = { sweet: '#ff8dbb', playful: '#ffb703', calm: '#a78bfa' };
  let moodAccent = MOOD_COLORS.sweet;
  let mood = 'sweet';
  const MOODS = { sweet:{face:'(◕‿◕)', color:'#ff8dbb'}, playful:{face:'(˵•̀ᴗ•́˵)', color:'#ffb703'}, calm:{face:'(｡•‿•｡)', color:'#a78bfa'}, curious:{face:'(⊙‿⊙)', color:'#22d3ee'}, sleepy:{face:'(－ω－)', color:'#94a3b8'}, hyped:{face:'(★▽★)', color:'#fb7185'} };
  const avatar = chrome.runtime.getURL('assets/icons/icon32.png');
  chrome.storage.local.get({ accent, persona: 'sweet' }).then(s => { accent = s.accent; mood = s.persona || 'sweet'; moodAccent = (MOODS[mood]||MOODS.sweet).color; });
  chrome.storage.onChanged.addListener(ch => {
    if (ch.accent) accent = ch.accent.newValue;
    if (ch.persona) { mood = ch.persona.newValue || 'sweet'; moodAccent = (MOODS[mood]||MOODS.sweet).color; }
  });

  // ---------- HUD (closed Shadow DOM) ----------
  const host = document.createElement('hey-chrome-hud');
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `<style>
    .pill{display:flex;align-items:center;gap:10px;max-width:min(520px,90vw);padding:10px 18px;border-radius:99px;
      background:#14213d;color:#fff;font:14px/1.4 system-ui,sans-serif;box-shadow:0 6px 24px #0005;
      opacity:0;transform:translateY(8px);transition:.2s}
    .on{opacity:1;transform:none}
    .dot{width:10px;height:10px;flex:none;border-radius:50%;background:var(--momo,#ff8dbb);animation:p 1s infinite alternate}
    .done .dot{background:#4ade80;animation:none}.error .dot{background:#f87171;animation:none}
    .ava{width:20px;height:20px;flex:none;border-radius:6px;box-shadow:0 0 8px var(--momo,#ff8dbb)}
    .face{font:12px/1 system-ui;color:var(--momo,#ff8dbb);opacity:.9}
    .badge{display:none;font-weight:700;color:#ffb703}.dictating .badge{display:inline}
    .text{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
    @keyframes p{to{transform:scale(1.5);opacity:.5}}
    @media (prefers-reduced-motion:reduce){.dot,.pill{animation:none;transition:none}}
  </style><div class="pill" role="status"><img class="ava" alt="Momo" src="${avatar}"><span class="face">(◕‿◕)</span><span class="dot"></span><span class="badge">REC</span><span class="text"></span></div>`;
  const pill = root.querySelector('.pill');
  let timer;
  function hud(text, state, extra = {}) {
    clearTimeout(timer);
    if (state === 'hide') return pill.classList.remove('on');
    if (!host.isConnected) document.documentElement.append(host);
    if (extra.mood && MOODS[extra.mood]) { mood = extra.mood; moodAccent = MOODS[mood].color; }
    root.querySelector('.text').textContent = text;
    root.querySelector('.face').textContent = (MOODS[mood] || MOODS.sweet).face;
    pill.style.setProperty('--momo', moodAccent);
    pill.className = 'pill on ' + state;
    if (extra.laugh) giggle();
    if (state !== 'dictating') timer = setTimeout(() => pill.classList.remove('on'), state === 'listening' ? 4000 : 2500);
  }
  function burst(kind = 'sparkle') {
    if (!host.isConnected) document.documentElement.append(host);
    host.classList.remove('momo-laugh'); void host.offsetWidth; host.classList.add('momo-laugh');
    const sets = {
      sparkle: ['✨','💗','♪','✿','💫'],
      hearts: ['💗','💕','💞','♡','💓'],
      confetti: ['✨','🎉','💫','⭐','🌸'],
      sleepy: ['💤','✨','☁️','🌙'],
      hug: ['🤍','💗','🫶','✨']
    };
    const emojis = sets[kind] || sets.sparkle;
    for (let i = 0; i < 6; i++) {
      const s = document.createElement('span');
      s.className = 'hey-momo-float';
      s.textContent = emojis[i % emojis.length];
      s.style.left = (innerWidth / 2 - 90 + Math.random() * 180) + 'px';
      s.style.bottom = (60 + Math.random() * 60) + 'px';
      s.style.animationDelay = (i * 0.06) + 's';
      document.documentElement.append(s);
      setTimeout(() => s.remove(), 1900);
    }
  }
  function giggle() { burst('confetti'); }
  function roomMood(kind = 'sparkle') {
    const old = document.querySelector('.momo-room'); if (old) old.remove();
    const d = document.createElement('div'); d.className = 'momo-room';
    const colors = { hearts:'#ff8dbb55', confetti:'#ffb70355', sleepy:'#94a3b855', hug:'#c4b5fd55', sparkle:'#ff8dbb44', breathe:'#93c5fd44' };
    d.style.setProperty('--momo-glow', colors[kind] || colors.sparkle);
    document.documentElement.append(d); setTimeout(() => d.remove(), 2900);
  }
  function breatheOrb() {
    roomMood('breathe');
    const d = document.createElement('div');
    d.style.cssText = 'position:fixed;left:50%;bottom:120px;transform:translateX(-50%);width:90px;height:90px;border-radius:50%;background:radial-gradient(circle,#fff8,#93c5fd88);z-index:2147483646;pointer-events:none;animation:momoBreath 4.8s ease-in-out forwards;box-shadow:0 0 40px #93c5fd88';
    document.documentElement.append(d); setTimeout(() => d.remove(), 5000);
  }

  // ---------- Editable fields ----------
  const isField = el => el && (el.isContentEditable || el.tagName === 'TEXTAREA' ||
    (el.tagName === 'INPUT' && /^(text|search|email|url|tel|password|number|)$/.test(el.getAttribute('type') || '')));
  const deepActive = () => {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return el;
  };
  let lastField;
  document.addEventListener('focusin', e => { const el = e.composedPath()[0]; if (isField(el)) lastField = el; }, true);
  // The page's main text box: the biggest, lowest, best-labelled field (Claude, ChatGPT, search pages…).
  function mainField() {
    let best = null, top = 0;
    for (const el of document.querySelectorAll('textarea,input,[contenteditable=""],[contenteditable=true]')) {
      if (!isField(el) || !visible(el) || el.disabled || el.readOnly) continue;
      const r = el.getBoundingClientRect();
      const label = [el.getAttribute('aria-label'), el.placeholder, el.getAttribute('data-placeholder')].join(' ');
      const score = (el.isContentEditable || el.tagName === 'TEXTAREA' ? 2 : 1) + (/message|prompt|ask|chat|search|reply|talk|write/i.test(label) ? 2 : 0)
        + (r.top > innerHeight * 0.4 ? 1 : 0) + Math.min(1, r.width / (innerWidth * 0.5));
      if (score > top) { best = el; top = score; }
    }
    return best;
  }
  function field() {
    let el = isField(deepActive()) ? deepActive() : lastField;
    if (!el?.isConnected) el = mainField(); // nothing focused: use the page's main box
    if (!el) throw new Error('No text box found on this page');
    lastField = el;
    el.focus();
    return el;
  }
  const notify = el => ['input', 'change'].forEach(n => el.dispatchEvent(new Event(n, { bubbles: true })));
  // The native setter bypasses React's value tracking, so it notices the change.
  function setValue(el, value) {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, value);
    notify(el);
  }
  function type(text) {
    const el = field();
    if (el.isContentEditable) {
      const sel = getSelection();
      if (!el.contains(sel.anchorNode)) { // put the caret at the end of the editor
        const range = document.createRange();
        range.selectNodeContents(el); range.collapse(false);
        sel.removeAllRanges(); sel.addRange(range);
      }
      if (!document.execCommand('insertText', false, text)) throw new Error('This editor rejected the text');
      return el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const start = el.selectionStart ?? el.value.length, end = el.selectionEnd ?? el.value.length;
    setValue(el, el.value.slice(0, start) + text + el.value.slice(end));
    try { el.setSelectionRange(start + text.length, start + text.length); } catch { /* email/number inputs */ }
  }
  function selectAll() {
    const el = field();
    el.isContentEditable ? document.execCommand('selectAll') : el.select();
  }
  function clear() {
    const el = field();
    if (!el.isContentEditable) return setValue(el, '');
    selectAll();
    document.execCommand('delete');
  }
  function enter() {
    const el = isField(deepActive()) ? deepActive() : lastField?.isConnected ? lastField : document.activeElement;
    const opts = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true, composed: true };
    const proceed = el.dispatchEvent(new KeyboardEvent('keydown', opts));
    el.dispatchEvent(new KeyboardEvent('keyup', opts));
    if (!proceed) return; // the page handled it
    if (el.form && el.tagName !== 'TEXTAREA') el.form.requestSubmit();
    else if (el.matches('a,button')) el.click();
  }

  // ---------- Scroll and click ----------
  const visible = el => {
    const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  let _scroller, _scrollerAt = 0;
  function scroller() {
    const now = Date.now();
    if (_scroller?.isConnected && now - _scrollerAt < 2000) return _scroller;
    const main = document.scrollingElement;
    if (main && main.scrollHeight > main.clientHeight + 10) { _scroller = main; _scrollerAt = now; return main; }
    let best = main || document.body, score = -1;
    for (const e of document.querySelectorAll('main,[role="main"],article,.scroll,.scroller,[data-scroll]')) {
      if (e.scrollHeight > e.clientHeight + 10 && /auto|scroll|overlay/.test(getComputedStyle(e).overflowY)) {
        const s = e.clientHeight * e.clientWidth;
        if (s > score) { best = e; score = s; }
      }
    }
    if (score < 0) {
      for (const e of document.querySelectorAll('div,section,ul,pre')) {
        if (e.scrollHeight > e.clientHeight + 10 && /auto|scroll|overlay/.test(getComputedStyle(e).overflowY)) {
          const s = e.clientHeight * e.clientWidth;
          if (s > score) { best = e; score = s; }
        }
      }
    }
    _scroller = best; _scrollerAt = now; return best;
  }
  function scroll(dir) {
    const el = scroller(), behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    if (dir === 'top') el.scrollTo({ top: 0, behavior });
    else if (dir === 'bottom') el.scrollTo({ top: el.scrollHeight, behavior });
    else el.scrollBy({ top: (dir === 'up' ? -0.8 : 0.8) * innerHeight, behavior });
  }
  const clean = s => (s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  function score(label, q) {
    if (!label) return 0;
    if (label === q) return 4;
    if (label.startsWith(q)) return 3;
    if (label.includes(q)) return 2;
    const words = q.split(' '), have = label.split(' ');
    const ratio = words.filter(w => have.includes(w)).length / words.length;
    return ratio >= 0.6 ? ratio : 0;
  }
  // Overlay pieces sit outside the page's own elements and ignore the mouse.
  let cursor, lastPointed;
  const overlay = css => Object.assign(document.createElement('div'), { style: `all:initial;position:fixed;z-index:2147483646;pointer-events:none;${css}` });
  function point(el, label) {
    const r = el.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    if (!cursor?.isConnected) {
      cursor = overlay(`left:${innerWidth / 2}px;top:${innerHeight}px;width:18px;height:18px;margin:-9px;border-radius:50%;background:${accent};box-shadow:0 0 14px ${accent};transition:left .35s ease,top .35s ease,opacity .4s`);
      document.documentElement.append(cursor);
    }
    Object.assign(cursor.style, { opacity: '1', left: cx + 'px', top: cy + 'px' });
    const parts = [overlay(`border:3px solid ${accent};border-radius:8px;box-shadow:0 0 0 4px ${accent}55;transition:opacity .4s;left:${r.left - 4}px;top:${r.top - 4}px;width:${r.width + 8}px;height:${r.height + 8}px`)];
    if (label) {
      const tag = overlay(`left:${Math.max(4, r.left)}px;top:${Math.max(4, r.top - 34)}px;padding:4px 10px;border-radius:99px;background:#14213d;color:#fff;font:600 13px system-ui,sans-serif`);
      tag.textContent = '→ ' + label;
      parts.push(tag);
    }
    document.documentElement.append(...parts);
    const hold = label ? 2500 : 500;
    setTimeout(() => { parts.forEach(p => { p.style.opacity = '0'; }); cursor.style.opacity = '0'; }, hold);
    setTimeout(() => parts.forEach(p => p.remove()), hold + 450);
  }
  function ripple(el) { // click feedback
    const r = el.getBoundingClientRect();
    const d = overlay(`left:${r.left + r.width / 2}px;top:${r.top + r.height / 2}px;width:24px;height:24px;margin:-12px;border-radius:50%;border:3px solid #4ade80`);
    document.documentElement.append(d);
    d.animate([{ transform: 'scale(.5)', opacity: 1 }, { transform: 'scale(3)', opacity: 0 }], 500).onfinish = () => d.remove();
  }
  function target(spoken) {
    const q = clean(spoken);
    let best, top = 0;
    const selector = 'a,button,summary,input[type=submit],input[type=button],[role=button],[role=link],[role=tab],[role=menuitem]';
    for (const el of document.querySelectorAll(selector)) {
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      const inView = r.bottom > 0 && r.top < innerHeight ? 0.5 : 0;
      const s = Math.max(...[el.innerText, el.getAttribute('aria-label'), el.title, el.value].map(v => score(clean(v), q)));
      if (s && s + inView > top) { best = el; top = s + inView; }
    }
    if (!best) throw new Error(`Nothing to click called "${spoken}"`);
    return best;
  }
  function click(spoken) {
    const best = target(spoken);
    best.scrollIntoView({ block: 'center' });
    best.focus();
    point(best);
    setTimeout(() => { ripple(best); best.click(); }, 350);
  }
  function pointTo(spoken) { // highlight only, no click
    const el = target(spoken);
    el.scrollIntoView({ block: 'center' });
    lastPointed = el; // "click it" clicks this
    point(el, spoken);
  }
  function clickLast() {
    const el = lastPointed;
    if (!el?.isConnected) return nth('first');
    lastPointed = null;
    point(el);
    setTimeout(() => { ripple(el); el.click(); }, 350);
  }
  function nth(word) { // "open the second video": the nth long-titled link in reading order
    const n = { first: 1, top: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6 }[word] || Number(word) || 1, seen = new Set();
    const ok = a => visible(a) && !a.closest('#tads,#tadsb,[data-text-ad]') && !seen.has(a.href) && seen.add(a.href); // skips ads and repeats
    let links = [];
    for (const sel of ['a#video-title', 'a:has(h3)', 'h2 > a[href]', 'a[data-testid="result-title-a"]']) { // YouTube, Google, Bing, DuckDuckGo
      seen.clear();
      links = [...document.querySelectorAll(sel)].filter(ok);
      if (links.length >= n) break;
    }
    if (links.length < n) { // any other page: long-titled links in reading order
      seen.clear();
      links = [...document.querySelectorAll('a[href]')]
        .filter(a => ok(a) && a.innerText.trim().length >= 15 && a.getBoundingClientRect().bottom > 0)
        .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
    }
    const el = links[n - 1];
    if (!el) throw new Error(`Couldn't find result ${n}`);
    el.scrollIntoView({ block: 'center' });
    point(el, '#' + n);
    setTimeout(() => { ripple(el); el.click(); }, 450);
  }

  // ---------- Drawings: circle, arrow, note ----------
  const NS = 'http://www.w3.org/2000/svg';
  let svg, marks = [];
  function clearMarks() { marks.forEach(m => m.remove()); marks = []; svg = null; try { CSS.highlights.delete('hc-hl'); } catch { /* not supported */ } }
  function layer() {
    if (!svg?.isConnected) {
      svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('style', 'all:initial;position:fixed;inset:0;width:100vw;height:100vh;z-index:2147483645;pointer-events:none');
      svg.innerHTML = `<defs><marker id="hc-head" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="${accent}"/></marker></defs>`;
      document.documentElement.append(svg);
      marks.push(svg);
      setTimeout(() => addEventListener('scroll', clearMarks, { once: true, passive: true }), 600); // drawings are fixed, so scrolling clears them
    }
    return svg;
  }
  function note(text, r) {
    const left = r ? Math.max(8, Math.min(innerWidth - 260, r.left)) : innerWidth - 280, top = r ? Math.min(innerHeight - 60, r.bottom + 12) : 20;
    const d = overlay(`left:${left}px;top:${top}px;max-width:250px;padding:8px 12px;border-radius:10px;background:#14213d;color:#fff;border-left:4px solid ${accent};font:14px/1.4 system-ui,sans-serif`);
    d.textContent = text;
    document.documentElement.append(d);
    marks.push(d);
    setTimeout(() => d.remove(), 30000);
  }
  function draw(shape, el, text) {
    const r = el.getBoundingClientRect(), s = layer(), cx = r.left + r.width / 2;
    const mk = (tag, attrs) => {
      const n = document.createElementNS(NS, tag);
      for (const k in attrs) n.setAttribute(k, attrs[k]);
      s.append(n);
      return n;
    };
    const stroke = { fill: 'none', stroke: accent, 'stroke-width': 4, 'stroke-linecap': 'round' };
    if (shape === 'circle') {
      const rx = r.width / 2 + 14, ry = r.height / 2 + 14, len = 6.3 * Math.max(rx, ry);
      const e = mk('ellipse', { ...stroke, cx, cy: r.top + r.height / 2, rx, ry, 'stroke-dasharray': len, 'stroke-dashoffset': len });
      e.animate([{ strokeDashoffset: len }, { strokeDashoffset: 0 }], { duration: 600, fill: 'forwards' });
    } else {
      const y2 = Math.max(10, r.top - 6);
      mk('line', { ...stroke, x1: Math.max(10, cx - 100), y1: Math.max(10, y2 - 80), x2: cx - 6, y2, 'marker-end': 'url(#hc-head)' });
    }
    if (text) note(text, r);
  }
  function annotate({ shape, text }) { // voice: "circle the settings button", "arrow to search", "note remember this"
    if (shape === 'note') return note(text, lastPointed?.isConnected ? lastPointed.getBoundingClientRect() : null);
    const el = target(text);
    el.scrollIntoView({ block: 'center' });
    lastPointed = el;
    draw(shape, el);
  }
  function agentAnnotate({ id, shape, text }) {
    const el = item(id);
    el.scrollIntoView({ block: 'center' });
    lastPointed = el;
    shape === 'note' ? note(text, el.getBoundingClientRect()) : draw(shape, el, text);
  }

  // ---------- Answer card and on-screen confirmation ----------
  let cardHost, pending;
  const closeCard = () => { cardHost?.remove(); cardHost = null; };
  function card(title, text, buttons) {
    closeCard();
    cardHost = document.createElement('hey-chrome-card');
    const sh = cardHost.attachShadow({ mode: 'closed' });
    sh.innerHTML = `<style>.c{position:fixed;right:20px;bottom:90px;z-index:2147483647;width:min(340px,88vw);max-height:50vh;overflow:auto;box-sizing:border-box;padding:14px 16px;border-radius:14px;background:#14213d;color:#fff;border-top:4px solid ${accent};box-shadow:0 8px 30px #0006;font:14px/1.5 system-ui,sans-serif}
      .h{display:flex;align-items:center;gap:8px;margin-bottom:6px}h4{margin:0;font-size:12px;letter-spacing:.15em;color:${accent}}
      .ava{width:22px;height:22px;border-radius:6px}p{margin:0;white-space:pre-wrap}.b{display:flex;gap:8px;margin-top:12px}
      button{flex:1;padding:7px;border:0;border-radius:8px;font:600 13px system-ui,sans-serif;cursor:pointer}.y{background:${accent};color:#14213d}.n{background:#ffffff22;color:#fff}</style>
      <div class="c" role="dialog"><div class="h"><img class="ava" alt="Momo" src="${avatar}"><h4></h4></div><p></p><div class="b"></div></div>`;
    sh.querySelector('h4').textContent = title;
    sh.querySelector('p').textContent = text;
    for (const [label, cls, fn] of buttons) {
      const b = document.createElement('button');
      b.className = cls; b.textContent = label; b.onclick = fn;
      sh.querySelector('.b').append(b);
    }
    document.documentElement.append(cardHost);
    const mine = cardHost;
    setTimeout(() => { if (cardHost === mine) closeCard(); }, 40000);
  }
  function askConfirm(text) {
    return new Promise(resolve => {
      const done = ok => { pending = null; closeCard(); resolve(ok); };
      pending = done;
      card('CONFIRM', text + '\n\nSay “yes” or “no”.', [['Allow', 'y', () => done(true)], ['Cancel', 'n', () => done(false)]]);
      setTimeout(() => { if (pending === done) done(false); }, 20000);
    });
  }
  function confirm(yes) {
    if (!pending) throw new Error('Nothing to confirm');
    pending(!!yes);
  }

  // ---------- Agent access ----------
  let items = [], lookSig = '';
  const nameOf = el => (el.getAttribute('aria-label') || el.innerText || el.placeholder || el.title || el.name ||
    (/^(submit|button)$/.test(el.type) ? el.value : '') || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  function look(opts = {}) {
    const mode = opts.mode || 'viewport';
    const all = [...document.querySelectorAll('a[href],button,input:not([type=hidden]):not([type=password]),textarea,select,summary,[contenteditable=true],[role=button],[role=link],[role=tab],[role=menuitem]')];
    const vh = innerHeight;
    const scored = [];
    for (const el of all) {
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.bottom < 0 || r.top > vh * 2 && mode === 'viewport') continue;
      if (mode === 'focused') {
        const a = deepActive();
        if (!a || !(el === a || el.contains(a) || a.contains(el) || Math.abs(r.top - a.getBoundingClientRect().top) < 600)) continue;
      }
      const inView = r.top >= 0 && r.bottom <= vh ? 2 : r.top < vh ? 1 : 0;
      scored.push({ el, r, score: inView + (isField(el) ? 1 : 0) + Math.min(1, r.width / 300) });
    }
    scored.sort((a,b)=> (b.score-a.score) || (a.r.top-b.r.top));
    items = scored.slice(0, mode === 'full' ? 120 : 60).map(x => x.el);
    const list = items.map((el, i) => `${i}: ${isField(el) ? 'field' : el.tagName.toLowerCase()} "${nameOf(el).slice(0,60)}"`).join('\n');
    const textLimit = mode === 'full' ? 3500 : 1400;
    const sel = (getSelection()?.toString() || '').trim().slice(0, 500);
    const pageText = (sel ? `Selected: ${sel}\n\n` : '') + document.body.innerText.slice(0, textLimit);
    const out = `${document.title}\n${location.href}\n\nElements:\n${list}\n\nPage text:\n${pageText}`;
    const sig = out.length + ':' + list.length + ':' + document.title;
    if (sig === lookSig && mode !== 'full') return out + '\n\n(unchanged)';
    lookSig = sig;
    return out;
  }
  function item(id) {
    if (!items[id]?.isConnected) throw new Error('That element is gone. Call look again');
    return items[id];
  }
  async function agentClick({ id, risky }) {
    const el = item(id);
    el.scrollIntoView({ block: 'center' });
    point(el);
    const { confirmRisky = true } = await chrome.storage.local.get({ confirmRisky: true });
    if (confirmRisky && new RegExp(risky, 'i').test(nameOf(el)) && !(await askConfirm(`Momo wants to click “${nameOf(el)}”.`))) throw new Error('The user declined');
    setTimeout(() => { ripple(el); el.click(); }, 250);
  }
  function agentFill({ id, text }) {
    lastField = item(id);
    if (!isField(lastField) || lastField.type === 'password') throw new Error('Not a fillable field');
    const name = [lastField.name, lastField.id, lastField.getAttribute('aria-label'), lastField.placeholder].join(' ').toLowerCase();
    if (/password|passcode|otp|2fa|cvv|cvc|card number|security code/.test(name)) throw new Error('Refusing to fill a sensitive field');
    lastField.focus();
    clear();
    type(text);
  }
  function agentSelect({ id, option }) {
    const el = item(id);
    if (el.tagName !== 'SELECT') throw new Error('Not a dropdown');
    const o = [...el.options].find(x => clean(x.text) === clean(option)) || [...el.options].find(x => clean(x.text).includes(clean(option)));
    if (!o) throw new Error('No such option');
    el.value = o.value;
    notify(el);
  }
  function sendMsg() { // clicks the page's Send button, or presses Enter if there isn't one
    const btn = [...document.querySelectorAll('button,[role=button]')].find(b => visible(b) && !b.disabled && b.getAttribute('aria-disabled') !== 'true'
      && /\bsend\b|submit/i.test([b.getAttribute('aria-label'), b.title, b.getAttribute('data-testid')].join(' ')));
    if (!btn) return enter();
    point(btn);
    setTimeout(() => { ripple(btn); btn.click(); }, 350);
  }
  function agentEnter({ id }) {
    const el = item(id);
    if (!/search|^q$/i.test([el.type, el.name, el.getAttribute('role'), nameOf(el)].join(' ').replace(/ q /, ' search ')) && el.name !== 'q')
      throw new Error('Enter is only allowed in search fields. Ask the user to say "press enter"');
    el.focus();
    lastField = el;
    enter();
  }
  function getText({ what, copy }) {
    const text = what === 'selection' ? (getSelection()?.toString() || '') : (document.body?.innerText || '');
    const out = text.trim().slice(0, 6000);
    if (copy && out) navigator.clipboard?.writeText(out).catch(() => {});
    return out || (what === 'selection' ? 'No selection' : '');
  }
  function readAloud({ what }) {
    const text = getText({ what }).slice(0, 4000);
    if (!text) throw new Error('Nothing to read');
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    speechSynthesis.speak(u);
    return 'reading';
  }
  function stopReading() { speechSynthesis.cancel(); return 'stopped'; }
  function findText(q) {
    const text = String(q || '').trim();
    if (!text) throw new Error('Nothing to find');
    const found = window.find(text, false, false, true, false, true, false);
    if (!found) throw new Error(`Could not find "${text}" on this page`);
    const sel = getSelection();
    const node = sel?.anchorNode?.parentElement;
    if (node) { node.scrollIntoView({ block: 'center' }); point(node, text); }
    return 'found';
  }

  function pickVoice(name, lang) {
    const voices = speechSynthesis.getVoices();
    if (name && name !== 'auto-female') {
      const exact = voices.find(v => v.name === name);
      if (exact) return exact;
    }
    const want = /^ne/i.test(lang || '') ? '^ne' : /^hi/i.test(lang || '') ? '^hi' : '^en';
    const pool = voices.filter(v => new RegExp(want, 'i').test(v.lang));
    return pool.find(x => /Google UK English Female|Google US English|Samantha|Victoria|Karen|Lekha|female/i.test(x.name))
      || pool.find(x => /Microsoft (Aria|Jenny|Zira|Ava)/i.test(x.name)) || pool[0] || null;
  }
  function speakOnPage(opts = {}) {
    const text = typeof opts === 'string' ? opts : opts.text;
    const t = String(text || '').replace(/^✓\s*/, '').replace(/\s*·\s*\d+\s*ms$/, '').trim();
    if (!t || typeof speechSynthesis === 'undefined') return;
    try {
      speechSynthesis.cancel();
      const vol = typeof opts.volume === 'number' ? Math.max(0, Math.min(1, opts.volume)) : 0.95;
      const parts = Array.isArray(opts.segments) && opts.segments.length ? opts.segments : [{ text: t.slice(0, 220), lang: opts.lang || 'en-US' }];
      for (const p of parts) {
        const u = new SpeechSynthesisUtterance(String(p.text).slice(0, 220));
        const v = pickVoice(opts.voiceName, p.lang);
        if (v) u.voice = v; else u.lang = p.lang || opts.lang || 'en-US';
        u.rate = 0.96; u.pitch = 1.08; u.volume = vol;
        speechSynthesis.speak(u);
      }
    } catch {}
  }
  function stopSpeech() { if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel(); }
  // ---------- Research: read the page, find passages, highlight them while the cursor visits each ----------
  let hlSheet;
  function readPage({ max } = {}) {
    const text = (document.body?.innerText || '').replace(/\n{3,}/g, '\n\n').trim();
    return `${document.title}\n${location.href}\n\n${text.slice(0, max || 24000)}`;
  }
  function findInPage({ query }) {
    const text = document.body?.innerText || '', lower = text.toLowerCase(), out = [];
    for (const term of String(query || '').split('|').map(s => s.trim().toLowerCase()).filter(Boolean).slice(0, 6)) {
      let from = 0, n = 0;
      while (n < 3) {
        const i = lower.indexOf(term, from);
        if (i < 0) break;
        out.push(`[${term}] …${text.slice(Math.max(0, i - 140), i + term.length + 140).replace(/\s+/g, ' ')}…`);
        from = i + term.length + 140; n++;
      }
    }
    return out.length ? out.join('\n') : 'No matches on this page';
  }
  // Looks for the phrase inside single text nodes; if it isn't found, tries its first words.
  function rangesFor(phrase, limit = 2) {
    const out = [];
    const tryFind = needle => {
      const lower = needle.toLowerCase();
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
        acceptNode: n => n.parentElement && !/^(SCRIPT|STYLE|NOSCRIPT)$/.test(n.parentElement.tagName) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
      });
      for (let n = walker.nextNode(); n && out.length < limit; n = walker.nextNode()) {
        const i = n.data.toLowerCase().indexOf(lower);
        if (i < 0) continue;
        const r = document.createRange();
        r.setStart(n, i); r.setEnd(n, i + needle.length);
        if (r.getBoundingClientRect().width > 0) out.push(r);
      }
    };
    tryFind(phrase);
    const words = phrase.split(/\s+/);
    for (const k of [6, 3]) if (!out.length && words.length > k) tryFind(words.slice(0, k).join(' '));
    return out;
  }
  function highlightText({ phrases }) {
    if (!CSS.highlights) throw new Error('This Chrome cannot highlight text');
    const list = String(phrases || '').split('|').map(s => s.trim()).filter(Boolean).slice(0, 6);
    if (!list.length) throw new Error('Nothing to highlight');
    const found = list.flatMap(p => rangesFor(p).map(r => ({ r, p })));
    if (!found.length) throw new Error('Those phrases were not found on this page. Copy them exactly from read_page');
    hlSheet = new CSSStyleSheet(); // constructed sheets ignore the page's content-security rules
    hlSheet.replaceSync(`::highlight(hc-hl){background:${accent}99;color:inherit}`);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets.filter(s => s !== hlSheet), hlSheet];
    CSS.highlights.set('hc-hl', new Highlight(...found.map(f => f.r)));
    found.slice(0, 5).forEach(({ r, p }, i) => setTimeout(() => { // the cursor visits each highlight in turn
      r.startContainer.parentElement?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      setTimeout(() => point({ getBoundingClientRect: () => r.getBoundingClientRect() }, p.slice(0, 40)), 350);
    }, i * 1600));
    return `highlighted ${found.length} passage(s): ${found.map(f => f.p).join(' | ').slice(0, 300)}`;
  }

  const actions = { readPage, findInPage, highlight: highlightText, annotate, agentAnnotate, clearMarks, confirm, clickLast, send: sendMsg, look: v => look(v || {}), agentClick, agentFill, agentEnter, agentSelect, point: pointTo, nth, type, clear, selectAll, enter, scroll, click, checkField: () => void field(), getText, readAloud, stopReading, stopSpeech, findText, speak: speakOnPage, momoFx: v => { if (v?.fx === 'laugh') giggle(); else if (v?.fx === 'breathe') breatheOrb(); else if (v?.fx) { burst(v.fx); roomMood(v.fx); } } };
  const onMessage = (msg, _, reply) => {
    try {
      if (msg.type === 'hud') hud(msg.text, msg.state, msg);
      if (msg.type === 'card') card('MOMO ' + ((MOODS[msg.mood||mood]||MOODS.sweet).face), msg.text, [['Close', 'n', closeCard]]);
      if (msg.type === 'momoFx') {
        if (msg.fx === 'laugh') giggle();
        else if (msg.fx === 'breathe') breatheOrb();
        else if (msg.fx) { burst(msg.fx); roomMood(msg.fx); }
      }
      Promise.resolve(msg.type === 'action' ? actions[msg.action](msg.value) : undefined)
        .then(data => reply({ ok: true, data }), e => reply({ ok: false, error: e.message }));
    } catch (e) {
      reply({ ok: false, error: e.message });
    }
    return true; // the reply may come later, for example after a confirmation
  };
  chrome.runtime.onMessage.addListener(onMessage);
  window.__heyChrome = { dispose() { host.remove(); try { chrome.runtime.onMessage.removeListener(onMessage); } catch { /* ignore */ } } };
})();
