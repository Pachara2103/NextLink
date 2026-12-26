"""LangGraph ของคุณขวัญใจ: agent เลือก tool เอง

    START → agent ──(มี tool call)──→ tools ─┐
              ↑                              │
              └──────────────────────────────┘
            agent ──(ไม่มี tool call)──→ END

- ไม่มี checkpointer: ประวัติแชทโหลดจาก chat_histories ทุกครั้ง
  (ai/services/ai.py + services/chat_history.py) graph จึงไม่มี state ค้าง
- จำกัดรอบ: เรียก tool ครบ MAX_TOOL_ROUNDS รอบนับจากคำถามล่าสุด → เรียก LLM
  แบบไม่มี tools บังคับให้ตอบ และตั้ง recursion_limit กันอีกชั้น (RUN_CONFIG)
- ToolNode(handle_tool_errors=True): error ของ tool กลายเป็นข้อความให้ LLM อ่าน

ต้นแบบ + การทดสอบ: ai/agent_sql.ipynb ส่วน 10-11
"""
from __future__ import annotations

import logging
import threading

from langchain_core.messages import AIMessage, HumanMessage, SystemMessage
from langgraph.graph import START, MessagesState, StateGraph
from langgraph.prebuilt import ToolNode, tools_condition

from ai.services.prompt import FORCE_ANSWER_NOTE, SYSTEM_PROMPT
from ai.services.tools import TOOLS
from core.ai import get_llm

logger = logging.getLogger(__name__)

MAX_TOOL_ROUNDS = 6
LLM_RETRY = {"stop_after_attempt": 3, "wait_exponential_jitter": True}
RUN_CONFIG = {"recursion_limit": 2 * MAX_TOOL_ROUNDS + 4}


def tool_rounds_since_question(messages) -> int:
    rounds = 0
    for m in reversed(messages):
        if isinstance(m, HumanMessage):
            break
        if isinstance(m, AIMessage) and m.tool_calls:
            rounds += 1
    return rounds


def _build_graph():
    llm = get_llm()
    llm_with_tools = llm.bind_tools(TOOLS).with_retry(**LLM_RETRY)
    llm_answer_only = llm.with_retry(**LLM_RETRY)

    def agent_node(state: MessagesState):
        if tool_rounds_since_question(state["messages"]) >= MAX_TOOL_ROUNDS:
            response = llm_answer_only.invoke([SystemMessage(SYSTEM_PROMPT + FORCE_ANSWER_NOTE)] + state["messages"])
        else:
            response = llm_with_tools.invoke([SystemMessage(SYSTEM_PROMPT)] + state["messages"])
        return {"messages": [response]}

    builder = StateGraph(MessagesState)
    builder.add_node("agent", agent_node)
    builder.add_node("tools", ToolNode(TOOLS, handle_tool_errors=True))
    builder.add_edge(START, "agent")
    builder.add_conditional_edges("agent", tools_condition)   # มี tool call → tools / ไม่มี → END
    builder.add_edge("tools", "agent")
    return builder.compile()


_graph = None
_graph_lock = threading.Lock()


def get_graph():
    global _graph
    if _graph is None:
        with _graph_lock:
            if _graph is None:
                logger.info("compiling agent graph...")
                _graph = _build_graph()
                logger.info("agent graph ready")
    return _graph
