# Hey Momo

## Install
1. Unzip the folder.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the `hey-chrome` folder.
4. On the setup tab, click **Allow microphone**. Pin the toolbar icon.

## Test (on a normal website)
1. "Hey Momo, open Wikipedia"
2. "Hey Momo, scroll down"
3. Click a text box, then "Hey Momo, type hello world"
4. "Hey Momo, start typing", speak, then "stop typing"
5. Say "Hey Momo", pause, then "new tab" within 4 seconds

The popup lists every command.

## Free-form commands
1. Create an API key at https://platform.claude.com (billed per use, separate from a Claude subscription).
2. Paste it in the popup. Pick your accent there too.
3. Try "Hey Momo, find a lo-fi music video on YouTube and play it".

Simple commands run instantly without AI. For other requests, your words, open tab titles and URLs, and the current page's text are sent to Anthropic. The key is stored unencrypted in this browser profile. Say "Hey Momo, stop" to cancel. The AI is blocked from risky clicks such as buy, send or delete; say those yourself. This guard matches English labels and is not foolproof, so watch it on sensitive sites.

## Gemini + auto model + spoken replies
1. Create a key at https://aistudio.google.com/apikey (starts with `AIza`) and paste it into **Gemini API key** in the popup.
2. Set **AI provider** to **Auto** (or **Gemini**) and leave **AI model** as `auto`. Momo reads Google's live `/v1beta/models` catalog and selects a fast model for simple requests and a stronger reasoning model for complex ones, with automatic fallback when a model is unavailable or hits a quota limit. There are no hardcoded model names; you can still type a specific model in **AI model** to override.
3. Turn on **Voice replies** and leave **Voice engine** on **Auto**: with a Gemini key, Momo discovers a warm female voice from Google's `/v1beta/voices` library (including Nepali when appropriate) and uses Gemini 3.8 Flash TTS (`v1beta/interactions`) with a gentle, friendly speaking style. Audio is **streamed** so playback starts before the whole reply is synthesized. Without a key, it uses your system's smoothest language-aware female voice. **Gemini 3.8 neural female** and **System female voice** let you force either engine.
4. Use the speaker button in the popup (or the **Reply volume** slider) to mute/unmute or adjust spoken replies. Speaking while Momo is talking interrupts playback; text in the HUD/card and the spoken text are kept in sync.

English, Nepali (Devanagari or romanized), Hindi, and mixed Nepali–English replies are routed automatically: Gemini handles mixed speech in one multilingual request, while the system fallback splits mixed text by script and picks the matching female voice. No local models are downloaded, so the extension stays small (~150 KB). Gemini TTS and voice discovery require your own API key and have not been live-tested in this environment (no Gemini key was available); the system-voice fallback is fully local. Chrome's own speech recognition still handles listening.

## Free setup with OpenRouter
1. Sign in at https://openrouter.ai and create a key under Keys (starts with `sk-or-`).
2. Paste it in the popup. The extension then uses `openrouter/free`.

Free accounts are limited to 20 requests a minute and 50 a day, and one AI command uses several requests. Simple commands use none. Your request, tabs and page text go to OpenRouter and a randomly chosen model provider, which may log or train on them.

## Wake once, then talk
Say "Hey Momo" once. It stays awake and listens for commands without the wake word. After 10 quiet minutes (change this in the popup) it sleeps; the toolbar shows `zzz`. Say "go to sleep" to sleep sooner, or "Hey Momo" to wake. "Stop" cancels a running AI task.

While awake, speech without the wake word is acted on only if it starts like a command (open, search, click, scroll…), so ordinary talk is ignored. Say "Hey Momo" first to give any free-form request. Known commands run about half a second after you pause. "Open YouTube and search lo-fi" runs both in order. A yellow ring shows each element before it is clicked.

