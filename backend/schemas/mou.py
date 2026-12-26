from datetime import date

from pydantic import Field

from schemas.api import ApiBaseModel
from schemas.base import BaseTimestamp
from schemas.enums import DocumentStatus


class MouBase(ApiBaseModel):
    """หนึ่งแถวของตาราง mous (หนึ่งบริษัทมีได้หนึ่งแถว - uq_mous_company_id)"""

    company_id: int
    document_status: DocumentStatus = Field(..., description="สถานะเอกสาร")
    is_authorized: bool | None = Field(None, description="สถานะมอบอำนาจ")

    is_edited: bool | None = Field(None, description="แก้ไข")
    mou_template: str | None = Field(None, description="อว. (Template MoU)")

    mou_revision_doc: str | None = Field(None, description="คพ.บันทึกขอตรวจแก้ MoU")
    mou_revision_date: date | None = Field(None, description="วันที่ บันทึกขอตรวจแก้ MoU")

    legal_review_result: str | None = Field(None, description="อว.ผลพิจารณาจากศูนย์กฎหมาย")
    legal_review_date: date | None = Field(None, description="วันที่ อว.ผลพิจารณาจากศูนย์กฎหมาย")

    pre_auth_request_doc: str | None = Field(None, description="คพ.บันทึกส่งอนุมัติก่อนมอบอำนาจ")
    pre_auth_request_date: date | None = Field(None, description="วันที่ บันทึกส่งอนุมัติก่อนมอบอำนาจ")

    pre_auth_approval_doc: str | None = Field(None, description="อว.อนุมัติก่อนมอบอำนาจ")
    pre_auth_approval_date: date | None = Field(None, description="วันที่ อว.อนุมัติก่อนมอบอำนาจ")

    power_of_attorney_doc: str | None = Field(None, description="คพ.ขอมอบอำนาจ")
    power_of_attorney_date: date | None = Field(None, description="วันที่ บันทึกขอมอบอำนาจ")

    note: str | None = Field(None, description="หมายเหตุ")


class Mou(MouBase, BaseTimestamp):
    id: int


class MouRecord(Mou):
    """หนึ่งแถวของ mous พร้อมชื่อบริษัท - สิ่งที่หน้า MOU (dashboard) แสดงในทะเบียน"""

    company_th: str | None = Field(None, description="ชื่อบริษัทภาษาไทย")
    company_en: str | None = Field(None, description="ชื่อบริษัทภาษาอังกฤษ")
    aliases: list[str] | None = Field(None, description="ชื่อเล่นบริษัท")
    group_id: str | None = Field(None, description="กลุ่มไลน์ที่ผูกกับบริษัท")


class MouUpdate(ApiBaseModel):
    """body ของ PATCH /mous/{id} - ส่งมาเฉพาะช่องที่ต้องการแก้

    ช่องที่ไม่ส่งมาจะไม่ถูกแตะ (exclude_unset) ช่องที่ส่งเป็น null คือการล้างค่า
    ยกเว้น document_status ที่เป็น NOT NULL ล้างไม่ได้
    """

    document_status: DocumentStatus | None = None
    is_authorized: bool | None = None

    is_edited: bool | None = None
    mou_template: str | None = None

    mou_revision_doc: str | None = None
    mou_revision_date: date | None = None

    legal_review_result: str | None = None
    legal_review_date: date | None = None

    pre_auth_request_doc: str | None = None
    pre_auth_request_date: date | None = None

    pre_auth_approval_doc: str | None = None
    pre_auth_approval_date: date | None = None

    power_of_attorney_doc: str | None = None
    power_of_attorney_date: date | None = None

    note: str | None = None


class ImportRowError(ApiBaseModel):
    """แถวที่นำเข้าไม่สำเร็จ - no คือค่าในคอลัมน์ No ของไฟล์ (ไม่มีก็เป็นเลขแถวใน excel)"""

    no: str
    message: str


class ImportResult(ApiBaseModel):
    total: int = Field(0, description="จำนวนแถวที่มีข้อมูลในไฟล์")
    success: int = Field(0, description="จำนวนแถวที่เพิ่มสำเร็จครบทั้ง 3 ตาราง")
    failed: list[ImportRowError] = Field(default_factory=list)
