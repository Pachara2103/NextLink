from datetime import datetime
from uuid import UUID

from schemas.api import ApiBaseModel
from schemas.enums import ChatRole, ChatStatus


class ChatThread(ApiBaseModel):
    """1 แถวของ chat_threads = 1 บทสนทนา"""
    id: UUID
    title: str
    created_at: datetime
    updated_at: datetime
    message_count: int = 0
    total_tokens: int = 0


class ChatHistory(ApiBaseModel):
    """1 ข้อความใน chat_histories ที่ส่งให้หน้าเว็บ

    tool_calls / refs ไม่ถูกส่งออก: เป็นข้อมูลภายใน (SQL, id) ไว้ตรวจย้อนหลัง
    และให้ agent ใช้ตอนโหลดประวัติเท่านั้น
    """
    id: int
    thread_id: UUID
    role: ChatRole
    message: str
    status: ChatStatus = ChatStatus.OK
    input_tokens: int | None = None
    output_tokens: int | None = None
    total_tokens: int | None = None
    created_at: datetime


class ChatThreadHistory(ApiBaseModel):
    """GET /chat_histories: บทสนทนา 1 thread (thread = None ถ้ายังไม่เคยคุย)"""
    thread: ChatThread | None
    items: list[ChatHistory]
    total: int