## Momo features
- **Status and mute:** the popup shows Listening, Asleep or Muted, a live transcript and history. The mute button (or Alt+Shift+J) releases the microphone at once.
- **Context:** "open YouTube", "search AI tutorials" (searches YouTube while you're on it), "open the second video". Follow-ups work with an AI key because Momo remembers the last few requests.
- **Pointing:** "point to settings" highlights it with a cursor and label; "click it" clicks.
- **Multi-tab:** with an AI key, "open three AI tool sites and compare them" opens them in background tabs, reads each and summarizes.
- **Browser pages:** "open history / downloads / bookmarks".
- **Not included:** webcam gestures, side panel, offline/local neural voice models (too large for this extension). Screenshot vision is available in Careful mode and teaching mode.

## Talking to AI sites (Claude, ChatGPT…)
Open the site, wake Momo, then say "ask what is a black hole". It finds the page's main message box, types your question and presses Enter. "Write a short poem" types without sending, and "send it" clicks the Send button. You don't need to click the box first.

## Search and open
"Search Grok AI and go inside the first link" searches, waits for the results page, then opens the top result (ads skipped). "Open [any name]" opens known sites directly and otherwise searches and opens the top result. Say "click it" after "point to…" to click what it pointed at. Chained commands can be joined with "and", "then" or a pause.

## New features
- **Type or talk:** the popup has a command box; typed commands work like spoken ones. Alt+Shift+K, or clicking the orb, starts or stops listening.
- **Drawing:** "circle the settings button", "arrow to search", "note remember this", "clear drawings", "make the notes blue". Drawings clear when you scroll.
- **Teach mode:** "teach me how to change my profile picture" circles each step without clicking. Say "next step" to continue.
- **Answers on screen:** long AI answers and page summaries appear in a card on the page.
- **Confirmations:** when the AI is about to click something like Send, Buy or Delete, a card asks. Say "yes" or "no", or press the button. Risky-action confirmations can be toggled in Settings.
- **Steering:** while the AI works, say what to change ("no, the second one") and it takes the note into account. "Stop" cancels.
- **Tab power commands:** "close duplicate tabs", "close other tabs", "close tabs to the right", "mute other tabs", "unmute all tabs", "group tabs by domain", "move tab to new window", "save session [name]", "open session [name]".
- **Page tools:** "summarize this page", "copy URL/title/selection", "read this page/selection", "stop reading", "find on page [text]", "zoom in/out/reset zoom", "print page".
- **Macros:** save JSON macros in Settings (name -> list of commands), then run with "run macro [name]".
- **Speed:** Fast reads page structure. Careful also takes screenshots. Fast mode uses a smaller viewport-focused page snapshot for lower latency.
- **Standing instructions, daily request counter, API key clear, and history clear** are in Settings. The counter is local, so it can differ from OpenRouter's own limit.

## Momo personality & desk (v2.5)
- **Less-robotic voice (fix):** Momo's speech is tuned to feel more human now. She uses natural/neural system voices first (when your OS has them), speaks in shorter chunks with small pauses, varies rate/pitch slightly so it doesn't sound canned, and humanizes confirmations ("Okay, opened..." instead of robotic status text). For the most real voice, set **Voice engine = Gemini 3.8 neural** with a Gemini key; without a key, the improved system-voice path is used.
- **Voice vibe:** pick a voice character in Settings: **Soft girl**, **Soft boy** (gentle real-boy vibe), **Big sister**, **Storyteller**, or **Whisper**. Try: "use soft boy voice", then "voice preview".
- **Real one-to-one chat:** talk to Momo like a person — "I'm bored/tired/sad", "how are you?", "that's a nice idea", "good morning", "miss you", "roast me gently". She reacts with little "hmm/aww/hehe/mmm" moments, remembers your name (`my name is ...`), and laughs back when you laugh.
- **Surprise fun:** "surprise me", "vibe check", "give me a fortune", "give me an affirmation", "breathe with me", "give me a tiny mission", "dance / party mode", "compliment me", "make me laugh". Momo answers with cute mood effects on the page (sparkles/hearts/confetti/calm glow).
- **Browser-life surprises:** "browser vibe" / "roast my tabs" (a playful tab-chaos report), "roast this page", "pick a random tab", "focus sprint 25 minutes" (starts a real timer + focus mode).
- **Bond & scrapbook:** Momo keeps a tiny local bond + daily streak as you interact (shown in popup). "what's our bond?", "dear diary I finally finished that thing", "read my scrapbook". Stored locally, capped small.
- **Mood/face:** HUD + popup show Momo's live mood face (sweet/playful/calm/curious/sleepy/hyped) and mood glow.
- **Timers, focus, notes, translate/explain, custom phrases:** same as before — alarms/notifications, focus mode, local notes memory, translation/explain cards, and `phrase = command/URL` custom phrases.
- All plain JS + Chrome built-in APIs. No local models, no extra packages, no big assets. Folder stays ~468 KB.

## Other languages
Spoken replies detect Nepali, Hindi and English automatically, including mixed Nepali–English. For *listening*, pick a speech language in Settings, or say "switch to Hindi" (also Nepali, Spanish and others). Chrome's speech recognition can't detect the language by itself, so you choose one at a time. Built-in commands are English; in another language, requests go to the AI (needs your key), which understands the language and replies in it. The wake word is matched as written, so the recognizer may spell "Hey Momo" differently in another script. If it doesn't wake, set the wake word to how the text appears in the pill.

## Speed
Each confirmation shows how long the extension took after Momo heard you, for example "✓ Opening youtube · 120 ms". Chrome's own speech recognition adds about a second after you stop talking, which no code here can remove. Known commands fire 0.25 to 0.45 seconds after you pause. A page you open loads on its own; Momo only waits for it when another command is chained ("open YouTube and search…").

## Quiet voice
The popup's **Quiet voice boost** raises soft speech before Chrome hears it (Chrome 135 or newer). Try **Strong** if Auto still misses you. Boost can't fix a distant microphone, so sit close.

## Behavior and limits
- If Chrome refuses speech recognition in the hidden document, a pinned "listening" tab opens instead. Keep it open.
- Dictation inserts each phrase when you pause; words in progress show in the HUD.
- "Select all" only selects; "clear text" erases.
- Pages such as `chrome://`, the New Tab page and the Web Store block in-page commands and the HUD. Tab commands still work; a toolbar badge confirms.
- Fields inside iframes are not supported. Canvas editors such as Google Docs may reject typing.
- Simulated Enter submits forms, but some sites ignore synthetic key presses.
- Needs internet and Google Chrome. Audio is sent to Google for transcription.

## Troubleshooting
Check errors under `chrome://extensions` > Hey Momo > **Inspect views** (service worker, `src/offscreen/offscreen.html`).


## Research mode (v2.2)
Say "search taxi driver web series", then ask a follow-up such as "does it have any superpowers?". Momo opens a good page, reads it, highlights the passages that answer you while the on-screen cursor visits each one, and shows a short summary card. Say "clear drawings" to remove the highlights.
With a Gemini key there is no request cap inside the extension by default (set 0 for none, or a number to cap it). Google's own free-tier quota still applies per model, so Momo tries other Gemini models when one is rate-limited.
