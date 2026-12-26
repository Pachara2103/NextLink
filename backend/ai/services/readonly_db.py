"""ทุกการอ่านฐานข้อมูลของ AI agent ผ่านไฟล์นี้เท่านั้น

ชั้นความปลอดภัย (ต้นแบบ + การทดสอบอยู่ใน ai/agent_sql.ipynb ส่วน 3-6):
  1. view ใน schema ai   - เห็นเฉพาะ column ที่เลือกไว้ (migration 20261211_001)
  2. role ai_reader      - อ่านได้แค่ view ใน ai, default read-only, statement_timeout
  3. ที่นี่               - transaction READ ONLY + SET LOCAL statement_timeout ซ้ำ
                           และ rollback ทุกครั้ง ไม่มีอะไรถูก commit
"""
from __future__ import annotations

import psycopg2
from psycopg2.extras import RealDictCursor

from core.db import ai_db

STATEMENT_TIMEOUT = "5s"


def run_readonly(query: str, params=None, setup: tuple[str, ...] = ()) -> list[dict]:
    """รัน query ด้วย ai_reader คืน list ของ dict

    error ของ PostgreSQL (permission denied, timeout, column ไม่มี ...) ถูกโยนออกไป
    เป็น psycopg2.Error ตัวจริง ให้ผู้เรียกแปลงเป็นข้อความให้ LLM อ่านเอง
    (ถ้าปล่อยให้หลุดจาก get_connection() มันจะถูกห่อเป็น DatabaseError ที่ไม่บอกอะไร)
    """
    error: psycopg2.Error | None = None
    rows: list[dict] = []
    with ai_db.get_connection() as conn:
        conn.readonly = True
        try:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("SET LOCAL statement_timeout = %s", (STATEMENT_TIMEOUT,))
                for statement in setup:
                    cur.execute(statement)
                cur.execute(query, params)
                rows = [dict(r) for r in cur.fetchall()]
        except psycopg2.Error as e:
            error = e
        finally:
            conn.rollback()
    if error is not None:
        raise error
    return rows
