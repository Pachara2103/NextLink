"""ตาราง mous - ข้อมูล MoU ของบริษัท (หนึ่งบริษัทมีได้หนึ่งแถว)

หน้า MOU (dashboard) อ่านทะเบียนจาก get_mous และแก้ข้อมูลทีละช่องหรือหลายช่อง
ผ่าน update_mou ส่วนการนำเข้าจากไฟล์ excel ใช้ create_mou_tx ใน transaction
เดียวกับ companies + employees (services/import_company.py)
"""

from typing import Any

from psycopg2.errors import ForeignKeyViolation, UniqueViolation

from core.db import nl_db
from core.exceptions import BadRequestError, NotFoundError
from schemas.base import ListResponse
from schemas.mou import Mou, MouBase, MouRecord, MouUpdate
from utils.mapping import columns_of, placeholders_of, rows_to_models

#: คอลัมน์ของ mous (prefix m.) + ชื่อบริษัทจาก companies (prefix c.)
_RECORD_COLUMNS = ", ".join(
    [f"m.{name}" for name in Mou.model_fields]
    + ["c.company_th", "c.company_en", "c.aliases", "c.group_id"]
)

_RECORD_QUERY = f"""
    SELECT {_RECORD_COLUMNS}
    FROM mous m
    JOIN companies c ON c.id = m.company_id
"""

#: ช่องที่ PATCH แก้ได้ - ชื่อคอลัมน์มาจาก schema เท่านั้น ไม่ใช่จาก body
_UPDATABLE = frozenset(MouUpdate.model_fields)


def get_mous() -> ListResponse[MouRecord]:
    """ทะเบียน MoU ทั้งหมด เรียงตามชื่อบริษัท (ไทยก่อน ไม่มีค่อยใช้อังกฤษ)"""
    query = f"{_RECORD_QUERY} ORDER BY COALESCE(NULLIF(c.company_th, ''), c.company_en), m.id;"
    with nl_db.get_connection() as conn:
        with conn.cursor() as cursor:
            cursor.execute(query)
            items = rows_to_models(cursor, MouRecord)
    return ListResponse(items=items, total=len(items))


def get_mou(id: int, conn: Any = None) -> MouRecord:
    """MoU หนึ่งแถว - ส่ง conn มาเมื่ออยากอ่านใน transaction เดียวกับการเขียน"""
    query = f"{_RECORD_QUERY} WHERE m.id = %s;"

    def _read(connection: Any) -> MouRecord:
        with connection.cursor() as cursor:
            cursor.execute(query, (id,))
            items = rows_to_models(cursor, MouRecord)
        if not items:
            raise NotFoundError(message=f"ไม่พบข้อมูล MoU id = {id}")
        return items[0]

    if conn is not None:
        return _read(conn)
    with nl_db.get_connection() as connection:
        return _read(connection)


def update_mou(id: int, payload: MouUpdate) -> MouRecord:
    """แก้เฉพาะช่องที่ส่งมา (exclude_unset) แล้วคืนแถวที่แก้แล้วพร้อมชื่อบริษัท

    ใช้ทั้งปุ่ม แก้ไขข้อมูล ในหน้ารายละเอียด, select สถานะเอกสาร/สถานะมอบอำนาจ
    และดินสอแก้หมายเหตุในตาราง - ทุกที่ส่งมาเฉพาะช่องของตัวเอง จึงไม่ทับกัน
    """
    if not id:
        raise BadRequestError(message="ไม่ระบุ MoU ที่ต้องการแก้ไข")

    changes = payload.model_dump(mode="python", by_alias=False, exclude_unset=True)
    changes = {key: value for key, value in changes.items() if key in _UPDATABLE}
    if not changes:
        raise BadRequestError(message="ไม่มีข้อมูล MoU ที่ต้องการแก้ไข")

    if "document_status" in changes:
        if changes["document_status"] is None:
            raise BadRequestError(message="ต้องระบุสถานะเอกสาร")
        # StrEnum -> str ตรง ๆ ไม่ฝากชะตาไว้กับ adapter ของ psycopg2
        changes["document_status"] = changes["document_status"].value

    # ข้อความว่างเก็บเป็น null - "ไม่ระบุ" มีความหมายเดียว
    for key, value in changes.items():
        if isinstance(value, str):
            changes[key] = value.strip() or None

    assignments = ", ".join(f"{key} = %({key})s" for key in changes)
    query = f"UPDATE mous SET {assignments}, updated_at = now() WHERE id = %(id)s;"

    with nl_db.get_connection() as conn:
        with conn.cursor() as cursor:
            cursor.execute(query, {**changes, "id": id})
            if cursor.rowcount == 0:
                raise NotFoundError(message=f"ไม่พบข้อมูล MoU id = {id}")
        record = get_mou(id, conn=conn)
        conn.commit()
    return record


def create_mou_tx(conn: Any, payload: MouBase) -> int:
    """เพิ่ม MoU ของบริษัทหนึ่งแถว - ไม่ commit เอง ให้ caller คุม transaction

    ใช้ใน services/import_company.py ที่ต้องเขียน companies + mous + employees
    ใน transaction เดียวกัน พังตัวไหนก็ rollback ทั้งแถว
    """
    if not payload.company_id:
        raise BadRequestError(message="ไม่ระบุบริษัทของ MoU")

    query = f"""
        INSERT INTO mous ({columns_of(MouBase)})
        VALUES ({placeholders_of(MouBase)})
        RETURNING id;
    """
    try:
        with conn.cursor() as cursor:
            params = payload.model_dump(mode="python", by_alias=False)
            # StrEnum -> str ตรง ๆ ไม่ฝากชะตาไว้กับ adapter ของ psycopg2
            params["document_status"] = payload.document_status.value
            cursor.execute(query, params)
            row = cursor.fetchone()
            if not row:
                raise BadRequestError(message="ไม่สามารถสร้างข้อมูล MoU ได้")
            return row[0]
    except UniqueViolation as e:
        raise BadRequestError(message="บริษัทนี้มีข้อมูล MoU อยู่แล้ว") from e
    except ForeignKeyViolation as e:
        raise BadRequestError(message="ไม่พบบริษัทของ MoU ในระบบ") from e
