"""chat_threads + chat_histories (migrations/20261211_001_ai_agent.sql)

ตารางนี้เป็นที่เก็บบทสนทนาที่เดียว ทั้งหน้าเว็บและ agent อ่านจากที่นี่:
  - หน้าเว็บ: get_chat_histories() / list_threads()
  - agent:    load_llm_history() โหลด "คำถาม + คำตอบสุดท้าย" ล่าสุดเป็นประวัติ
              (ไม่มีผลของ tool รอบเก่า → token ไม่บวมตามจำนวนรอบ)

ทุกฟังก์ชันที่รับ thread_id จาก client เช็ค user_id เสมอ thread ของคนอื่น
และ thread ที่ไม่มีอยู่ได้ NotFoundError ข้อความเดียวกัน
"""
from __future__ import annotations

import re
from uuid import UUID

from psycopg2.extras import Json, RealDictCursor

from core.db import nl_db
from core.exceptions import DatabaseError, NotFoundError
from schemas.base import ListResponse
from schemas.chat_history import ChatHistory, ChatThread, ChatThreadHistory
from schemas.enums import ChatStatus
from utils.mapping import columns_of, rows_to_models

THREAD_NOT_FOUND = "ไม่พบบทสนทนานี้"
HISTORY_LIMIT = 50          # ข้อความล่าสุดที่หน้าเว็บโหลดต่อ thread
LLM_HISTORY_TURNS = 10      # คำถาม-คำตอบล่าสุดที่ส่งให้ LLM

_THREAD_COLUMNS = """
    t.id, t.title, t.created_at, t.updated_at,
    (SELECT count(*) FROM chat_histories h WHERE h.thread_id = t.id) AS message_count,
    (SELECT coalesce(sum(h.total_tokens), 0) FROM chat_histories h WHERE h.thread_id = t.id) AS total_tokens
"""
_HISTORY_COLUMNS = columns_of(ChatHistory)


# ── thread ──────────────────────────────────────────────────────────────────

def create_thread(user_id: int, first_question: str) -> ChatThread:
    title = re.sub(r"\s+", " ", first_question or "").strip()[:80] or "บทสนทนาใหม่"
    with nl_db.get_connection() as conn:
        with conn.cursor() as cursor:
            cursor.execute(
                f"""WITH t AS (INSERT INTO chat_threads (user_id, title) VALUES (%s, %s) RETURNING *)
                    SELECT {_THREAD_COLUMNS} FROM t""",
                (user_id, title),
            )
            rows = rows_to_models(cursor, ChatThread)
        conn.commit()
    if not rows:
        raise DatabaseError(message="สร้างบทสนทนาไม่สำเร็จ")
    return rows[0]


def get_thread(user_id: int, thread_id: UUID | str) -> ChatThread:
    with nl_db.get_connection() as conn:
        with conn.cursor() as cursor:
            cursor.execute(
                f"SELECT {_THREAD_COLUMNS} FROM chat_threads t WHERE t.id = %s::uuid AND t.user_id = %s",
                (str(thread_id), user_id),
            )
            rows = rows_to_models(cursor, ChatThread)
    if not rows:
        raise NotFoundError(message=THREAD_NOT_FOUND)
    return rows[0]


def list_threads(user_id: int, limit: int = 30) -> ListResponse[ChatThread]:
    """บทสนทนาของ user เรียงล่าสุดก่อน (ไม่รวม thread ที่ยังไม่มีข้อความ เช่น กดหยุดก่อนตอบเสร็จ)"""
    with nl_db.get_connection() as conn:
        with conn.cursor() as cursor:
            cursor.execute(
                f"""SELECT {_THREAD_COLUMNS} FROM chat_threads t
                    WHERE t.user_id = %s AND EXISTS (SELECT 1 FROM chat_histories h WHERE h.thread_id = t.id)
                    ORDER BY t.updated_at DESC LIMIT %s""",
                (user_id, limit),
            )
            rows = rows_to_models(cursor, ChatThread)
    return ListResponse(items=rows, total=len(rows))


def latest_thread(user_id: int) -> ChatThread | None:
    items = list_threads(user_id, limit=1).items
    return items[0] if items else None


