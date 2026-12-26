"""tool ของ AI agent: search_person, search_company, query_database

ทุก tool คืน JSON string ให้ LLM อ่าน error ของ tool ไม่ถูกโยนออกไป แต่คืนเป็น
{"error": "..."} ให้ LLM อ่านแล้วแก้เอง

ค้นชื่อ (search_person / search_company):
  search_person ค้น ai.people ซึ่งรวมพนักงาน (employees) กับผู้ติดต่อ (contacts)
  (migration 20261211_001_ai_agent)
  1. ล้างคำนำหน้า (คุณ, พี่, ดร., บริษัท, บจก. ...) แต่ยังค้นด้วยคำเดิมด้วย
     (กันชื่อที่ขึ้นต้นด้วยคำนำหน้าจริง เช่น "คุณากร")
  2. หาแถวที่ search_text LIKE '%คำค้น%' หรือ word_similarity >= 0.5
     ทั้งคู่ใช้ index pg_trgm (migration 20261211_001)
  3. คะแนน: ตรงทั้งชื่อ = 1.0, มีคำค้นในชื่อ (หรือทุกคำอยู่ในชื่อ) = 0.8,
     ใกล้เคียง = word_similarity
  คำค้นส่งเป็น parameter เสมอ ไม่มี SQL injection

pg_trgm อยู่ใน schema public แต่ search_path ของ ai_reader คือ ai จึงต้องเขียน
public.word_similarity / OPERATOR(public.<%) ให้ชัด
"""
from __future__ import annotations

import json
import logging
import re
import time

import psycopg2
import psycopg2.errors
from langchain_core.tools import tool

from ai.services.readonly_db import STATEMENT_TIMEOUT, run_readonly
from ai.services.sql_guard import MAX_ROWS, SqlGuardError, check_sql, with_limit

logger = logging.getLogger(__name__)

SEARCH_LIMIT = 10
WORD_SIM_THRESHOLD = 0.5

PERSON_PREFIXES = ["นางสาว", "น.ส.", "นาง", "นาย", "คุณ", "ดร.", "ศ.", "รศ.", "ผศ.", "อาจารย์", "อ.",
                   "ท่าน", "พี่", "น้อง", "mr.", "mrs.", "ms.", "miss", "dr.", "khun"]
COMPANY_PREFIXES = ["บริษัท", "บจก.", "บมจ.", "หจก.", "ห้างหุ้นส่วนจำกัด"]
COMPANY_SUFFIXES = ["จำกัด (มหาชน)", "จำกัด(มหาชน)", "จำกัด", "(มหาชน)", "public company limited",
                    "co., ltd.", "co.,ltd.", "co. ltd.", "company limited", "ltd.", "limited", "inc."]

_SIM_SETUP = (f"SET LOCAL pg_trgm.word_similarity_threshold = {WORD_SIM_THRESHOLD}",)


def to_json(data) -> str:
    return json.dumps(data, ensure_ascii=False, default=str)


def _log(tool_name: str, args: dict, t0: float, **extra) -> None:
    logger.info("ai tool %s %s %dms %s", tool_name, to_json(args),
                round((time.perf_counter() - t0) * 1000), to_json(extra))


def _search_terms(text: str, prefixes: list[str], suffixes: list[str] = ()) -> list[str]:
    """คืน [คำที่ล้างคำนำหน้า/ต่อท้ายแล้ว, คำเดิม] ด้วยตัวพิมพ์เล็กทั้งหมด (ตัดตัวซ้ำ)"""
    original = re.sub(r"\s+", " ", (text or "")).strip().lower()[:100]
    cleaned, changed = original, True
    while changed:
        changed = False
        for p in sorted(prefixes, key=len, reverse=True):
            if cleaned.startswith(p) and len(cleaned) > len(p):
                cleaned, changed = cleaned[len(p):].strip(), True
        for s in sorted(suffixes, key=len, reverse=True):
            if cleaned.endswith(s) and len(cleaned) > len(s):
                cleaned, changed = cleaned[: -len(s)].strip(), True
    return list(dict.fromkeys(t for t in (cleaned, original) if t))


def _like(term: str) -> str:
    escaped = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def _match_sql(alias: str, terms: list[str]) -> tuple[str, str, dict]:
    """คืน (เงื่อนไข WHERE, เงื่อนไขที่ตรงบางส่วน สำหรับให้คะแนน, parameter)"""
    col = f"{alias}.search_text"
    params = {"q": terms[0], "terms": terms}
    contains = []
    for i, t in enumerate(terms):
        params[f"like{i}"] = _like(t)
        contains.append(f"{col} LIKE %(like{i})s")
    # หลายคำ เช่น "บาส ภาณุวัฒน์" → ทุกคำต้องอยู่ในชื่อ ไม่สนลำดับ
    words = terms[0].split()
    if len(words) > 1:
        for i, w in enumerate(words):
            params[f"word{i}"] = _like(w)
        contains.append("(" + " AND ".join(f"{col} LIKE %(word{i})s" for i in range(len(words))) + ")")
    contains_sql = " OR ".join(contains)
    where = f"{contains_sql} OR %(q)s OPERATOR(public.<%%) {col}"
    return where, contains_sql, params


