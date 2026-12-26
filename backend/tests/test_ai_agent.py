"""คุณขวัญใจ: ชั้นความปลอดภัย, tools, ประวัติแชท และ SSE

ใช้ PostgreSQL จริง (TEST_DATABASE_URL เดียวกับ test อื่น) ไม่เรียก LLM จริง:
agent ใช้ LLM จำลองที่เรียก tool ตามสคริปต์ เพื่อทดสอบ graph, SSE และการบันทึก
"""
import asyncio
import json
import os
import re

import psycopg2
import pytest
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage
from langchain_core.outputs import ChatGeneration, ChatResult

from core import config
from core.db import ai_db

TEST_URL = os.environ["TEST_DATABASE_URL"]


def sql(statement, params=None, fetch=False):
    with psycopg2.connect(TEST_URL) as conn, conn.cursor() as cur:
        cur.execute(statement, params)
        return cur.fetchall() if fetch else None


@pytest.fixture(autouse=True)
def ai_reader(monkeypatch):
    """ตั้งรหัสผ่าน ai_reader แบบที่ scripts/setup_ai_reader.py ทำ แล้วให้ pool ต่อใหม่"""
    from scripts.setup_ai_reader import set_password
    conn = psycopg2.connect(TEST_URL)
    try:
        set_password(conn, "ai-reader-test-password")
    finally:
        conn.close()
    monkeypatch.setattr(config, "AI_READER_PASSWORD", "ai-reader-test-password")
    monkeypatch.setattr(config, "AI_READER_DATABASE_URL", None)
    ai_db.close()
    yield
    ai_db.close()


@pytest.fixture
def seeded():
    rows = sql("""
        INSERT INTO companies (company_th, company_en, aliases) VALUES
            ('บริษัท ขวัญใจ เทคโนโลยี จำกัด', 'Kwanjai Technology Co., Ltd.', '{KJT,ขวัญใจเทค}'),
            ('บริษัท ทดลองข้อมูล จำกัด', 'Sample Data Co., Ltd.', '{SDC}')
        RETURNING id""", fetch=True)
    kjt, sdc = rows[0][0], rows[1][0]
    sql("""
        INSERT INTO employees (company_id, status, name_th, name_en, nickname, phone, email) VALUES
            (%(kjt)s, 'active',  'ภาณุวัฒน์ ศรีสุข', 'Panuwat Srisuk', 'บาส', '089-000-0001', 'panuwat@kjt.example'),
            (%(sdc)s, 'active',  'ธนบดี แก้วใส', 'Thanabodee Kaewsai', 'บาส', '089-000-0002', 'thanabodee@sdc.example'),
            (%(sdc)s, 'pending', 'บาสรอ อนุมัติ', NULL, 'บาส', '089-000-0009', NULL)""",
        {"kjt": kjt, "sdc": sdc})
    sql("""INSERT INTO contacts (company_id, name, nickname, role, phone, email)
           VALUES (%s, 'ผศ.ดร. วิชัย ใจกว้าง', 'อ.วิชัย', 'instructor', '02-000-0000', 'wichai@uni.example')""", (kjt,))
    sql("INSERT INTO mous (company_id, document_status, is_authorized) VALUES (%s, 'signed', true)", (kjt,))
    sql("INSERT INTO notes (company_id, content, type, academic_year, semester) VALUES (%s, 'คุย MOU รอบใหม่', 'mou', 2026, 1)", (kjt,))
    return {"kjt": kjt, "sdc": sdc}


# ── ชั้นที่ 4: SQL guard ─────────────────────────────────────────────────────

