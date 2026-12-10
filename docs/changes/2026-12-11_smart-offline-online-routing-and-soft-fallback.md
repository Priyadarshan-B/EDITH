# Smart Offline / Online Model Switching With a Gentle Fallback

## 1. When
December 11, 2026. Chat replies sometimes showed raw error text (for example `[Ollama error: ...]`), and EDITH always used one fixed model.

## 2. Why
- The configured local model `gemma4:e2b` is **not installed**. Only `edith:latest` and `qwen2.5:3b` are, and the rule is "no new downloads".
- When a model failed, its error text was sent to the user **as if it were the answer**, so the backup model never ran.
- There was no way to say "keep this private / offline" or "use the stronger cloud model for this".

## 3. How it happened
Each provider (Ollama, Groq, Gemini) caught its own errors and `yield`ed them as normal text. The manager saw "text arrived" and assumed success. Ollama also had its own hidden Gemini fallback, and Gemini was asked for `gemini-2.5-pro`, which this API key cannot use (404).

## 4. Solution
- **Providers now raise `ProviderUnavailable`** instead of returning error text (`providers/base.py`, `ollama.py`, `groq_provider.py`, `cloud_gemini.py`). Gemini now tries `gemini-2.5-flash` first, remembers models that return 404, and sends the key in a header instead of the URL.
- **Routing per message** (`providers/manager.py`):
  - **Auto** (default): greetings, PC/desktop and personal requests stay **offline** on `edith:latest`. News, "latest", code and long or heavy requests go **online** to Groq `openai/gpt-oss-120b`, then Gemini `gemini-2.5-flash`.
  - **Offline** / **Online** modes can be forced, and the choice is saved in `data/llm_routing.json`.
  - With no internet (quick cached check), everything stays local. If the first engine fails, the next one is tried.
  - Only installed Ollama models are used (`edith:latest` first, then `qwen2.5:3b`). Nothing is downloaded.
- **Gentle fallback:** if every engine is down, EDITH answers kindly ("I'm sorry, Boss, I can't reach any of my thinking engines at the moment…") instead of an error.
- **API:** `GET/POST /api/v1/chat/routing`, plus `GET /api/v1/chat/routing/preview?q=` to see where a message would go. Chat streams now send a `route` event (offline/online, provider, model, reason).
- **App:** an Auto / Offline / Online switch in Chat, a "Smart model" pill, a small badge under each reply ("Offline · edith:latest" or "Online · openai/gpt-oss-120b"), an engine status pill in the top bar, and an "AI Engines" card on the System page. Error messages in the app now use the same soft tone.
- **Config:** `config/default_config.yaml` and `backend/edith/config.py` now default to `edith:latest` / `qwen2.5:3b`, with `routing_mode: auto`.
- **Web search backup:** the DuckDuckGo MCP search often blocks automated requests ("anomaly"). When that happens, chat now quietly uses Bing RSS and Google News RSS through `resilient_web_search` in `tools/web_search.py`. No API key is needed.
- **Tests:** `backend/tests/test_routing_and_automation.py` covers query classification, falling through to the next engine, and the soft message when all engines are down. Older tests were updated to the new default models.
- **Files changed:** `backend/edith/providers/{base,ollama,groq_provider,cloud_gemini,manager}.py`, `backend/edith/api/v1/{chat,health,dashboard}.py`, `backend/edith/tools/web_search.py`, `backend/edith/config.py`, `config/default_config.yaml`, `frontend/src/api/client.ts`, `frontend/src/stores/{systemStore,chatStore}.ts`, `frontend/src/types/index.ts`, `frontend/src/App.tsx`, `frontend/src/screens/ChatAgentsScreen.tsx`, `frontend/src/components/ui/EnginesCard.tsx`, `frontend/src/components/layout/TopNavBar.tsx`, `backend/tests/*`.
