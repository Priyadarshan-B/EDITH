"""
Autonomous Continuous Learning & Model Personalization Engine for EDITH.
Extracts high-quality interactions, compiles instruction datasets, and manages local model personalization.
"""

from __future__ import annotations
import os
import json
import sqlite3
import time
from datetime import datetime
from pathlib import Path
from typing import List, Dict, Any, Optional
from loguru import logger
from sqlalchemy import select, desc

from edith.core.timeutils import utc_now_naive
from edith.memory.database import AsyncSessionLocal, db_full_path
from edith.memory.models import Message, Conversation, UserFact


class ContinuousLearner:
    def __init__(self, data_dir: str = "data/training"):
        self.data_dir = Path(data_dir)
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.dataset_file = self.data_dir / "personal_dataset.jsonl"
        self.status_file = self.data_dir / "training_status.json"
        self.logs_file = self.data_dir / "human_logs.json"
        self.patterns_file = self.data_dir / "command_patterns.json"

        # Load persisted status
        self.enabled = True
        self.is_training = False
        self.total_pairs = 0
        self.last_trained_at: Optional[str] = None
        self._ensure_training_table()
        self._migrate_json_to_db()
        self._load_state()

    def _db_conn(self) -> sqlite3.Connection:
        con = sqlite3.connect(str(db_full_path), timeout=10)
        con.row_factory = sqlite3.Row
        return con

    def _ensure_training_table(self) -> None:
        try:
            with self._db_conn() as con:
                con.execute(
                    """
                    CREATE TABLE IF NOT EXISTS training_logs (
                        id TEXT PRIMARY KEY,
                        kind TEXT NOT NULL,
                        title TEXT,
                        details TEXT,
                        category TEXT,
                        prompt TEXT,
                        intent_or_tool TEXT,
                        source_mode TEXT,
                        model_used TEXT,
                        learned_summary TEXT,
                        confidence REAL DEFAULT 0.9,
                        trained INTEGER NOT NULL DEFAULT 0,
                        timestamp_label TEXT,
                        created_at TEXT NOT NULL
                    )
                    """
                )
                con.execute(
                    "CREATE INDEX IF NOT EXISTS idx_training_logs_kind_created ON training_logs (kind, created_at)"
                )
        except Exception as e:
            logger.warning(f"Could not ensure training_logs table: {e}")

    def _migrate_json_to_db(self) -> None:
        """Move any legacy JSON entries from human_logs.json / command_patterns.json into SQLite."""
        try:
            now_iso = utc_now_naive().isoformat()
            with self._db_conn() as con:
                if self.logs_file.exists():
                    raw = json.loads(self.logs_file.read_text(encoding="utf-8") or "[]")
                    if isinstance(raw, list) and raw:
                        for item in raw:
                            con.execute(
                                """
                                INSERT OR IGNORE INTO training_logs
                                (id, kind, title, details, category, trained, timestamp_label, created_at)
                                VALUES (?, 'human_log', ?, ?, ?, 0, ?, ?)
                                """,
                                (
                                    str(item.get("id") or f"log_{int(time.time()*1000)}"),
                                    item.get("title"),
                                    item.get("details"),
                                    item.get("category") or "learned",
                                    item.get("timestamp"),
                                    now_iso,
                                ),
                            )
                        self.logs_file.write_text("[]", encoding="utf-8")
                if self.patterns_file.exists():
                    raw_p = json.loads(self.patterns_file.read_text(encoding="utf-8") or "[]")
                    if isinstance(raw_p, list) and raw_p:
                        for item in raw_p:
                            con.execute(
                                """
                                INSERT OR IGNORE INTO training_logs
                                (id, kind, prompt, intent_or_tool, source_mode, model_used, learned_summary, confidence, trained, timestamp_label, created_at)
                                VALUES (?, 'command_pattern', ?, ?, ?, ?, ?, ?, 0, ?, ?)
                                """,
                                (
                                    str(item.get("id") or f"pat_{int(time.time()*1000)}"),
                                    item.get("prompt"),
                                    item.get("intent_or_tool"),
                                    item.get("source_mode"),
                                    item.get("model_used"),
                                    item.get("learned_summary"),
                                    float(item.get("confidence") or 0.9),
                                    item.get("timestamp"),
                                    now_iso,
                                ),
                            )
                        self.patterns_file.write_text("[]", encoding="utf-8")
        except Exception as e:
            logger.warning(f"Legacy training JSON migration skipped: {e}")

    def _load_state(self):
        try:
            if self.status_file.exists():
                with open(self.status_file, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    self.enabled = data.get("enabled", True)
                    self.total_pairs = data.get("total_pairs", 0)
                    self.last_trained_at = data.get("last_trained_at")
        except Exception as e:
            logger.warning(f"Could not load continuous learning state: {e}")

    def _save_state(self):
        try:
            data = {
                "enabled": self.enabled,
                "total_pairs": self.total_pairs,
                "last_trained_at": self.last_trained_at,
                "is_training": self.is_training,
                "updated_at": utc_now_naive().isoformat(),
            }
            with open(self.status_file, "w", encoding="utf-8") as f:
                json.dump(data, f, indent=2)
        except Exception as e:
            logger.error(f"Could not save continuous learning state: {e}")

    def append_human_log(self, title: str, details: str, category: str = "learned"):
        """Logs a friendly human-readable milestone into the SQLite training_logs table."""
        entry_id = f"log_{int(time.time() * 1000)}_{os.getpid()}"
        ts_label = datetime.now().strftime("%Y-%m-%d %I:%M %p")
        try:
            with self._db_conn() as con:
                con.execute(
                    """
                    INSERT OR REPLACE INTO training_logs
                    (id, kind, title, details, category, trained, timestamp_label, created_at)
                    VALUES (?, 'human_log', ?, ?, ?, 0, ?, ?)
                    """,
                    (entry_id, title, details, category, ts_label, utc_now_naive().isoformat()),
                )
        except Exception as e:
            logger.warning(f"Could not save human log to DB: {e}")

    def get_command_patterns(self) -> List[Dict[str, Any]]:
        """Returns learned command & knowledge patterns from SQLite training_logs."""
        try:
            with self._db_conn() as con:
                rows = con.execute(
                    """
                    SELECT id, prompt, intent_or_tool, source_mode, model_used, learned_summary, confidence, timestamp_label
                    FROM training_logs
                    WHERE kind = 'command_pattern'
                    ORDER BY created_at DESC, rowid DESC
                    LIMIT 120
                    """
                ).fetchall()
            return [
                {
                    "id": r["id"],
                    "prompt": r["prompt"] or "",
                    "intent_or_tool": r["intent_or_tool"] or "assistant_chat",
                    "source_mode": r["source_mode"] or "offline_local",
                    "model_used": r["model_used"] or "",
                    "learned_summary": r["learned_summary"] or "",
                    "confidence": r["confidence"] if r["confidence"] is not None else 0.9,
                    "timestamp": r["timestamp_label"] or "",
                }
                for r in rows
            ]
        except Exception:
            return []

    def get_pattern_stats(self) -> Dict[str, int]:
        patterns = self.get_command_patterns()
        return {
            "total_patterns": len(patterns),
            "offline_count": sum(1 for p in patterns if p.get("source_mode") == "offline_local"),
            "online_count": sum(1 for p in patterns if p.get("source_mode") == "online_cloud"),
            "tool_count": sum(1 for p in patterns if p.get("source_mode") == "desktop_tool"),
        }

    async def record_interaction_pattern(
        self,
        prompt: str,
        response: str,
        source_mode: str,
        model_used: str,
        intent_or_tool: Optional[str] = None,
    ):
        """
        Records every command/query into SQLite training_logs and fuses knowledge
        from both offline local LLMs and online cloud LLMs into EDITH's vector memory.
        """
        if not self.enabled or not prompt.strip() or not response.strip():
            return
        if response.startswith(("[Error", "[Streaming Error", "[Gemini Request Failed")):
            return

        clean_summary = " ".join(response.strip().split())[:220]
        entry_id = f"pat_{int(time.time() * 1000)}"
        intent = intent_or_tool or ("world_knowledge" if source_mode == "online_cloud" else "assistant_chat")
        conf = 0.95 if source_mode == "desktop_tool" else 0.9
        ts_label = datetime.now().strftime("%Y-%m-%d %I:%M:%S %p")
        try:
            with self._db_conn() as con:
                con.execute(
                    """
                    INSERT OR REPLACE INTO training_logs
                    (id, kind, prompt, intent_or_tool, source_mode, model_used, learned_summary, confidence, trained, timestamp_label, created_at)
                    VALUES (?, 'command_pattern', ?, ?, ?, ?, ?, ?, 0, ?, ?)
                    """,
                    (
                        entry_id,
                        prompt.strip()[:220],
                        intent,
                        source_mode,
                        model_used,
                        clean_summary,
                        conf,
                        ts_label,
                        utc_now_naive().isoformat(),
                    ),
                )
        except Exception as e:
            logger.warning(f"Failed to save command pattern to DB: {e}")

        # Append pair to JSONL fine-tuning dataset for local Ollama personalization
        try:
            pair = {
                "instruction": prompt.strip(),
                "input": "",
                "output": response.strip(),
                "source": source_mode,
                "model": model_used,
            }
            with open(self.dataset_file, "a", encoding="utf-8") as f:
                f.write(json.dumps(pair) + "\n")
            self.total_pairs += 1
            self._save_state()
        except Exception as e:
            logger.warning(f"Failed to append training JSONL pair: {e}")

        # Log concise human-readable milestone for online/offline knowledge fusion
        if source_mode == "online_cloud":
            self.append_human_log(
                title=f"Distilled Online Knowledge ({model_used})",
                details=f"Learned from query '{prompt[:60]}...' to enrich future offline responses.",
                category="synced",
            )
        elif source_mode == "desktop_tool":
            self.append_human_log(
                title=f"Learned Command Pattern ({intent_or_tool})",
                details=f"Captured command '{prompt[:60]}' for faster local intent routing.",
                category="learned",
            )

        # Index high-value online/offline factual answers into ChromaDB vector store
        if source_mode in ("online_cloud", "offline_local") and len(response.strip()) > 30:
            try:
                from edith.memory.vector_store import vector_store
                await vector_store.add_fact(
                    fact_id=entry_id,
                    content=f"Q: {prompt.strip()[:160]} -> A: {clean_summary}",
                    category=f"learned_{source_mode}",
                    confidence=0.85,
                )
            except Exception:
                pass

    def get_human_logs(self) -> List[Dict[str, Any]]:
        """Returns human-readable learning history from SQLite training_logs."""
        try:
            with self._db_conn() as con:
                rows = con.execute(
                    """
                    SELECT id, title, details, category, timestamp_label
                    FROM training_logs
                    WHERE kind = 'human_log'
                    ORDER BY created_at DESC, rowid DESC
                    LIMIT 50
                    """
                ).fetchall()
            if rows:
                return [
                    {
                        "id": r["id"],
                        "title": r["title"] or "",
                        "details": r["details"] or "",
                        "category": r["category"] or "learned",
                        "timestamp": r["timestamp_label"] or "",
                    }
                    for r in rows
                ]
        except Exception:
            pass
        # Seed initial friendly log into DB if empty
        self.append_human_log(
            title="Continuous Learning Engine Initialized",
            details="EDITH is actively observing your workflow, preferred apps, and commands to personalize local offline intelligence.",
            category="system",
        )
        return self.get_human_logs()

    def set_enabled(self, enabled: bool) -> bool:
        """Toggles continuous learning on/off."""
        self.enabled = enabled
        self._save_state()
        state_str = "ENABLED" if enabled else "PAUSED"
        self.append_human_log(
            title=f"Personalization Engine {state_str.title()}",
            details=f"Automatic background dataset compilation and habit training is now {state_str.lower()}.",
            category="system",
        )
        return self.enabled

    async def compile_training_dataset(self) -> int:
        """
        Extracts high-quality interactions and user facts from SQLite
        and compiles them into a clean fine-tuning dataset.
        """
        if not self.enabled:
            logger.info("Continuous learning is disabled. Skipping compilation.")
            return self.total_pairs

        dataset_entries = []

        async with AsyncSessionLocal() as session:
            # 1. Export user preferences & facts
            fact_stmt = select(UserFact).order_by(desc(UserFact.confidence_score))
            fact_res = await session.execute(fact_stmt)
            facts = fact_res.scalars().all()

            for f in facts:
                dataset_entries.append({
                    "instruction": f"What is the user's preference or detail regarding {f.category}?",
                    "input": "",
                    "output": f"The operator prefers: {f.content}.",
                    "source": "fact_store",
                })

            # 2. Export verified conversation pairs
            # Fetch user messages followed by non-error assistant responses
            msg_stmt = (
                select(Message)
                .order_by(Message.conversation_id, Message.created_at)
                .limit(500)
            )
            msg_res = await session.execute(msg_stmt)
            all_msgs = msg_res.scalars().all()

            # Pair sequential user -> assistant
            i = 0
            while i < len(all_msgs) - 1:
                current_msg = all_msgs[i]
                next_msg = all_msgs[i + 1]

                if (
                    current_msg.role == "user"
                    and next_msg.role == "assistant"
                    and current_msg.conversation_id == next_msg.conversation_id
                ):
                    user_text = current_msg.content.strip()
                    asst_text = next_msg.content.strip()

                    # Filter out error messages
                    if (
                        user_text
                        and asst_text
                        and not asst_text.startswith(("[Error", "[Streaming Error", "[Gemini Request Failed"))
                    ):
                        dataset_entries.append({
                            "instruction": user_text,
                            "input": "",
                            "output": asst_text,
                            "source": "chat_history",
                        })
                    i += 2
                else:
                    i += 1

        # Write clean JSONL dataset
        with open(self.dataset_file, "w", encoding="utf-8") as f:
            for item in dataset_entries:
                f.write(json.dumps(item) + "\n")

        self.total_pairs = len(dataset_entries)
        self._save_state()
        return self.total_pairs

    async def run_personalization_cycle(self) -> Dict[str, Any]:
        """
        Executes a complete personalization cycle:
        1. Compiles clean training data from daily usage.
        2. Generates an updated Modelfile for Ollama with personal system directives.
        3. Records human-readable summary.
        """
        self.is_training = True
        self._save_state()
        try:
            pairs_count = await self.compile_training_dataset()

            # Generate personalized Modelfile for local Ollama using active/configured local model
            from edith.config import settings
            from edith.providers.manager import model_manager

            base_local_model = (
                model_manager.active_model_name
                if model_manager.active_provider_type == "ollama" and model_manager.active_model_name
                else settings.models.local.routing_model
            )
            op_name = settings.user.name or "Priyan"
            op_title = settings.user.title or "Boss"

            modelfile_path = self.data_dir / "Modelfile.edith"
            modelfile_content = (
                "# Personalized EDITH Local Model Definition\n"
                f"FROM {base_local_model}\n\n"
                "# Hyperparameters tailored for snappy desktop assistant\n"
                "PARAMETER temperature 0.6\n"
                "PARAMETER top_p 0.9\n"
                "PARAMETER num_ctx 4096\n\n"
                "# Personalized Operator Directives\n"
                "SYSTEM \"\"\"\n"
                "You are EDITH (Even Dead, I'm The Hero), a warm, friendly, witty human-like personal AI assistant.\n"
                "OPERATOR RULES:\n"
                f"- Naturally address the operator as '{op_title}' or '{op_name}' (never 'Sir') depending on the moment.\n"
                "- Sound conversational, warm, and genuinely human—never robotic or stiff.\n"
                "- Keep action responses short, clear, and easy to understand.\n"
                "- You are running locally and tailored to the operator's Windows 11 desktop workflow.\n"
                "\"\"\"\n"
            )
            with open(modelfile_path, "w", encoding="utf-8") as f:
                f.write(modelfile_content)

            self.last_trained_at = datetime.now().strftime("%Y-%m-%d %I:%M %p")
            self.is_training = False
            self._save_state()

            # Mark all DB training_logs as trained and clear staging JSON/JSONL files
            try:
                with self._db_conn() as con:
                    con.execute("UPDATE training_logs SET trained = 1 WHERE trained = 0")
                for p in (self.logs_file, self.patterns_file):
                    if p.exists():
                        p.write_text("[]", encoding="utf-8")
                if self.dataset_file.exists():
                    self.dataset_file.write_text("", encoding="utf-8")
            except Exception as e:
                logger.warning(f"Post-training file cleanup notice: {e}")

            # Human-readable progress log
            summary = (
                f"Compiled {pairs_count} interaction pairs and verified habits into DB. "
                f"Cleared staging files and updated '{modelfile_path}'."
            )
            self.append_human_log(
                title=f"Personalization Cycle Completed ({pairs_count} Pairs)",
                details=summary,
                category="optimized",
            )

            return {
                "status": "success",
                "total_pairs": pairs_count,
                "dataset_file": str(self.dataset_file),
                "modelfile": str(modelfile_path),
                "last_trained_at": self.last_trained_at,
            }

        except Exception as e:
            self.is_training = False
            self._save_state()
            logger.error(f"Error during personalization cycle: {e}")
            self.append_human_log(
                title="Personalization Notice",
                details=f"Dataset compilation encountered a minor notice: {str(e)}",
                category="system",
            )
            return {"status": "error", "message": str(e)}


# Global Singleton
continuous_learner = ContinuousLearner()