GUARD_CASES = [
    (True, "SELECT company_th, phone FROM people WHERE employee_id = 1"),
    (True, "SELECT p.name_th, m.document_status_th FROM ai.people p JOIN ai.mous m USING (company_id)"),
    (True, "WITH s AS (SELECT company_id FROM mous WHERE document_status = 'signed') SELECT count(*) FROM s"),
    (True, "SELECT company_th FROM companies UNION SELECT company_th FROM mous"),
    (False, "SELECT 1; DELETE FROM people"),
    (False, "DELETE FROM people"),
    (False, "SELECT * FROM public.users"),
    (False, "SELECT * FROM users"),
    (False, "SELECT * FROM pg_catalog.pg_authid"),
    (False, "SELECT * FROM people WHERE company_id IN (SELECT id FROM public.companies)"),
    (False, "SELECT * INTO ai.stolen FROM people"),
    (False, "SELECT * FROM people FOR UPDATE"),
    (False, "WITH d AS (DELETE FROM ai.people RETURNING *) SELECT * FROM d"),
    (False, "SELECT pg_sleep(30)"),
    (False, "SELECT set_config('statement_timeout', '0', false)"),
    (False, "SELECT * FROM generate_series(1, 100000000)"),
    (False, "SET statement_timeout = 0"),
    (False, "COPY (SELECT * FROM people) TO '/tmp/x.csv'"),
    (False, "SELECT * FROM other_db.ai.people"),
    (False, "SELECT * FROM ai.contacts"),                  # รวมเข้า ai.people แล้ว
]


@pytest.mark.parametrize("should_pass,query", GUARD_CASES)
def test_sql_guard(should_pass, query):
    from ai.services.sql_guard import SqlGuardError, check_sql
    if should_pass:
        check_sql(query)
    else:
        with pytest.raises(SqlGuardError):
            check_sql(query)


# ── ชั้นที่ 1-3: view + role + read-only ──────────────────────────────────────

@pytest.mark.parametrize("query", [
    "SELECT username, password FROM public.users",
    "SELECT user_id FROM public.employees",
    "SELECT * FROM public.chat_histories",
    "SELECT * FROM public.contacts",
    "SELECT rolpassword FROM pg_authid",
    "INSERT INTO ai.companies (company_th) VALUES ('hack') RETURNING 1",
    "SET LOCAL transaction_read_only = off; INSERT INTO ai.companies (company_th) VALUES ('hack') RETURNING 1",
    "CREATE TABLE ai.hack (id int); SELECT 1",
    "SELECT pg_read_file('postgresql.conf')",
])
def test_ai_reader_is_blocked_by_database(query):
    from ai.services.readonly_db import run_readonly
    with pytest.raises(psycopg2.Error):
        run_readonly(query)


def test_ai_reader_session_settings_and_timeout(monkeypatch):
    from ai.services import readonly_db
    row = readonly_db.run_readonly("""SELECT current_user, current_setting('transaction_read_only') AS ro,
                                             current_setting('search_path') AS sp""")[0]
    assert row == {"current_user": "ai_reader", "ro": "on", "sp": "ai"}
    monkeypatch.setattr(readonly_db, "STATEMENT_TIMEOUT", "300ms")
    with pytest.raises(psycopg2.errors.QueryCanceled):
        readonly_db.run_readonly("SELECT pg_sleep(3)")


def test_schema_doc_matches_views():
    from ai.services.prompt import documented_columns
    from ai.services.readonly_db import run_readonly
    actual = {}
    for r in run_readonly("SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'ai'"):
        actual.setdefault(r["table_name"], set()).add(r["column_name"])
    for view, documented in documented_columns().items():
        assert actual[view] - {"search_text"} == documented, view


# ── tools ───────────────────────────────────────────────────────────────────

def test_search_person_fuzzy_skips_pending(seeded):
    from ai.services.tools import search_person_db
    result = search_person_db("คุณบาส")
    assert result["searched_for"] == "บาส"
    assert {p["name_th"] for p in result["people"]} == {"ภาณุวัฒน์ ศรีสุข", "ธนบดี แก้วใส"}
    assert "hint" in result                                    # ชื่อซ้ำ → ให้ถามกลับ
    assert search_person_db("panuwat")["people"][0]["company_id"] == seeded["kjt"]
    assert search_person_db("บาส ภาณุวัฒน์")["found"] == 1      # หลายคำ ไม่สนลำดับ
    assert search_person_db("ไม่มีคนนี้แน่นอน")["found"] == 0


