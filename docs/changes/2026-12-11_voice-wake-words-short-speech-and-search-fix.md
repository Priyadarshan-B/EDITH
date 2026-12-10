# Voice: Wake Words, Short Speech, "Explain More", Status Cues, No "Sir", and Web Search Fix

## 1. When
December 11, 2026, as part of the upgrade request.

## 2. Why
The request asked for these changes:
- Wake words "Hi/Hey EDITH" and "Hi/Hey Bulbasaur", editable from the app.
- Short spoken answers by default; "explain more" should give the full answer.
- Small spoken status lines such as "Searching, boss…" while EDITH works.
- No more "Sir".
- Faster, more reliable listening.

Web search answers were also failing.

## 3. How it happened
- **No wake model for these words.** The wake-word library (openWakeWord) only ships models for other words such as "hey jarvis". Nothing listened for "EDITH" or "Bulbasaur".
- **Web search failed.** The DuckDuckGo MCP search tool was called with empty arguments, so it answered "Invalid arguments". The app treated that error text as a real answer.
- **The news topic "AI" was dropped** because it is shorter than three letters.
- **The spoken summary sometimes said "news: ."** because of leftover punctuation.
- **The dashboard showed made-up numbers** when nothing had been measured: 98% success, "+2.5", 1.2 s and a fixed model name.

## 4. Solution

### Wake words
- **Phrase spotting** (`voice_worker/wake_phrases.py`, `voice_worker/engine.py`):
  - While idle, short bursts of speech are transcribed with the small local Whisper model (base.en) and compared with the wake phrases.
  - Common mishearings are allowed, for example "eddie" for EDITH and "bulba sore" for Bulbasaur.
  - "edit the document" is *not* treated as a wake word.
  - "Hi EDITH, open VS Code" wakes EDITH and runs the command in one go.
- **Settings:**
  - Stored in `data/wake_words.json`.
  - Edited from **System → Settings → Wake words** in the app (phrases, name-only wake, strictness).
  - API: `GET/PUT /api/v1/voice/wake-words` and `POST /api/v1/voice/wake-check` (`backend/edith/api/v1/voice.py`).
  - The voice worker picks up changes immediately.
- **Typed chat:** a wake phrase at the start of a typed message is removed. "Hey EDITH" alone gets "Yes, boss? I'm listening."

### Faster and more reliable listening
Changes in `voice_worker/stt.py`, `voice_worker/config.py` and `voice_worker/engine.py`:
- A smaller beam size.
- Shorter end-of-speech silence (600 ms).
- Timeouts: listening stops after 7 s of silence, and processing gives up after 60 s.
- The audio queue drops old chunks instead of blocking.
- Better interruption (barge-in) handling.

### Short speech and "explain more" (`backend/edith/core/conversation.py`)
- Short speech is the default. EDITH speaks a short summary of long answers, and the full text stays on screen.
- "Explain more" or "tell me more about that" gives the detailed answer, spoken in full.
- Status cues such as "Searching, boss…", "On it!" and "Analyzing…" show in the chat bubble and are spoken for voice requests.
- The cue text is held in `frontend/src/stores/chatStore.ts`, and `frontend/src/screens/ChatAgentsScreen.tsx` shows and speaks it.

### Other fixes
- **"Sir" removed:** it was replaced in the replies, the voice greetings and two of the training data files.
- **Web search fix:**
  - `backend/edith/core/orchestrator.py` fills in the search query when the tool was given none.
  - `backend/edith/api/v1/chat.py` recognises error or empty results and falls back to the built-in web search, then to news.
  - `backend/edith/providers/news_lookup.py` maps "AI" to "artificial intelligence AI".
- **Real dashboard numbers:**
  - New `backend/edith/core/metrics.py` records the real response time and success of each chat.
  - `backend/edith/api/v1/dashboard.py` shows those values, or "not measured yet" when there are none.
  - `frontend/src/screens/DashboardScreen.tsx` no longer shows the made-up numbers.

### Tests
- **Unit tests:** `backend/tests/test_wake_phrases.py` (4 tests) and the voice tests in `backend/tests/test_desktop_features.py`.
- **Wake words with the real voice engine**, fed with computer-generated speech:
  - "Hey EDITH" → starts listening.
  - "Hi EDITH, open VS Code" → command received.
  - "Hey Bulbasaur" and "Hi Bulbasaur, show my reminders for today" both worked.
  - "I need to edit this document" and "What a lovely day" did **not** wake it (correct).
- **Live chat:** "latest AI news today" returned headlines.
- **Limitation:** wake words were not tested with a real microphone and a real voice.
