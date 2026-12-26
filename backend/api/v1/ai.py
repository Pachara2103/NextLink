import asyncio

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from ai.services.ai import sse_agent
from api.deps import current_user
from schemas.ai import ChatAsk
from schemas.user import AuthUser
from services.chat_history import get_thread

router = APIRouter(prefix="/agent", tags=["agent"])

SSE_HEADERS = {
    "Cache-Control": "no-cache, no-transform",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",
}

@router.post("/call/stream")
async def stream_agent_api(payload: ChatAsk, user: AuthUser = Depends(current_user)):
    """ถามคุณขวัญใจ ตอบเป็น Server-Sent Events: thread → step … → answer (หรือ error)

    ไม่ส่ง threadId = เริ่มบทสนทนาใหม่ (thread id อยู่ใน event แรก)
    """
    if payload.thread_id:
        # เช็คก่อนเปิด stream: thread ของคนอื่น/ไม่มีอยู่ = 404 ธรรมดา ไม่ใช่ stream ที่จบด้วย error
        await asyncio.to_thread(get_thread, user.id, payload.thread_id)
    return StreamingResponse(
        sse_agent(user.id, payload.question, payload.thread_id),
        media_type="text/event-stream",
        headers=SSE_HEADERS,
    )