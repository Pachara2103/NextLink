from typing import Any

from psycopg2.errors import ForeignKeyViolation

from core.db import nl_db
from core.exceptions import AppException, BadRequestError, NotFoundError
from schemas.base import ListResponse
from schemas.employee import Employee, EmployeeBase
from utils.mapping import columns_of, placeholders_of, assignments_of, rows_to_models


def get_employee(id: int, conn: Any = None) -> Employee:
    if not conn:
        raise BadRequestError(message="no connection provided on pg")

    query = f"select {columns_of(Employee)} from employees where id = %s;"
    with conn.cursor() as cursor:
        cursor.execute(query, (id,))
        rows = rows_to_models(cursor, Employee)
        if not rows:
          raise NotFoundError(f"ไม่พบข้อมูลคน id = {id}")
        return rows[0]


def get_employees() -> ListResponse[Employee]:
    query = f"select {columns_of(Employee)} from employees;"
    with nl_db.get_connection() as conn:
        with conn.cursor() as cursor:
            cursor.execute(query)
            rows = rows_to_models(cursor, Employee)
            return ListResponse(items=rows, total=len(rows))


def delete_employee(id: int):
    if not id:
        raise BadRequestError()

    query ="""
    Delete from employees
    where id = %(id)s
    """

    with nl_db.get_connection() as conn:
        with conn.cursor() as cursor:
            try:
                cursor.execute(query, {"id": id})
            except ForeignKeyViolation as exc:
                raise AppException(
                    message="บุคคลนี้ถูกอ้างอิงในประวัติงาน จึงลบไม่ได้ กรุณาเปลี่ยนสถานะเป็นไม่ใช้งานแทน",
                    status_code=409,
                ) from exc
            if cursor.rowcount == 0:
                raise NotFoundError(message="ไม่พบข้อมูลคนที่ต้องการลบ")
        conn.commit()


def approve_employee(id: int, user_id: int):
    if not id or not user_id:
        raise BadRequestError()
    query = """
    update employees
    set user_id = %(user_id)s, status = 'active', updated_at = now()
    where id = %(id)s;
    """
    with nl_db.get_connection() as conn:
        with conn.cursor() as cursor:
            cursor.execute(query, {"id": id, "user_id": user_id})
            if cursor.rowcount == 0:
               raise NotFoundError(message="ไม่พบข้อมูลคนที่ต้องการอัปเดต")
        conn.commit()


def create_employee_tx(conn: Any, payload: EmployeeBase, user_id: int) -> Employee:
    """INSERT คนหนึ่งแถวใน transaction ของ caller - ไม่ commit เอง

    ใช้เมื่อต้องเขียนหลายตารางให้จบใน transaction เดียว (import_company,
    line, line_draft, elective) ถ้าสร้างคนเดี่ยว ๆ ใช้ create_employee
    """
    if not user_id:
        raise BadRequestError()

    query = f"""
        INSERT INTO employees ({columns_of(EmployeeBase)}, user_id)
        VALUES ({placeholders_of(EmployeeBase)}, %(user_id)s)
        returning {columns_of(Employee)};
    """
    with conn.cursor() as cursor:
        cursor.execute(query,  {**payload.model_dump(by_alias=False),"user_id" : user_id})
        rows = rows_to_models(cursor, Employee)
        if not rows:
            raise BadRequestError(message="ไม่สามารถสร้างข้อมูลคนได้")
        return rows[0]


def create_employee(payload: EmployeeBase, user_id: int) -> Employee:
    with nl_db.get_connection() as conn:
        employee = create_employee_tx(conn, payload, user_id=user_id)
        conn.commit()
    return employee


def update_employee(payload: EmployeeBase, id: int, user_id: int):
    if not id or not user_id:
        raise BadRequestError()

    query = f"""
    UPDATE employees
    SET  {assignments_of(EmployeeBase)}, user_id = %(user_id)s, updated_at = now()
    WHERE id = %(id)s;
    """

    params = {
        **payload.model_dump(by_alias=False),
        "user_id": user_id,
        "id": id
    }

    with nl_db.get_connection() as conn:
        with conn.cursor() as cursor:
            cursor.execute(query, params)
            if cursor.rowcount == 0:
                raise NotFoundError(message=f"ไม่พบข้อมูลคน id = {id}")
        conn.commit()
