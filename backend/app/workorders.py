"""Work orders: supervisors and administrators assign them, field employees update their own."""
import secrets
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import audit, current_user, get_db
from app.auth_db import User, WorkOrder

router = APIRouter(prefix="/api/work-orders", tags=["work orders"])

Status = Literal["Assigned", "In progress", "Completed", "Needs review"]


class OrderIn(BaseModel):
    title: str = Field(min_length=3, max_length=200)
    zone: str = Field(default="", max_length=120)
    employee_id: str = Field(min_length=3, max_length=120)
    due: str = Field(default="", max_length=40)
    priority: Literal["Routine", "High"] = "Routine"


class OrderPatch(BaseModel):
    status: Status | None = None
    progress: int | None = Field(default=None, ge=0, le=100)
    report: str | None = Field(default=None, max_length=2000)
    remarks: str | None = Field(default=None, max_length=2000)


def out(o: WorkOrder) -> dict:
    return {"id": o.id, "title": o.title, "zone": o.zone, "assignedTo": o.assigned_to, "employeeId": o.employee_id,
            "due": o.due, "status": o.status, "progress": o.progress, "report": o.report, "remarks": o.remarks,
            "priority": o.priority}


@router.get("")
def list_orders(user: User = Depends(current_user), db: Session = Depends(get_db)):
    q = select(WorkOrder).order_by(WorkOrder.created_at.desc()).limit(500)
    if user.role == "field":
        q = q.where(WorkOrder.employee_id == user.login_id)
    elif user.role not in ("supervisor", "admin"):
        raise HTTPException(403, "Work orders are for staff only.")
    return [out(o) for o in db.scalars(q)]


@router.post("", status_code=201)
def create_order(body: OrderIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if user.role not in ("supervisor", "admin"):
        raise HTTPException(403, "Supervisor or administrator access required.")
    emp = db.scalar(select(User).where(User.login_id == body.employee_id.strip().upper(), User.role == "field", User.disabled.is_(False)))
    if emp is None:
        raise HTTPException(422, "Choose an active field employee.")
    order = WorkOrder(id=f"WO-{secrets.randbelow(900000) + 100000}", title=body.title.strip(), zone=body.zone.strip(),
                      assigned_to=emp.name, employee_id=emp.login_id, due=body.due, priority=body.priority, created_by=user.login_id)
    db.add(order)
    audit(db, user.login_id, "Work order", f"{order.id} assigned to {emp.login_id}")
    db.commit()
    return out(order)


@router.patch("/{order_id}")
def update_order(order_id: str, body: OrderPatch, user: User = Depends(current_user), db: Session = Depends(get_db)):
    order = db.get(WorkOrder, order_id)
    if order is None:
        raise HTTPException(404, "Work order not found.")
    if user.role == "field":
        if order.employee_id != user.login_id:
            raise HTTPException(403, "This work order is assigned to someone else.")
    elif user.role not in ("supervisor", "admin"):
        raise HTTPException(403, "Work orders are for staff only.")
    for field, value in body.model_dump(exclude_none=True).items():
        setattr(order, field, value)
    audit(db, user.login_id, "Work order", f"{order.id} updated")
    db.commit()
    return out(order)
