from uuid import UUID

from fastapi import APIRouter, Depends, Query

from api.deps import current_user
from schemas.base import ListResponse
from schemas.chat_history import ChatThread, ChatThreadHistory
from schemas.user import AuthUser
from services.chat_history import get_chat_histories, list_threads

router = APIRouter(prefix="/chat_histories", tags=["agent"])


@router.get("", response_model=ChatThreadHistory)
def get_chat_histories_api(
    thread_id: UUID | None = Query(None, alias="threadId", description="ไม่ส่ง = บทสนทนาล่าสุด"),
    user: AuthUser = Depends(current_user),
):
    """ข้อความของบทสนทนา 1 thread พร้อม thread id สำหรับถามต่อ"""
    return get_chat_histories(user.id, thread_id)


@router.get("/threads", response_model=ListResponse[ChatThread])
def list_threads_api(user: AuthUser = Depends(current_user)):
    """รายการบทสนทนาของผู้ใช้ เรียงล่าสุดก่อน"""
    return list_threads(user.id)
