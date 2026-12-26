from fastapi import APIRouter, Depends

from api.deps import current_user
from schemas.employee import Employee, EmployeeBase
from schemas.base import ListResponse, StatusResponse
from schemas.user import AuthUser
from services.employee import (
    get_employees,
    approve_employee,
    create_employee,
    update_employee,
    delete_employee,
)

router = APIRouter(prefix="/employees", tags=["employee"])

@router.get("", response_model=ListResponse[Employee])
def get_employees_api(user: AuthUser = Depends(current_user)):
    return get_employees()

@router.post("/{id}/approve", response_model=StatusResponse)
def approve_employee_api(id: int, user: AuthUser = Depends(current_user)):
    approve_employee(id, user.id)
    return StatusResponse()

@router.post("", response_model=StatusResponse)
def create_employee_api(payload: EmployeeBase, user: AuthUser = Depends(current_user)):
    create_employee(payload, user.id)
    return StatusResponse()

@router.delete("/{id}", response_model=StatusResponse)
def decline_employee_api(id: int, user: AuthUser = Depends(current_user)):
    delete_employee(id)
    return StatusResponse()

@router.put("/{id}", response_model=StatusResponse)
def update_employee_api(payload: EmployeeBase, id: int, user: AuthUser = Depends(current_user)):
    update_employee(payload, id=id, user_id=user.id)
    return StatusResponse()

# PUT/DELETE /{id}/sync - เส้นทางเดิมที่ frontend ยังเรียกอยู่ (lib/services/employee.ts)
# ตอนนี้มีฐานข้อมูลเดียวแล้ว จึงทำงานเหมือน PUT/DELETE /{id} ทุกอย่าง
@router.put("/{id}/sync", response_model=StatusResponse)
def update_employee_sync_api(payload: EmployeeBase, id: int, user: AuthUser = Depends(current_user)):
    update_employee(payload, id=id, user_id=user.id)
    return StatusResponse()

@router.delete("/{id}/sync", response_model=StatusResponse)
def delete_employee_sync_api(id: int, user: AuthUser = Depends(current_user)):
    delete_employee(id)
    return StatusResponse()
