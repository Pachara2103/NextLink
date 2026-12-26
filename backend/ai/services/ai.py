"""รันคุณขวัญใจ 1 คำถาม แล้วรายงานความคืบหน้าเป็น Server-Sent Events

ลำดับ event ของ run ที่สำเร็จ:
    thread   {threadId, title}                ส่งก่อนเสมอ (thread ใหม่หรือเดิม)
    step     {key, label, state}  × n         ตามที่ graph ทำจริง ไม่มีแผนล่วงหน้า
    answer   ChatHistory                      แถวคำตอบที่บันทึกแล้ว (มี token)
พังจนไปต่อไม่ได้ → error {message} แล้วจบ

step เกิดจาก stream_mode="updates" ของ LangGraph: ได้ผลของ node ทันทีที่ node จบ
  - agent จบพร้อม tool call  → "คิด" เสร็จ + บรรทัดใหม่ต่อ tool call ("กำลังค้นหาบุคคล: บาส")
  - tools จบ                 → บรรทัดของ tool เป็น done/error พร้อมผล + "กำลังวิเคราะห์ผลลัพธ์"
  - agent จบโดยไม่มี tool call → คำตอบสุดท้าย

ประวัติ: โหลด "คำถาม + คำตอบสุดท้าย" ล่าสุดจาก chat_histories (ไม่มีผลของ tool
รอบเก่า) ต่อด้วยคำถามใหม่ ToolMessage ของรอบนี้อยู่ในหน่วยความจำระหว่างรันเท่านั้น
คำตอบเก่ามีบรรทัด [อ้างอิงภายใน: employee_id=… @company_id=…] ต่อท้าย (จาก refs)
ให้ LLM ถามต่อด้วย id ได้โดยไม่ต้องค้นชื่อใหม่
"""
from __future__ import annotations

import asyncio
import json
import logging
import time
from dataclasses import dataclass
from typing import Any, AsyncIterator
from uuid import UUID

from langchain_core.messages import AIMessage, HumanMessage, ToolMessage
from pydantic import BaseModel

from ai.graph import RUN_CONFIG, get_graph
from ai.services.sql_guard import views_used
from core.exceptions import AppException
from schemas.ai import AgentError, AgentStep, AgentThreadInfo
from schemas.enums import ChatStatus
from services.chat_history import create_thread, get_thread, load_llm_history, save_turn

logger = logging.getLogger(__name__)

FAILED_ANSWER = "เกิดข้อผิดพลาดในการประมวลผล กรุณาลองใหม่อีกครั้งค่ะ"
EMPTY_QUESTION = "กรุณาพิมพ์คำถามก่อนส่งนะคะ"
MAX_REFS = 12

VIEW_LABELS = {"mous": "MOU", "notes": "บันทึก", "people": "บุคคล", "companies": "บริษัท"}


@dataclass
class AgentEvent:
    type: str   # thread | step | answer | error
    data: Any


# ── ข้อความของแต่ละขั้น ──────────────────────────────────────────────────────

def _tool_label(name: str, args: dict) -> str:
    if name == "search_person":
        return f"ค้นหาบุคคล: {str(args.get('name', '')).strip()}"
    if name == "search_company":
        return f"ค้นหาบริษัท: {str(args.get('name', '')).strip()}"
    if name == "query_database":
        topics = [VIEW_LABELS[v] for v in views_used(str(args.get("sql", ""))) if v in VIEW_LABELS]
        return f"ค้นข้อมูล{' ' + ', '.join(topics) if topics else 'ในระบบ'}"
    return f"ใช้เครื่องมือ {name}"


def _tool_outcome(name: str, result: dict) -> tuple[str, str]:
    """(state, ข้อความต่อท้าย) จากผลของ tool"""
    if result.get("error"):
        return "error", "ไม่สำเร็จ"
    if name == "search_person":
        n = result.get("found", 0)
        return "done", f"พบ {n} คน" if n else "ไม่พบ"
    if name == "search_company":
        n = result.get("found", 0)
        return "done", f"พบ {n} บริษัท" if n else "ไม่พบ"
    if name == "query_database":
        n = result.get("row_count", 0)
        return "done", f"{n} รายการ" if n else "ไม่พบข้อมูล"
    return "done", ""


