from core.db import nl_db
from core.exceptions import BadRequestError, NotFoundError
from schemas.base import ListResponse
from schemas.enums import NoteType
from schemas.note import Note, NoteCreate
from utils.mapping import rows_to_models, columns_of, placeholders_of, assignments_of
from typing import Any


SELECT_NOTES = """
    SELECT
        p.name_th, 
        p.name_en,
        p.nickname,
    
        c.company_th,
        c.company_en,
        COALESCE(c.aliases, '{}'::text[]) AS aliases,
        
        n.created_at,
        n.updated_at,
        n.content,
        n.type,
        n.sentiment,
        n.source,
        n.academic_year,
        n.semester,
        
        n.company_id,
        n.employee_id,
        n.id
    
    FROM notes n
    LEFT JOIN companies c ON c.id = n.company_id
    LEFT JOIN employees p ON p.id = n.employee_id
"""


def _validate(payload: NoteCreate) -> None:
    if not payload.content or not payload.content.strip():
        raise BadRequestError(message="กรุณากรอกเนื้อหาโน้ต")

    if not payload.company_id:
        raise BadRequestError(message="กรุณาเลือกบริษัทของโน้ตนี้")

    if payload.type == NoteType.PERSON and payload.employee_id is None:
        raise BadRequestError(message="โน้ตประเภทนี้ต้องเลือกผู้ประสานงานด้วย")

    if payload.type != NoteType.PERSON and payload.employee_id is not None:
        raise BadRequestError( message="โน้ตประเภทนี้ผูกกับบริษัท ไม่ต้องระบุผู้ประสานงาน")


def _params(payload: NoteCreate) -> dict:
    content = payload.content.strip()
    return { 
            **payload.model_dump(by_alias=False, exclude={"content"}), 
            "content": content 
    }

def get_note(id: int, conn: Any = None) -> Note:
    if not conn:
        raise BadRequestError(message="no connection provided on pg")
    query = f"{SELECT_NOTES} WHERE n.id = %s;"
    with conn.cursor() as cursor:
        cursor.execute(query, (id,))
        rows = rows_to_models(cursor, Note)
        if not rows:
            raise NotFoundError(message=f"ไม่พบโน้ต id = {id}")
        return rows[0]

def get_notes() -> ListResponse[Note]:
    query = f"{SELECT_NOTES} ORDER BY n.academic_year DESC NULLS LAST, n.semester DESC NULLS LAST, n.updated_at DESC;"

    with nl_db.get_connection() as conn:
        with conn.cursor() as cursor:
            cursor.execute(query)
            rows = rows_to_models(cursor, Note)
            return ListResponse(items=rows, total=len(rows))

def create_note(payload: NoteCreate) -> int:
    _validate(payload)

    query = f"""
        INSERT INTO notes ({columns_of(NoteCreate)}) 
        VALUES ({placeholders_of(NoteCreate)})
        RETURNING id;
    """

    with nl_db.get_connection() as conn:
        with conn.cursor() as cursor:
            cursor.execute(query, _params(payload))
            result = cursor.fetchone()
            if not result:
                raise BadRequestError(message="ไม่สามารถบันทึกโน้ตได้")
        conn.commit()
    return result[0]


def update_note(id: int, payload: NoteCreate) -> None:
    if not id:
        raise BadRequestError(message="ไม่พบโน้ตที่ต้องการแก้ไข")
    _validate(payload)

    query = f"""
        UPDATE notes 
        SET {assignments_of(NoteCreate)}, updated_at = now()
        WHERE id = %(id)s;
    """
    with nl_db.get_connection() as conn:
        old_note = get_note(id, conn=conn)
        if old_note.type != payload.type:
          raise BadRequestError()

        with conn.cursor() as cursor:
            cursor.execute(query, {**_params(payload), "id": id})
            if cursor.rowcount == 0:
                raise NotFoundError(message=f"ไม่พบโน้ต id = {id}")
        conn.commit()


def delete_note(id: int) -> None:
    if not id:
        raise BadRequestError(message="ไม่พบโน้ตที่ต้องการลบ")

    with nl_db.get_connection() as conn:
        with conn.cursor() as cursor:
            cursor.execute("DELETE FROM notes WHERE id = %s;", (id,))
            if cursor.rowcount == 0:
                raise NotFoundError(message=f"ไม่พบโน้ต id = {id}")
        conn.commit()