def search_person_db(name: str) -> dict:
    t0 = time.perf_counter()
    terms = _search_terms(name, PERSON_PREFIXES)
    if not terms:
        return {"error": "ไม่ได้ระบุชื่อที่จะค้นหา"}
    where, like_any, params = _match_sql("p", terms)
    rows = run_readonly(f"""
        SELECT p.person_type, p.employee_id, p.contact_id,
               p.name, p.name_th, p.name_en, p.nickname, p.job_title, p.contact_role,
               p.phone, p.email, p.status,
               p.company_id, p.company_th, p.company_en,
               round(GREATEST(
                   CASE WHEN lower(coalesce(p.nickname, '')) = ANY(%(terms)s)
                          OR lower(coalesce(p.name, ''))     = ANY(%(terms)s)
                          OR lower(coalesce(p.name_th, ''))  = ANY(%(terms)s)
                          OR lower(coalesce(p.name_en, ''))  = ANY(%(terms)s) THEN 1.0 ELSE 0 END,
                   CASE WHEN {like_any} THEN 0.8 ELSE 0 END,
                   public.word_similarity(%(q)s, p.search_text)
               )::numeric, 2)::float AS score
        FROM ai.people p
        WHERE ({where}) AND p.status != 'pending'
        ORDER BY score DESC, (p.status = 'active') DESC, (p.person_type = 'employee') DESC,
                 p.employee_id, p.contact_id
        LIMIT {SEARCH_LIMIT}
    """, params, setup=_SIM_SETUP)
    # ตัด field ที่เป็น NULL ทิ้ง (เช่น name_th ของผู้ติดต่อ, contact_id ของพนักงาน) ประหยัด token
    rows = [{k: v for k, v in r.items() if v is not None} for r in rows]

    result = {"searched_for": terms[0], "found": len(rows), "people": rows}
    strong = [r for r in rows if r["score"] >= 0.8]
    if len(strong) > 1:
        result["hint"] = f"พบ {len(strong)} คนที่ตรงกับ '{terms[0]}' ถ้าคำถามไม่ได้ระบุพอจะแยกได้ ให้ถามผู้ใช้กลับ"
    if not rows:
        result["hint"] = "ไม่พบ ลองค้นด้วยชื่อจริง ชื่อเล่น หรือชื่อภาษาอังกฤษ"
    _log("search_person", {"name": name}, t0, rows=len(rows))
    return result


def search_company_db(name: str) -> dict:
    t0 = time.perf_counter()
    terms = _search_terms(name, COMPANY_PREFIXES, COMPANY_SUFFIXES)
    if not terms:
        return {"error": "ไม่ได้ระบุชื่อบริษัทที่จะค้นหา"}
    where, like_any, params = _match_sql("c", terms)
    rows = run_readonly(f"""
        SELECT c.company_id, c.company_th, c.company_en, c.aliases,
               m.document_status_th AS mou_status,
               (SELECT count(*) FROM ai.people p
                 WHERE p.company_id = c.company_id AND p.person_type = 'employee') AS employee_count,
               (SELECT count(*) FROM ai.people p
                 WHERE p.company_id = c.company_id AND p.person_type = 'contact') AS contact_count,
               round(GREATEST(
                   CASE WHEN lower(coalesce(c.company_th, '')) = ANY(%(terms)s)
                          OR lower(coalesce(c.company_en, '')) = ANY(%(terms)s)
                          OR EXISTS (SELECT 1 FROM unnest(c.aliases) a WHERE lower(a) = ANY(%(terms)s))
                        THEN 1.0 ELSE 0 END,
                   CASE WHEN {like_any} THEN 0.8 ELSE 0 END,
                   public.word_similarity(%(q)s, c.search_text)
               )::numeric, 2)::float AS score
        FROM ai.companies c
        LEFT JOIN ai.mous m ON m.company_id = c.company_id
        WHERE {where}
        ORDER BY score DESC, c.company_id
        LIMIT {SEARCH_LIMIT}
    """, params, setup=_SIM_SETUP)

    result = {"searched_for": terms[0], "found": len(rows), "companies": rows}
    if not rows:
        result["hint"] = "ไม่พบ ลองค้นด้วยชื่อภาษาอังกฤษ ชื่อย่อ หรือบางส่วนของชื่อ"
    _log("search_company", {"name": name}, t0, rows=len(rows))
    return result