def test_search_person_finds_contacts_too(seeded):
    from ai.services.tools import search_person_db
    for query in ("วิชัย", "อาจารย์วิชัย", "วิชย"):          # ชื่อบางส่วน / มีคำนำหน้า / พิมพ์ตกตัวอักษร
        people = search_person_db(query)["people"]
        assert people and people[0]["person_type"] == "contact", query
        assert people[0]["contact_id"] and people[0]["company_id"] == seeded["kjt"]
        assert "employee_id" not in people[0] and "name_th" not in people[0]   # NULL ถูกตัด
    employee = search_person_db("panuwat")["people"][0]
    assert employee["person_type"] == "employee" and "contact_id" not in employee


def test_unified_people_view_uses_both_name_indexes(seeded):
    with psycopg2.connect(TEST_URL) as conn, conn.cursor() as cur:
        cur.execute("SET LOCAL enable_seqscan = off")
        cur.execute("""EXPLAIN SELECT * FROM ai.people
                       WHERE search_text LIKE '%บาส%' OR 'บาส' OPERATOR(public.<%) search_text""")
        plan = "\n".join(r[0] for r in cur.fetchall())
    assert "idx_employees_search_trgm" in plan and "idx_contacts_search_trgm" in plan


def test_search_company_alias_and_mou(seeded):
    from ai.services.tools import search_company_db
    top = search_company_db("บริษัท ขวัญใจเทค")["companies"][0]
    assert (top["company_id"], top["mou_status"], top["employee_count"], top["contact_count"], top["score"]) == \
        (seeded["kjt"], "ลงนามแล้ว", 1, 1, 1.0)


def test_query_database_rejects_and_truncates(seeded):
    from ai.services.tools import query_database_db
    assert "SQL ถูกปฏิเสธ" in query_database_db("SELECT * FROM users")["error"]
    assert "ฐานข้อมูลแจ้ง error" in query_database_db("SELECT nope FROM companies")["error"]
    sql("""INSERT INTO employees (company_id, status, name_th)
           SELECT %s, 'active', 'คนที่ ' || g FROM generate_series(1, 60) g""", (seeded["kjt"],))
    result = query_database_db("SELECT name_th FROM people")
    assert (result["row_count"], result["truncated"]) == (50, True)


def test_tool_failure_is_logged_and_returned_as_error(monkeypatch, caplog):
    from ai.services import tools
    from core.exceptions import DatabaseError

    def broken(*args, **kwargs):
        raise DatabaseError(message="เชื่อมต่อฐานข้อมูล ai_reader ไม่ได้")
    monkeypatch.setattr(tools, "run_readonly", broken)
    with caplog.at_level("ERROR", logger="ai.services.tools"):
        result = json.loads(tools.search_person.invoke({"name": "บาส"}))
    assert "ระบบค้นหาขัดข้อง (DatabaseError)" in result["error"]
    assert "ai tool search_person failed" in caplog.text and "ai_reader" in caplog.text


def test_prompt_example_sql_runs(seeded):
    """SQL ตัวอย่างใน SYSTEM_PROMPT ต้องผ่าน guard และรันได้จริง (ไม่งั้น AI จะลอกตัวอย่างที่พัง)"""
    import re as _re
    from ai.services.prompt import SYSTEM_PROMPT
    from ai.services.tools import query_database_db
    example = _re.search(r"(SELECT company_id, company_th,.*?LIMIT 3)", SYSTEM_PROMPT, _re.S).group(1)
    sql("""INSERT INTO notes (company_id, content, type, sentiment, academic_year, semester)
           VALUES (%s, 'ดูแลนิสิตดีมาก', 'coop', 'positive', 2026, 1),
                  (%s, 'ส่งเอกสารช้า', 'mou', 'warning', 2026, 1)""", (seeded["kjt"], seeded["sdc"]))
    result = query_database_db(example)
    assert "error" not in result, result
    assert [r["company_th"] for r in result["rows"]] == ["บริษัท ขวัญใจ เทคโนโลยี จำกัด"]
    assert result["rows"][0]["latest_positive"] == "ดูแลนิสิตดีมาก"


# ── agent + SSE + ประวัติแชท (LLM จำลอง) ───────────────────────────────────────

