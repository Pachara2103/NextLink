"""ตรวจ SQL ที่ AI เขียนก่อนส่งเข้าฐานข้อมูล (ชั้นที่ 4-5)

แปลง SQL เป็น AST แล้วตรวจทีละจุด ไม่ใช้การค้นคำ (ค้นคำหลอกได้ด้วย comment
หรือตัวพิมพ์) SQL ที่ผ่านจะถูกสร้างใหม่จาก AST สิ่งที่รันจึงเป็นสิ่งที่ตรวจแล้วจริง

ทำไมต้องมีชั้นนี้ทั้งที่ role ai_reader กันได้เกือบหมด: ai_reader สั่ง
`SET statement_timeout = 0` ปิด timeout ตัวเองได้ PostgreSQL ไม่มีทางห้าม
(ดู ai/agent_sql.ipynb ส่วน 6)
"""
from __future__ import annotations

import logging

import sqlglot
from sqlglot import exp

logging.getLogger("sqlglot").setLevel(logging.ERROR)

AI_SCHEMA = "ai"
ALLOWED_VIEWS = frozenset({"companies", "people", "mous", "notes"})
MAX_SQL_CHARS = 4000
MAX_ROWS = 50

_FORBIDDEN_NODE_NAMES = ("Insert", "Update", "Delete", "Merge", "Create", "Drop", "Alter", "AlterTable",
                         "Command", "Copy", "Set", "Into", "Lock", "Transaction", "Commit", "Rollback",
                         "Grant", "Use", "Pragma", "TruncateTable", "LoadData")
FORBIDDEN_NODES = tuple(getattr(exp, n) for n in _FORBIDDEN_NODE_NAMES if hasattr(exp, n))

FORBIDDEN_FUNC_PREFIXES = ("pg_", "lo_", "dblink", "set_config", "current_setting", "txid_",
                           "query_to_xml", "table_to_xml", "cursor_to_xml", "schema_to_xml",
                           "database_to_xml", "inet_server", "inet_client", "version")


class SqlGuardError(ValueError):
    """ข้อความถูกส่งกลับให้ LLM อ่านแล้วแก้ SQL เอง"""


def _parse_one(sql_text: str) -> exp.Expression:
    if not sql_text or not sql_text.strip():
        raise SqlGuardError("SQL ว่าง")
    if len(sql_text) > MAX_SQL_CHARS:
        raise SqlGuardError(f"SQL ยาวเกิน {MAX_SQL_CHARS} ตัวอักษร")
    try:
        statements = [s for s in sqlglot.parse(sql_text, read="postgres") if s is not None]
    except sqlglot.errors.SqlglotError as e:
        raise SqlGuardError(f"อ่าน SQL ไม่ออก: {str(e).splitlines()[0]}") from None
    if len(statements) != 1:
        raise SqlGuardError(f"ส่งได้ครั้งละ 1 คำสั่งเท่านั้น (พบ {len(statements)} คำสั่ง)")
    return statements[0]


def check_sql(sql_text: str) -> str:
    """ผ่าน → คืน SQL ที่สร้างใหม่จาก AST / ไม่ผ่าน → SqlGuardError"""
    root = _parse_one(sql_text)

    if not isinstance(root, (exp.Select, exp.SetOperation)):
        raise SqlGuardError(f"อนุญาตเฉพาะ SELECT (พบ {root.key.upper()})")

    for node in root.walk():
        if isinstance(node, FORBIDDEN_NODES):
            raise SqlGuardError(f"ไม่อนุญาตคำสั่ง {node.key.upper()} ใช้ได้เฉพาะ SELECT อ่านข้อมูล")

    cte_names = {c.alias_or_name.lower() for c in root.find_all(exp.CTE)}
    allowed = ", ".join(sorted(f"{AI_SCHEMA}.{v}" for v in ALLOWED_VIEWS))
    for t in root.find_all(exp.Table):
        if not isinstance(t.this, exp.Identifier):
            raise SqlGuardError("ไม่อนุญาตให้ใช้ function ใน FROM")
        name, schema = t.name.lower(), (t.db or "").lower()
        if t.catalog:
            raise SqlGuardError(f"ไม่อนุญาตให้อ้างถึง database อื่น: {t.sql()}")
        if not schema and name in cte_names:
            continue
        if schema not in ("", AI_SCHEMA) or name not in ALLOWED_VIEWS:
            raise SqlGuardError(f"ไม่มีสิทธิ์ใช้ '{t.sql()}' ใช้ได้เฉพาะ: {allowed}")

    for f in root.find_all(exp.Func):
        fname = (f.name if isinstance(f, exp.Anonymous) else f.sql_name()).lower()
        if fname.startswith(FORBIDDEN_FUNC_PREFIXES):
            raise SqlGuardError(f"ไม่อนุญาตให้ใช้ function {fname}()")

    return root.sql(dialect="postgres")


def with_limit(checked_sql: str, max_rows: int = MAX_ROWS) -> str:
    """ครอบด้วย LIMIT เสมอ ขอเกิน 1 แถวเพื่อรู้ว่ามีข้อมูลถูกตัดหรือไม่"""
    return f"SELECT * FROM ({checked_sql}) AS ai_query LIMIT {max_rows + 1}"


def views_used(sql_text: str) -> list[str]:
    """view ที่ SQL อ้างถึง ใช้ทำสถานะข้อความ ("กำลังค้นข้อมูล MOU") ไม่ใช่การตรวจสิทธิ์"""
    try:
        root = _parse_one(sql_text)
    except SqlGuardError:
        return []
    names = []
    for t in root.find_all(exp.Table):
        name = t.name.lower()
        if name in ALLOWED_VIEWS and name not in names:
            names.append(name)
    return names
