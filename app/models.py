from datetime import datetime

from sqlalchemy import DateTime, Float, ForeignKey, Integer, String, Text, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .database import Base


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120), unique=True)
    role: Mapped[str] = mapped_column(String(40), default="employee")
    movements: Mapped[list["StockMovement"]] = relationship(back_populates="employee")


class Warehouse(Base):
    __tablename__ = "warehouses"

    id: Mapped[int] = mapped_column(primary_key=True)
    code: Mapped[str] = mapped_column(String(20), unique=True)
    name: Mapped[str] = mapped_column(String(120))
    location: Mapped[str] = mapped_column(String(120))
    description: Mapped[str] = mapped_column(Text, default="")
    locations: Mapped[list["InventoryLocation"]] = relationship(
        back_populates="warehouse", cascade="all, delete-orphan"
    )


class Product(Base):
    __tablename__ = "products"

    id: Mapped[int] = mapped_column(primary_key=True)
    code: Mapped[str] = mapped_column(String(32), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(180), index=True)
    category: Mapped[str] = mapped_column(String(100), index=True)
    brand: Mapped[str] = mapped_column(String(100), default="")
    barcode: Mapped[str | None] = mapped_column(String(100), nullable=True)
    description: Mapped[str] = mapped_column(Text, default="")
    min_stock: Mapped[int] = mapped_column(Integer, default=10)
    unit: Mapped[str] = mapped_column(String(30), default="units")
    units_per_carton: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    active: Mapped[bool] = mapped_column(default=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    stocks: Mapped[list["InventoryStock"]] = relationship(
        back_populates="product", cascade="all, delete-orphan"
    )
    images: Mapped[list["ProductImage"]] = relationship(
        back_populates="product", cascade="all, delete-orphan"
    )
    movements: Mapped[list["StockMovement"]] = relationship(back_populates="product")


class InventoryLocation(Base):
    __tablename__ = "inventory_locations"
    __table_args__ = (
        UniqueConstraint("warehouse_id", "rack", "shelf", "row", "pallet", name="uq_location"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    warehouse_id: Mapped[int] = mapped_column(ForeignKey("warehouses.id", ondelete="CASCADE"))
    rack: Mapped[str] = mapped_column(String(30))
    shelf: Mapped[str] = mapped_column(String(30))
    row: Mapped[str] = mapped_column(String(30))
    pallet: Mapped[str] = mapped_column(String(30))
    warehouse: Mapped[Warehouse] = relationship(back_populates="locations")
    stocks: Mapped[list["InventoryStock"]] = relationship(back_populates="location")


class InventoryStock(Base):
    __tablename__ = "inventory_stock"
    __table_args__ = (UniqueConstraint("product_id", "location_id", name="uq_product_location"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), index=True)
    location_id: Mapped[int] = mapped_column(
        ForeignKey("inventory_locations.id", ondelete="CASCADE"), index=True
    )
    quantity: Mapped[int] = mapped_column(Integer, default=0)
    product: Mapped[Product] = relationship(back_populates="stocks")
    location: Mapped[InventoryLocation] = relationship(back_populates="stocks")


class ProductImage(Base):
    __tablename__ = "product_images"

    id: Mapped[int] = mapped_column(primary_key=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), index=True)
    path: Mapped[str] = mapped_column(String(500))
    mime_type: Mapped[str] = mapped_column(String(100), default="image/jpeg")
    is_primary: Mapped[bool] = mapped_column(default=True)
    product: Mapped[Product] = relationship(back_populates="images")


class StockMovement(Base):
    __tablename__ = "stock_movements"

    id: Mapped[int] = mapped_column(primary_key=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id", ondelete="RESTRICT"), index=True)
    source_location_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_locations.id", ondelete="SET NULL"), nullable=True
    )
    destination_location_id: Mapped[int | None] = mapped_column(
        ForeignKey("inventory_locations.id", ondelete="SET NULL"), nullable=True
    )
    quantity: Mapped[int] = mapped_column(Integer)
    movement_type: Mapped[str] = mapped_column(String(30), index=True)
    employee_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    note: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), index=True)
    product: Mapped[Product] = relationship(back_populates="movements")
    employee: Mapped[User] = relationship(back_populates="movements")
    source_location: Mapped[InventoryLocation | None] = relationship(
        foreign_keys=[source_location_id]
    )
    destination_location: Mapped[InventoryLocation | None] = relationship(
        foreign_keys=[destination_location_id]
    )