def _think_label(round_no: int, active: bool) -> str:
    if round_no == 1:
        return "กำลังทำความเข้าใจคำถาม" if active else "ทำความเข้าใจคำถาม"
    return "กำลังวิเคราะห์ผลลัพธ์" if active else "วิเคราะห์ผลลัพธ์"


def _step(key: str, label: str, state: str) -> AgentEvent:
    return AgentEvent("step", AgentStep(key=key, label=label, state=state))


def _parse_tool_content(message: ToolMessage) -> dict:
    try:
        data = json.loads(message.content)
        return data if isinstance(data, dict) else {}
    except (TypeError, ValueError):
        # ToolNode(handle_tool_errors=True) ส่งข้อความ error เป็น string ธรรมดา
        return {"error": str(message.content)[:300]}


def _text(message) -> str:
    c = message.content
    if isinstance(c, list):
        return "".join(b.get("text", "") if isinstance(b, dict) else str(b) for b in c).strip()
    return str(c).strip()


# ── ประวัติ ─────────────────────────────────────────────────────────────────

def _refs_line(refs: list[dict] | None) -> str:
    parts = []
    for r in refs or []:
        person = ("employee_id", r["employee_id"]) if r.get("employee_id") else \
                 ("contact_id", r["contact_id"]) if r.get("contact_id") else None
        if person:
            s = f"{person[0]}={person[1]} {r.get('name') or ''}"
            if r.get("company_id"):
                s += f" @company_id={r['company_id']} {r.get('company') or ''}"
            parts.append(s.strip())
        elif r.get("company_id"):
            parts.append(f"company_id={r['company_id']} {r.get('company') or ''}".strip())
    return f"\n\n[อ้างอิงภายใน: {'; '.join(parts)}]" if parts else ""


def history_messages(rows: list[dict]) -> list:
    return [HumanMessage(r["message"]) if r["role"] == "user"
            else AIMessage(r["message"] + _refs_line(r.get("refs")))
            for r in rows]


# ── สรุปรอบ ─────────────────────────────────────────────────────────────────

def summarize_turn(new_messages: list) -> dict:
    """token รวม, tool ที่เรียก (ไม่เก็บผลลัพธ์), refs, คำตอบสุดท้าย"""
    usage = {"input_tokens": 0, "output_tokens": 0, "total_tokens": 0}
    calls, results, answer, model = [], {}, None, None
    for m in new_messages:
        if isinstance(m, AIMessage):
            for k in usage:
                usage[k] += int((m.usage_metadata or {}).get(k) or 0)
            model = (m.response_metadata or {}).get("model_name") or model
            calls += [{"id": tc["id"], "name": tc["name"], "args": tc["args"]} for tc in m.tool_calls]
            if not m.tool_calls:
                answer = _text(m)
        elif isinstance(m, ToolMessage):
            results[m.tool_call_id] = _parse_tool_content(m)

    refs, seen = [], set()

    def add_ref(row: dict):
        ref = {"employee_id": row.get("employee_id"), "contact_id": row.get("contact_id"),
               "company_id": row.get("company_id"),
               "name": row.get("name") or row.get("name_th") or row.get("name_en"),
               "company": row.get("company_th") or row.get("company_en")}
        if row.get("nickname") and ref["name"] and row["nickname"] != ref["name"]:
            ref["name"] += f" ({row['nickname']})"
        key = (ref["employee_id"], ref["contact_id"], ref["company_id"])
        if any(key) and key not in seen and len(refs) < MAX_REFS:
            seen.add(key)
            refs.append({k: v for k, v in ref.items() if v is not None})

    tool_log = []
    for c in calls:
        r = results.get(c["id"], {})
        for row in r.get("people") or r.get("companies") or r.get("rows") or []:
            if isinstance(row, dict):
                add_ref(row)
        tool_log.append({"name": c["name"], "args": c["args"],
                         "rows": r.get("found", r.get("row_count")), "error": r.get("error")})
    return {**usage, "tool_calls": tool_log, "refs": refs, "answer": answer, "model": model}


# ── run ─────────────────────────────────────────────────────────────────────

