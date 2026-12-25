from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class WarehouseCreate(BaseModel):
    code: str = Field(min_length=2, max_length=20)
    name: str = Field(min_length=2, max_length=120)
    location: str = Field(default="Unspecified", min_length=2, max_length=120)
    description: str = ""


class WarehouseUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    location: str | None = Field(default=None, min_length=2, max_length=120)
    description: str | None = None


class ProductUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=180)
    category: str | None = None
    brand: str | None = None
    barcode: str | None = None
    description: str | None = None
    min_stock: int | None = Field(default=None, ge=0)
    unit: str | None = None
    units_per_carton: int | None = Field(default=None, ge=1)


class MovementCreate(BaseModel):
    product_id: int
    movement_type: str
    quantity: int = Field(gt=0)
    source_location_id: int | None = None
    destination_warehouse_id: int | None = None
    destination_location_id: int | None = None
    rack: str | None = None
    shelf: str | None = None
    row: str | None = None
    pallet: str | None = None
    employee_name: str = Field(default="Warehouse employee", min_length=1, max_length=120)
    note: str = ""


class ProductPatch(ProductUpdate):
    model_config = ConfigDict(extra="forbid")


class MovementView(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    product_id: int
    quantity: int
    movement_type: str
    note: str
    created_at: datetime