class ScriptedLLM(BaseChatModel):
    """เรียก tool ตามสคริปต์ จดทุก messages ที่ได้รับไว้ตรวจว่าประวัติถูกส่งแบบไหน"""
    tools_bound: bool = False
    seen: list = []

    @property
    def _llm_type(self) -> str:
        return "scripted"

    def bind_tools(self, tools, **kwargs):
        return ScriptedLLM(tools_bound=True)

    def _generate(self, messages, stop=None, run_manager=None, **kwargs):
        ScriptedLLM.seen.append(list(messages))
        convo = [m for m in messages if not m.type == "system"]
        question = next(m.content for m in reversed(convo) if isinstance(m, HumanMessage))
        results = []
        for m in reversed(convo):
            if isinstance(m, HumanMessage):
                break
            if isinstance(m, ToolMessage):
                results.insert(0, json.loads(m.content))
        usage = {"input_tokens": 100, "output_tokens": 10, "total_tokens": 110}

        def call(tool_name, **args):
            return AIMessage(content="", usage_metadata=usage,
                             tool_calls=[{"name": tool_name, "args": args, "id": f"call-{len(ScriptedLLM.seen)}"}])

        def say(text):
            return AIMessage(content=text, usage_metadata=usage)

        if "อีเมล" in question:
            ids = re.findall(r"employee_id=(\d+)", " ".join(str(m.content) for m in convo if isinstance(m, AIMessage)))
            if not results:
                return self._wrap(call("query_database", sql=f"SELECT email FROM people WHERE employee_id = {ids[0]}"))
            return self._wrap(say(f"อีเมล {results[0]['rows'][0]['email']} ค่ะ"))
        if "ภาณุวัฒน์" in question:
            if not results:
                return self._wrap(call("search_person", name="ภาณุวัฒน์"))
            p = results[0]["people"][0]
            return self._wrap(say(f"คุณ{p['name_th']} อยู่ {p['company_th']} ค่ะ"))
        if "วน" in question:                       # ไม่ยอมตอบ → ต้องถูกตัดที่ MAX_TOOL_ROUNDS
            if self.tools_bound:
                return self._wrap(call("search_company", name="xyz"))
            return self._wrap(say("ตอบจากข้อมูลที่มีค่ะ"))
        return self._wrap(say("สวัสดีค่ะ"))

    @staticmethod
    def _wrap(message):
        return ChatResult(generations=[ChatGeneration(message=message)])


@pytest.fixture
def scripted_graph(monkeypatch):
    import ai.graph
    ScriptedLLM.seen = []
    monkeypatch.setattr(ai.graph, "get_llm", lambda: ScriptedLLM())
    monkeypatch.setattr(ai.graph, "_graph", None)
    yield
    ai.graph._graph = None


def collect(user_id, question, thread_id=None):
    from ai.services.ai import stream_agent

    async def run():
        return [e async for e in stream_agent(user_id, question, thread_id)]
    return asyncio.run(run())


def user_id(name):
    return sql("SELECT id FROM users WHERE username = %s", (name,), fetch=True)[0][0]


def test_agent_steps_follow_real_tool_calls_and_save_tokens(seeded, scripted_graph):
    alice = user_id("alice")
    events = collect(alice, "คุณภาณุวัฒน์อยู่บริษัทไหน")

    assert [e.type for e in events][0] == "thread" and events[-1].type == "answer"
    steps = [(e.data.key, e.data.label, e.data.state) for e in events if e.type == "step"]
    tool_key = next(k for k, _, _ in steps if k.startswith("tool-"))
    assert steps == [
        ("think-1", "กำลังทำความเข้าใจคำถาม", "active"),
        ("think-1", "ทำความเข้าใจคำถาม", "done"),
        (tool_key, "กำลังค้นหาบุคคล: ภาณุวัฒน์", "active"),
        (tool_key, "ค้นหาบุคคล: ภาณุวัฒน์ — พบ 1 คน", "done"),
        ("think-2", "กำลังวิเคราะห์ผลลัพธ์", "active"),
        ("think-2", "เรียบเรียงคำตอบ", "done"),
    ]

    answer = events[-1].data
    assert answer.message.startswith("คุณภาณุวัฒน์ ศรีสุข") and answer.total_tokens == 220
    saved = sql("""SELECT role, status, total_tokens, tool_calls, refs FROM chat_histories
                   WHERE thread_id = %s ORDER BY id""", (str(answer.thread_id),), fetch=True)
    assert [r[0] for r in saved] == ["user", "ai"]
    assert saved[1][3][0]["name"] == "search_person" and saved[1][3][0]["rows"] == 1
    assert saved[1][4][0]["employee_id"] and saved[1][4][0]["company_id"] == seeded["kjt"]


