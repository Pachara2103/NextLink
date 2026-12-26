from typing import Literal
from uuid import UUID

from pydantic import Field

from schemas.api import ApiBaseModel


class ChatAsk(ApiBaseModel):
    question: str = Field(..., min_length=1, max_length=1000)
    #: ไม่ส่ง = เริ่มบทสนทนาใหม่ / ส่ง = คุยต่อใน thread เดิม (ต้องเป็นของ user คนนี้)
    thread_id: UUID | None = None


#   active — กำลังทำ
#   done   — เสร็จแล้ว
#   error  — tool ทำงานไม่สำเร็จ (agent อาจลองใหม่ในขั้นถัดไป)
AgentStepState = Literal["active", "done", "error"]


class AgentStep(ApiBaseModel):
    """1 บรรทัดของ checklist ระหว่าง agent ทำงาน

    ไม่มีรายการขั้นตอนล่วงหน้า: ขั้นตอนเกิดตาม tool ที่ LLM เลือกเรียกจริง
    key เดิม = อัปเดตบรรทัดเดิม / key ใหม่ = บรรทัดใหม่ต่อท้าย
      think-<n>         LLM กำลังคิด (รอบที่ n)
      tool-<call id>    tool 1 ครั้ง เช่น "กำลังค้นหาบุคคล: บาส"
    """
    key: str
    label: str
    state: AgentStepState = "active"


class AgentThreadInfo(ApiBaseModel):
    """event: thread - ส่งเป็น event แรกเสมอ หน้าเว็บเก็บ thread_id ไว้ถามต่อ"""
    thread_id: UUID
    title: str


class AgentError(ApiBaseModel):
    message: str
