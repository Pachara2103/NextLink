from typing import Any

from psycopg2.errors import ForeignKeyViolation, UniqueViolation

from core.db import nl_db
from core.exceptions import BadRequestError, NotFoundError
from schemas.base import ListResponse
from schemas.company import Company, CompanyName
from utils.mapping import columns_of, rows_to_models


def get_company(id: int, conn: Any = None) -> Company:
    if not conn:
        raise BadRequestError(message="no connection provided on pg")

    query = f"select {columns_of(Company)} from companies where id = %s;"
    with conn.cursor() as cursor:
          cursor.execute(query, (id,))
          items = rows_to_models(cursor, Company)
          if not items:
            raise NotFoundError(f"ไม่เจอข้อมูลบริษัทที่มี id = {id}")
    return  items[0]


def get_companies() -> ListResponse[Company]:
    query = f"select {columns_of(Company)} from companies;"
    with nl_db.get_connection() as conn:
        with conn.cursor() as cursor:
            cursor.execute(query)
            items = rows_to_models(cursor, Company)
            return ListResponse(items=items, total=len(items))


def create_company_tx(conn: Any, payload: CompanyName, group_id: str | None) -> int:
    """INSERT บริษัทหนึ่งแถวใน transaction ของ caller - ไม่ commit เอง

    ใช้เมื่อต้องเขียนหลายตารางให้จบใน transaction เดียว (import_company,
    line_draft.commit_draft) ถ้าสร้างบริษัทเดี่ยว ๆ ใช้ create_company
    """
    if not group_id and not payload.company_th and not payload.company_en:
        raise BadRequestError(message="ไม่ระบุชื่อบริษัทที่ต้องการสร้าง")

    query = """
        INSERT INTO companies (group_id, company_th, company_en, aliases)
        VALUES (%(group_id)s, %(company_th)s, %(company_en)s, %(aliases)s)
        RETURNING id;
    """

    params = {
        "company_th": payload.company_th,
        "company_en": payload.company_en,
        "aliases": payload.aliases,
        "group_id": group_id
    }

    try:
        with conn.cursor() as cursor:
            cursor.execute(query, params)
            row = cursor.fetchone()
            if not row:
                raise BadRequestError(message="ไม่สามารถสร้างบริษัทได้")

            # คืน id เสมอ: update_information ใช้ id ที่ได้จากตรงนี้เป็น
            # employees.company_id ซึ่งเป็น NOT NULL ถ้าคืน None การ insert
            # employee ทุกแถวของกลุ่มนั้นจะล้มทั้งหมด
            return row[0]

    except ForeignKeyViolation as e:
        raise BadRequestError( message=f"ไม่พบกลุ่ม LINE ในระบบ") from e

    except UniqueViolation as e:
        raise BadRequestError(message="บริษัทนี้มีอยู่ในระบบแล้ว") from e


def create_company(payload: CompanyName, group_id: str | None) -> int:
    with nl_db.get_connection() as conn:
        company_id = create_company_tx(conn, payload, group_id=group_id)
        conn.commit()
    return company_id


def _validate(payload: CompanyName):
    if not payload.company_th and not payload.company_en:
        raise BadRequestError(message="ไม่ระบุชื่อบริษัทที่ต้องการอัปเดต")


def update_company(payload: CompanyName, id: int):
    if not id:
        raise BadRequestError(message="ไม่เจอบริษัทที่ต้องการอัปเดต")
    _validate(payload)

    query = """
        UPDATE companies
        SET company_en = COALESCE(%(company_en)s, company_en),
            company_th = COALESCE(%(company_th)s, company_th),
            aliases = COALESCE(%(aliases)s, aliases),
            updated_at = now()
        WHERE id = %(id)s;
    """

    params = {
        "id": id,
        "company_th": payload.company_th,
        "company_en": payload.company_en,
        "aliases": payload.aliases,
    }

    with nl_db.get_connection() as conn:
        with conn.cursor() as cursor:
            cursor.execute(query, params)
            if cursor.rowcount == 0:
                raise NotFoundError(message=f"ไม่พบข้อมูลบริษัท id = {id}")
        conn.commit()


def unlink_company(id: int):
    if not id:
        raise BadRequestError()

    query = "UPDATE companies SET group_id = null, updated_at = now() WHERE id = %s;"
    with nl_db.get_connection() as conn:
        with conn.cursor() as cursor:
            cursor.execute(query, (id,))
            if cursor.rowcount == 0:
                raise NotFoundError(message=f"ไม่พบข้อมูลบริษัท id = {id}")
        conn.commit()


def link_company_tx(conn: Any, id: int, group_id: str):
    """ผูกบริษัทกับกลุ่ม LINE ใน transaction ของ caller - ไม่ commit เอง

    ใช้ใน line_draft.commit_draft ถ้าผูกเดี่ยว ๆ ใช้ link_company
    """
    if not id or not group_id:
        raise BadRequestError("field id or group_id is empty")

    query = (
        "UPDATE companies SET group_id = %(group_id)s, updated_at = now() "
        "WHERE id = %(id)s;"
    )
    try:
        with conn.cursor() as cursor:
            cursor.execute(query, {"group_id": group_id, "id": id})
            if cursor.rowcount == 0:
                raise NotFoundError(message=f"ไม่พบข้อมูลบริษัท id = {id}")
    except UniqueViolation as e:
        # companies.group_id เป็น UNIQUE: กลุ่มนี้มีบริษัทอื่นจองไว้แล้ว
        # console กรองกลุ่มที่ว่างมาให้อยู่แล้ว เคสนี้คือรายการบนจอเก่า
        raise BadRequestError(message="กลุ่ม LINE นี้ถูกผูกบริษัทไปแล้ว") from e
    except ForeignKeyViolation as e:
        raise BadRequestError(message="ไม่พบกลุ่ม LINE ในระบบ") from e


def link_company(id: int, group_id: str):
    with nl_db.get_connection() as conn:
        link_company_tx(conn, id=id, group_id=group_id)
        conn.commit()