def test_follow_up_uses_db_history_without_tool_results(seeded, scripted_graph):
    alice = user_id("alice")
    first = collect(alice, "คุณภาณุวัฒน์อยู่บริษัทไหน")[-1].data

    # "restart": graph ใหม่ทั้งหมด ไม่มีอะไรค้างในหน่วยความจำ ประวัติมาจาก DB อย่างเดียว
    import ai.graph
    ai.graph._graph = None
    ScriptedLLM.seen = []
    events = collect(alice, "แล้วอีเมลของเขาล่ะ", first.thread_id)

    assert events[-1].data.message == "อีเมล panuwat@kjt.example ค่ะ"
    sent = ScriptedLLM.seen[0]
    assert not any(isinstance(m, ToolMessage) for m in sent)                 # รอบเก่าไม่มีผล tool
    assert [type(m).__name__ for m in sent[1:]] == ["HumanMessage", "AIMessage", "HumanMessage"]
    assert "[อ้างอิงภายใน: employee_id=" in sent[2].content
    query_step = next(e.data for e in events if e.type == "step" and e.data.key.startswith("tool-"))
    assert query_step.label == "กำลังค้นข้อมูล บุคคล"


def test_tool_rounds_are_capped(scripted_graph):
    from ai.graph import MAX_TOOL_ROUNDS
    events = collect(user_id("alice"), "วนไปเรื่อยๆ")
    assert events[-1].data.message == "ตอบจากข้อมูลที่มีค่ะ"
    assert sum(1 for e in events if e.type == "step" and e.data.key.startswith("tool-") and e.data.state == "active") == MAX_TOOL_ROUNDS


def test_chat_api_threads_and_ownership(seeded, scripted_graph):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from api.v1 import ai as ai_api, auth, chat_history
    from core.exception_handlers import app_exception_handler
    from core.exceptions import AppException

    app = FastAPI()
    app.add_exception_handler(AppException, app_exception_handler)
    for module in (auth, ai_api, chat_history):
        app.include_router(module.router, prefix="/api/v1")

    with TestClient(app) as client:
        def login(name):
            token = client.post("/api/v1/auth/login", json={"username": name, "password": "correct-password"}).json()
            return {"Authorization": f"Bearer {token['accessToken']}"}

        alice, bob = login("alice"), login("bob")
        assert client.get("/api/v1/chat_histories", headers=alice).json() == {"thread": None, "items": [], "total": 0}

        body = client.post("/api/v1/agent/call/stream", headers=alice, json={"question": "คุณภาณุวัฒน์อยู่บริษัทไหน"}).text
        frames = [f for f in body.split("\n\n") if f.startswith("event:")]
        assert frames[0].startswith("event: thread") and frames[-1].startswith("event: answer")
        thread_id = json.loads(frames[0].split("data: ", 1)[1])["threadId"]
        answer = json.loads(frames[-1].split("data: ", 1)[1])
        assert answer["threadId"] == thread_id and answer["totalTokens"] == 220 and "toolCalls" not in answer

        history = client.get("/api/v1/chat_histories", headers=alice).json()
        assert history["thread"]["id"] == thread_id and [i["role"] for i in history["items"]] == ["user", "ai"]
        assert client.get("/api/v1/chat_histories/threads", headers=alice).json()["total"] == 1

        # thread ของคนอื่น / ไม่มีอยู่: 404 เหมือนกัน
        for headers, tid in ((bob, thread_id), (alice, "00000000-0000-0000-0000-000000000000")):
            assert client.get("/api/v1/chat_histories", headers=headers, params={"threadId": tid}).status_code == 404
            assert client.post("/api/v1/agent/call/stream", headers=headers,
                               json={"question": "แล้วอีเมลของเขาล่ะ", "threadId": tid}).status_code == 404
        assert client.get("/api/v1/chat_histories", headers=bob).json()["thread"] is None
        assert client.get("/api/v1/chat_histories", params={"threadId": "1 OR 1=1"}, headers=alice).status_code == 422