async def stream_agent(user_id: int, question: str, thread_id: UUID | None = None) -> AsyncIterator[AgentEvent]:
    question = (question or "").strip()
    if not question:
        yield AgentEvent("error", AgentError(message=EMPTY_QUESTION))
        return

    try:
        if thread_id:
            thread = await asyncio.to_thread(get_thread, user_id, thread_id)
            history = history_messages(await asyncio.to_thread(load_llm_history, thread.id))
        else:
            thread = await asyncio.to_thread(create_thread, user_id, question)
            history = []
    except AppException as e:
        yield AgentEvent("error", AgentError(message=e.message or FAILED_ANSWER))
        return
    except Exception:
        logger.exception("agent: cannot open thread (user_id=%s)", user_id)
        yield AgentEvent("error", AgentError(message=FAILED_ANSWER))
        return

    yield AgentEvent("thread", AgentThreadInfo(thread_id=thread.id, title=thread.title))

    round_no = 1
    yield _step(f"think-{round_no}", _think_label(round_no, True), "active")

    new_messages: list = []
    pending_tools: dict[str, tuple[str, str]] = {}   # tool call id → (name, label)
    status = ChatStatus.OK
    t0 = time.perf_counter()

    try:
        graph = get_graph()
        async for chunk in graph.astream({"messages": history + [HumanMessage(question)]},
                                         RUN_CONFIG, stream_mode="updates"):
            for node, update in (chunk or {}).items():
                messages = (update or {}).get("messages", []) if isinstance(update, dict) else []
                new_messages.extend(messages)

                if node == "agent":
                    ai = next((m for m in reversed(messages) if isinstance(m, AIMessage)), None)
                    calls = ai.tool_calls if ai else []
                    yield _step(f"think-{round_no}",
                                _think_label(round_no, False) if calls else "เรียบเรียงคำตอบ", "done")
                    for tc in calls:
                        label = _tool_label(tc["name"], tc.get("args") or {})
                        pending_tools[tc["id"]] = (tc["name"], label)
                        yield _step(f"tool-{tc['id']}", f"กำลัง{label}", "active")

                elif node == "tools":
                    for m in messages:
                        if not isinstance(m, ToolMessage) or m.tool_call_id not in pending_tools:
                            continue
                        name, label = pending_tools.pop(m.tool_call_id)
                        state, outcome = _tool_outcome(name, _parse_tool_content(m))
                        yield _step(f"tool-{m.tool_call_id}", f"{label} — {outcome}" if outcome else label, state)
                    round_no += 1
                    yield _step(f"think-{round_no}", _think_label(round_no, True), "active")
    except Exception:
        logger.exception("agent run failed (user_id=%s, thread=%s)", user_id, thread.id)
        status = ChatStatus.ERROR

    summary = summarize_turn(new_messages)
    answer = summary["answer"] if status == ChatStatus.OK else None
    if not answer:
        status, answer = ChatStatus.ERROR, FAILED_ANSWER

    try:
        saved = await asyncio.to_thread(
            save_turn, user_id, thread.id, question, answer,
            status=status,
            input_tokens=summary["input_tokens"],
            output_tokens=summary["output_tokens"],
            total_tokens=summary["total_tokens"],
            model=summary["model"],
            latency_ms=round((time.perf_counter() - t0) * 1000),
            tool_calls=summary["tool_calls"],
            refs=summary["refs"],
        )
    except Exception:
        logger.exception("chat_histories insert failed (user_id=%s, thread=%s)", user_id, thread.id)
        yield AgentEvent("error", AgentError(message="ตอบได้แต่บันทึกประวัติไม่สำเร็จ กรุณาลองใหม่อีกครั้งค่ะ"))
        return

    yield AgentEvent("answer", saved)


def _payload(data: Any) -> Any:
    if isinstance(data, BaseModel):
        return data.model_dump(by_alias=True, mode="json")
    return data


async def sse_agent(user_id: int, question: str, thread_id: UUID | None = None) -> AsyncIterator[str]:
    yield ": ok\n\n"

    try:
        async for event in stream_agent(user_id, question, thread_id):
            data = json.dumps(_payload(event.data), ensure_ascii=False, default=str)
            yield f"event: {event.type}\ndata: {data}\n\n"
    except asyncio.CancelledError:
        # ผู้ใช้กดหยุดหรือปิดแท็บ: ไม่บันทึกอะไร (thread ที่ยังไม่มีข้อความไม่โผล่ในรายการ)
        raise
    except Exception:
        logger.exception("agent stream failed (user_id=%s)", user_id)
        data = json.dumps({"message": FAILED_ANSWER}, ensure_ascii=False)
        yield f"event: error\ndata: {data}\n\n"
