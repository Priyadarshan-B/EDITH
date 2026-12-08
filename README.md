# EDITH (Even Dead, I'm The Hero)
**Personal AI Desktop & Mobile Operating Assistant | Local-First | Voice-Enabled | Intelligent Automation**

Inspired by next-generation assistive intelligence, EDITH is an extensible, privacy-focused, local-first personal AI operating assistant across **Windows Desktop** (`react-native-windows`) and **Android / iOS Mobile** (`react-native`). It blends continuous wake-word listening, local LLM orchestration, verified desktop automation, semantic vector memory, and real-time agent observability.

---

## 🛠 Tech Stack Overview

- **Desktop & Mobile Framework**: React Native CLI `0.76.6` + `react-native-windows` (WinUI/UWP C++), Android, and iOS
- **UI & Animations**: React Native Reanimated 3, React Native SVG (particle orb, radial gauges, segmented meters, stepped charts, live waveform), FlashList, Lucide React Native
- **Client Data & Caching**: TanStack Query v5, Zustand v5, AsyncStorage-hydrated O(1) KV cache, cross-platform XHR SSE streaming, WebSocket real-time hub
- **Backend & AI Orchestration**: Python 3.11+, FastAPI, GZipMiddleware, Pydantic v2, AsyncIO FSM
- **Relational Storage**: SQLite (WAL mode, `NORMAL` sync, 64MB cache, mmap, composite indexes) + SQLAlchemy 2.0 (Async) + aiosqlite
- **Vector Database & Embeddings**: ChromaDB + FastEmbed (`all-MiniLM-L6-v2` / `bge-small-en-v1.5`)
- **Local LLM Runtime**: Ollama (`gemma4:e2b`, `qwen2.5:7b`) + Cloud Provider Fallback
- **Voice Subsystem**: Process-isolated worker with openWakeWord, Silero VAD, faster-whisper, Piper TTS
- **Desktop Automation**: PyWin32 (`SendInput` DPI-aware Virtual Mouse + Remote Trackpad), optional Python OpenCV/MediaPipe camera tracker, psutil
- **Security & Authorization**: Path Jail Sandbox, Command Sanitizer, 4-Tier Risk Classification, GUI/Voice dual-channel confirmation, Security Audit Logging

---

## 🚀 Launch

Start the Python backend, Voice Worker, and Metro Bundler:
```powershell
.\run_edith.ps1
```
Launch specific native targets (requires Visual Studio 2022 C++/WinUI for Windows, Android Studio SDK for Android):
```powershell
.\run_edith.ps1 -Windows
.\run_edith.ps1 -Android
```

---

## 🧪 Testing & Verification

Run the Python backend test suite (32 tests):
```powershell
.\.venv\Scripts\pytest.exe -v
```
Run frontend TypeScript check and Jest tests:
```powershell
cd frontend
npm run typecheck
npm test
```

---

## 📂 Project Architecture

```
EDITH/
├── config/                 # Application settings, MCP servers, and security policies
├── backend/                # FastAPI backend, SQLite WAL models, dashboard & AI orchestration
│   ├── edith/
│   │   ├── api/v1/         # REST API routes (dashboard, chat, system, actions, memory, productivity, database, mcp, workspaces)
│   │   ├── core/           # Native AI Orchestrator, Boot Log, Live Reasoning Trace Hub
│   │   ├── memory/         # SQLite WAL engine, indexed ORM models, ChromaDB vector store
│   │   ├── productivity/   # APScheduler, Windows notifications
│   │   ├── providers/      # Hardware profiler, Ollama, and Cloud LLM managers
│   │   ├── security/       # Path Jail, Command Sanitizer, Permission Guard, Audit Logger
│   │   ├── tools/          # Desktop, Filesystem, Terminal, Developer, Antigravity tools
│   │   └── vision/         # Win32 mouse driver, remote trackpad & Python camera worker
│   └── tests/              # Automated pytest suite
├── frontend/               # React Native CLI (Windows + Android + iOS)
│   ├── src/
│   │   ├── api/            # Typed REST/XHR-SSE client, WebSocket client, TanStack Query setup
│   │   ├── components/     # Reanimated+SVG UI primitives, TopNavBar, RightInspectorPanel, Modals, VirtualMousePad
│   │   ├── screens/        # Dashboard, Chat & Agents, Builder, Consumption
│   │   ├── storage/        # Fast hydrated KV storage
│   │   ├── stores/         # Zustand stores (chat, system, voice, trace)
│   │   ├── theme/          # Obsidian & Electric Teal/Cyan design tokens & responsive layout hook
│   │   └── types/          # Shared TypeScript interfaces
│   ├── windows/            # react-native-windows UWP C++ project
│   ├── android/            # Android Gradle project
│   └── ios/                # iOS Xcode project
├── voice_worker/           # Decoupled voice worker
├── docs/changes/           # Project change log documentation
└── run_edith.ps1           # Full-stack PowerShell launcher
```
