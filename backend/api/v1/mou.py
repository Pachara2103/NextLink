from fastapi import APIRouter, Depends

from api.deps import current_user
from schemas.base import ListResponse
from schemas.mou import MouRecord, MouUpdate
from schemas.user import AuthUser
from services.mou import get_mou, get_mous, update_mou

router = APIRouter(prefix="/mous", tags=["mou"])


@router.get("", response_model=ListResponse[MouRecord])
def get_mous_api(user: AuthUser = Depends(current_user)):
    """ทะเบียน MoU ทั้งหมดพร้อมชื่อบริษัท - หน้า MOU (dashboard)"""
    return get_mous()


@router.get("/{id}", response_model=MouRecord)
def get_mou_api(id: int, user: AuthUser = Depends(current_user)):
    return get_mou(id)


@router.patch("/{id}", response_model=MouRecord)
def update_mou_api(payload: MouUpdate, id: int, user: AuthUser = Depends(current_user)):
    """แก้เฉพาะช่องที่ส่งมา แล้วคืนแถวที่แก้แล้ว"""
    return update_mou(id, payload)