def query_database_db(sql_text: str) -> dict:
    t0 = time.perf_counter()
    try:
        checked = check_sql(sql_text)
        rows = run_readonly(with_limit(checked))
        truncated = len(rows) > MAX_ROWS
        result = {"row_count": min(len(rows), MAX_ROWS), "truncated": truncated, "rows": rows[:MAX_ROWS]}
        if truncated:
            result["hint"] = f"ผลลัพธ์ถูกตัดที่ {MAX_ROWS} แถว ถ้าต้องการตัวเลขรวมให้ใช้ COUNT/GROUP BY"
    except SqlGuardError as e:
        result = {"error": f"SQL ถูกปฏิเสธ: {e}"}
    except psycopg2.errors.QueryCanceled:
        result = {"error": f"query ใช้เวลาเกิน {STATEMENT_TIMEOUT} ให้กรองด้วย company_id/employee_id หรือเขียนให้เรียบง่ายขึ้น"}
    except psycopg2.Error as e:
        result = {"error": "ฐานข้อมูลแจ้ง error: " + (e.pgerror or str(e)).strip().splitlines()[0][:300]}
    _log("query_database", {"sql": sql_text}, t0,
         rows=result.get("row_count"), error=result.get("error"))
    return result


# ── LangChain tools (docstring = คำอธิบายที่ LLM เห็น) ─────────────────────────

def _run_tool(tool_name: str, fn, arg: str) -> str:
    """error ที่ไม่ได้คาดไว้ (ต่อ DB ไม่ได้, รหัสผ่าน ai_reader ผิด, view ไม่มี ...)
    ต้องลง log เต็มที่ฝั่ง server เสมอ ถ้าปล่อยให้ ToolNode จับเอง LLM จะได้แค่
    ข้อความ error แล้วตอบผู้ใช้ว่า "ระบบขัดข้อง" โดยไม่มีร่องรอยใน log เลย"""
    try:
        return to_json(fn(arg))
    except Exception as e:
        logger.exception("ai tool %s failed (arg=%r)", tool_name, arg)
        return to_json({"error": f"ระบบค้นหาขัดข้อง ({type(e).__name__}) ไม่ต้องลองซ้ำ ให้แจ้งผู้ใช้ว่าค้นข้อมูลไม่ได้ชั่วคราว"})


@tool
def search_person(name: str) -> str:
    """ค้นหาบุคคลจากชื่อจริง นามสกุล ชื่อเล่น หรือชื่อภาษาอังกฤษ รองรับการพิมพ์ผิดเล็กน้อย
    ค้นทั้งพนักงานของบริษัท (person_type='employee') และผู้ติดต่อที่เชื่อมกับบริษัท
    เช่น อาจารย์ รุ่นพี่ ศิษย์เก่า (person_type='contact')
    คืน employee_id หรือ contact_id, ชื่อ, ตำแหน่ง/บทบาท, เบอร์โทร, อีเมล, สถานะ และ company_id/ชื่อบริษัท
    ใช้ทุกครั้งที่คำถามพูดถึงชื่อคน ส่งเฉพาะชื่อ ไม่ต้องมีคำนำหน้า (คุณ, พี่, ดร.)"""
    return _run_tool("search_person", search_person_db, name)


@tool
def search_company(name: str) -> str:
    """ค้นหาบริษัทจากชื่อไทย ชื่ออังกฤษ หรือชื่อย่อ รองรับการพิมพ์ผิดเล็กน้อย
    คืน company_id, ชื่อ, ชื่อย่อ, สถานะ MOU, จำนวนพนักงานและผู้ติดต่อ
    ใช้ทุกครั้งที่คำถามพูดถึงชื่อบริษัท เพื่อเอา company_id ไปใช้ต่อใน query_database"""
    return _run_tool("search_company", search_company_db, name)


@tool
def query_database(sql: str) -> str:
    """รัน PostgreSQL SELECT 1 คำสั่ง บน view ใน schema ai (ดูโครงสร้างใน system prompt)
    ใช้เมื่อต้องการข้อมูลที่ search tools ไม่มี เช่น MOU, บันทึก (notes), รายชื่อคนในบริษัท (people)
    หรือคำถามเชิงนับ/สรุป ให้กรองด้วย company_id / employee_id ที่ได้จาก search tools
    คืนผลไม่เกิน 50 แถว ถ้าได้ error ให้อ่านข้อความแล้วแก้ SQL"""
    return _run_tool("query_database", query_database_db, sql)


TOOLS = [search_person, search_company, query_database]