# ── ข้อความ ─────────────────────────────────────────────────────────────────

def get_chat_histories(user_id: int, thread_id: UUID | None = None,
                       limit: int = HISTORY_LIMIT) -> ChatThreadHistory:
    """ข้อความล่าสุดของ thread (ไม่ระบุ = thread ล่าสุด) เรียงเก่า → ใหม่"""
    thread = get_thread(user_id, thread_id) if thread_id else latest_thread(user_id)
    if thread is None:
        return ChatThreadHistory(thread=None, items=[], total=0)

    with nl_db.get_connection() as conn:
        with conn.cursor() as cursor:
            cursor.execute(
                f"""SELECT * FROM (
                        SELECT {_HISTORY_COLUMNS} FROM chat_histories
                        WHERE thread_id = %s::uuid ORDER BY id DESC LIMIT %s
                    ) recent ORDER BY id""",
                (str(thread.id), limit),
            )
            rows = rows_to_models(cursor, ChatHistory)
    return ChatThreadHistory(thread=thread, items=rows, total=len(rows))


def load_llm_history(thread_id: UUID | str, turns: int = LLM_HISTORY_TURNS) -> list[dict]:
    """คำถาม + คำตอบสุดท้าย ล่าสุด `turns` รอบ เริ่มด้วยคำถามเสมอ

    คืน dict {role, message, refs} ผู้เรียก (ai/services/ai.py) แปลงเป็น message ของ LLM
    ไม่เช็คเจ้าของ: เรียกหลัง get_thread() แล้วเท่านั้น
    """
    with nl_db.get_connection() as conn:
        with conn.cursor(cursor_factory=RealDictCursor) as cursor:
            cursor.execute(
                """SELECT role, message, refs FROM chat_histories
                   WHERE thread_id = %(t)s::uuid
                     AND id >= (SELECT coalesce(min(id), 0) FROM (
                                    SELECT id FROM chat_histories
                                    WHERE thread_id = %(t)s::uuid AND role = 'user'
                                    ORDER BY id DESC LIMIT %(n)s) last_questions)
                   ORDER BY id""",
                {"t": str(thread_id), "n": turns},
            )
            return [dict(r) for r in cursor.fetchall()]


def save_turn(
    user_id: int,
    thread_id: UUID | str,
    question: str,
    answer: str,
    *,
    status: ChatStatus = ChatStatus.OK,
    input_tokens: int | None = None,
    output_tokens: int | None = None,
    total_tokens: int | None = None,
    model: str | None = None,
    latency_ms: int | None = None,
    tool_calls: list[dict] | None = None,
    refs: list[dict] | None = None,
) -> ChatHistory:
    """บันทึกคำถาม + คำตอบใน transaction เดียว คืนแถวคำตอบ

    บันทึกพร้อมกันตอนจบ ไม่ใช่บันทึกคำถามก่อน: ประวัติจะไม่มีคำถามที่ไม่มีคำตอบ
    ซึ่งทำให้ลำดับ user/ai ที่ส่งให้ LLM เพี้ยน
    """
    with nl_db.get_connection() as conn:
        with conn.cursor() as cursor:
            cursor.execute(
                "INSERT INTO chat_histories (thread_id, user_id, role, message) VALUES (%s::uuid, %s, 'user', %s)",
                (str(thread_id), user_id, question),
            )
            cursor.execute(
                f"""INSERT INTO chat_histories
                        (thread_id, user_id, role, message, status, input_tokens, output_tokens,
                         total_tokens, model, latency_ms, tool_calls, refs)
                    VALUES (%s::uuid, %s, 'ai', %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    RETURNING {_HISTORY_COLUMNS}""",
                (str(thread_id), user_id, answer, str(status), input_tokens, output_tokens, total_tokens,
                 model, latency_ms, Json(tool_calls or []), Json(refs or [])),
            )
            rows = rows_to_models(cursor, ChatHistory)
            cursor.execute("UPDATE chat_threads SET updated_at = now() WHERE id = %s::uuid", (str(thread_id),))
        conn.commit()
    if not rows:
        raise DatabaseError(message="บันทึกข้อความไม่สำเร็จ")
    return rows[0]
