import uuid
from datetime import date, datetime, time, timedelta
from math import ceil
from pathlib import Path

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image, UnidentifiedImageError
from sqlalchemy import func, inspect, or_, select, text
from sqlalchemy.orm import Session, selectinload

from .database import Base, UPLOAD_DIR, engine, get_db
from .imaging import image_signature, similarity
from .models import (
    InventoryLocation,
    InventoryStock,
    Product,
    ProductImage,
    StockMovement,
    User,
    Warehouse,
)
from .schemas import MovementCreate, ProductUpdate, WarehouseCreate, WarehouseUpdate
from .seed import seed_data
from .serializers import product_summary, warehouse_summary


app = FastAPI(title="Stockroom — Warehouse Inventory", version="1.0.0")
Base.metadata.create_all(bind=engine)
with engine.begin() as connection:
    product_columns = {column["name"] for column in inspect(connection).get_columns("products")}
    if "units_per_carton" not in product_columns:
        connection.execute(
            text("ALTER TABLE products ADD COLUMN units_per_carton INTEGER NOT NULL DEFAULT 1")
        )
app.mount("/uploads", StaticFiles(directory=str(UPLOAD_DIR)), name="uploads")
app.mount("/assets", StaticFiles(directory=str(Path(__file__).parent / "static" / "assets")), name="assets")

RACK_CARTON_CAPACITY = 4
RACKS_PER_AISLE = 10
RACK_NAMES = tuple(f"R-{index:02d}" for index in range(1, RACKS_PER_AISLE + 1))


@app.on_event("startup")
def initialize_demo_data() -> None:
    seed_data()


def _carton_count(quantity: int, units_per_carton: int) -> int:
    return ceil(quantity / units_per_carton) if quantity > 0 else 0


def _rack_usage(
    db: Session, warehouse_id: int, aisle: str, rack: str
) -> tuple[int, dict[int, int]]:
    rows = db.execute(
        select(InventoryStock.product_id, InventoryStock.quantity, Product.units_per_carton)
        .join(Product, Product.id == InventoryStock.product_id)
        .join(InventoryLocation, InventoryLocation.id == InventoryStock.location_id)
        .where(
            Product.active.is_(True),
            InventoryLocation.warehouse_id == warehouse_id,
            InventoryLocation.shelf == aisle,
            InventoryLocation.rack == rack,
        )
    ).all()
    quantities: dict[int, int] = {}
    carton_sizes: dict[int, int] = {}
    for product_id, quantity, units_per_carton in rows:
        quantities[product_id] = quantities.get(product_id, 0) + quantity
        carton_sizes[product_id] = units_per_carton
    used_cartons = sum(
        _carton_count(quantity, carton_sizes[product_id])
        for product_id, quantity in quantities.items()
    )
    return used_cartons, quantities


def _capacity_payload(db: Session) -> dict:
    warehouses = db.scalars(
        select(Warehouse)
        .options(
            selectinload(Warehouse.locations)
            .selectinload(InventoryLocation.stocks)
            .selectinload(InventoryStock.product)
        )
        .order_by(Warehouse.id)
    ).all()
    rack_states: list[dict] = []
    warehouse_rows = []

    for warehouse in warehouses:
        aisle_names = {location.shelf for location in warehouse.locations} or {"A-01"}
        rack_names_by_aisle = {aisle: set(RACK_NAMES) for aisle in aisle_names}
        for location in warehouse.locations:
            rack_names_by_aisle.setdefault(location.shelf, set(RACK_NAMES)).add(location.rack)

        aisle_rows = []
        warehouse_used = 0
        for aisle in sorted(rack_names_by_aisle):
            rack_rows = []
            aisle_used = 0
            for rack in sorted(rack_names_by_aisle[aisle]):
                state = {
                    "warehouse_id": warehouse.id,
                    "warehouse_code": warehouse.code,
                    "warehouse_name": warehouse.name,
                    "aisle": aisle,
                    "rack": rack,
                    "is_standard_rack": rack in RACK_NAMES,
                    "capacity_cartons": RACK_CARTON_CAPACITY,
                    "used_cartons": 0,
                    "free_cartons": RACK_CARTON_CAPACITY,
                    "fill_percent": 0,
                    "items": [],
                    "_products": {},
                }
                rack_rows.append(state)
                rack_states.append(state)
            racks_by_name = {state["rack"]: state for state in rack_rows}
            for location in warehouse.locations:
                if location.shelf != aisle:
                    continue
                state = racks_by_name[location.rack]
                for stock in location.stocks:
                    product = stock.product
                    if not product.active or stock.quantity <= 0:
                        continue
                    item = state["_products"].setdefault(
                        product.id,
                        {
                            "product": product,
                            "quantity": 0,
                            "source_stock_id": stock.id,
                            "source_location_id": location.id,
                            "source_stock_quantity": stock.quantity,
                        },
                    )
                    item["quantity"] += stock.quantity
                    if stock.quantity > item["source_stock_quantity"]:
                        item["source_stock_id"] = stock.id
                        item["source_location_id"] = location.id
                        item["source_stock_quantity"] = stock.quantity

            for state in rack_rows:
                for product_id, item in state["_products"].items():
                    product = item["product"]
                    cartons = _carton_count(item["quantity"], product.units_per_carton)
                    state["items"].append(
                        {
                            "product_id": product_id,
                            "code": product.code,
                            "name": product.name,
                            "quantity": item["quantity"],
                            "unit": product.unit,
                            "units_per_carton": product.units_per_carton,
                            "cartons": cartons,
                            "source_stock_id": item["source_stock_id"],
                            "source_location_id": item["source_location_id"],
                            "source_stock_quantity": item["source_stock_quantity"],
                        }
                    )
                state["items"].sort(key=lambda item: (-item["cartons"], item["name"]))
                state["used_cartons"] = sum(item["cartons"] for item in state["items"])
                state["free_cartons"] = max(
                    0, state["capacity_cartons"] - state["used_cartons"]
                )
                state["fill_percent"] = round(
                    state["used_cartons"] / state["capacity_cartons"] * 100
                )
                aisle_used += state["used_cartons"]
            aisle_capacity = RACKS_PER_AISLE * RACK_CARTON_CAPACITY
            aisle_rows.append(
                {
                    "name": aisle,
                    "rack_count": RACKS_PER_AISLE,
                    "used_cartons": aisle_used,
                    "capacity_cartons": aisle_capacity,
                    "fill_percent": round(aisle_used / aisle_capacity * 100),
                    "racks": rack_rows,
                }
            )
            warehouse_used += aisle_used

        warehouse_capacity = len(aisle_rows) * RACKS_PER_AISLE * RACK_CARTON_CAPACITY
        warehouse_rows.append(
            {
                "id": warehouse.id,
                "code": warehouse.code,
                "name": warehouse.name,
                "location": warehouse.location,
                "aisle_count": len(aisle_rows),
                "used_cartons": warehouse_used,
                "capacity_cartons": warehouse_capacity,
                "fill_percent": round(warehouse_used / warehouse_capacity * 100),
                "aisles": aisle_rows,
            }
        )

    recommendations = []
    for source in rack_states:
        if source["used_cartons"] <= source["capacity_cartons"] or not source["items"]:
            continue
        item = source["items"][0]
        candidates = [
            target
            for target in rack_states
            if target is not source and target["free_cartons"] > 0
        ]
        candidates.sort(
            key=lambda target: (
                0
                if target["warehouse_id"] == source["warehouse_id"]
                and target["aisle"] == source["aisle"]
                else 1
                if target["warehouse_id"] == source["warehouse_id"]
                else 2,
                -target["free_cartons"],
                target["warehouse_id"],
                target["aisle"],
                target["rack"],
            )
        )
        destinations = []
        for target in candidates:
            existing_quantity = target["_products"].get(item["product_id"], {}).get(
                "quantity", 0
            )
            existing_cartons = _carton_count(
                existing_quantity, item["units_per_carton"]
            )
            available_units = (
                (existing_cartons + target["free_cartons"])
                * item["units_per_carton"]
                - existing_quantity
            )
            move_quantity = min(item["source_stock_quantity"], available_units)
            if move_quantity <= 0:
                continue
            destinations.append(
                {
                    "warehouse_id": target["warehouse_id"],
                    "warehouse_code": target["warehouse_code"],
                    "warehouse_name": target["warehouse_name"],
                    "aisle": target["aisle"],
                    "rack": target["rack"],
                    "free_cartons": target["free_cartons"],
                    "suggested_quantity": move_quantity,
                }
            )
            if len(destinations) == 3:
                break
        recommendations.append(
            {
                "source": {
                    "warehouse_id": source["warehouse_id"],
                    "warehouse_code": source["warehouse_code"],
                    "warehouse_name": source["warehouse_name"],
                    "aisle": source["aisle"],
                    "rack": source["rack"],
                    "used_cartons": source["used_cartons"],
                    "capacity_cartons": source["capacity_cartons"],
                    "excess_cartons": source["used_cartons"]
                    - source["capacity_cartons"],
                    "stock_id": item["source_stock_id"],
                    "code": item["code"],
                    "name": item["name"],
                    "units_per_carton": item["units_per_carton"],
                    "unit": item["unit"],
                },
                "destinations": destinations,
            }
        )

    for state in rack_states:
        del state["_products"]
    return {
        "cartons_per_rack": RACK_CARTON_CAPACITY,
        "racks_per_aisle": RACKS_PER_AISLE,
        "cartons_per_aisle": RACKS_PER_AISLE * RACK_CARTON_CAPACITY,
        "warehouses": warehouse_rows,
        "recommendations": recommendations,
    }


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/warehouses")
def list_warehouses(db: Session = Depends(get_db)):
    warehouses = db.scalars(
        select(Warehouse).options(
            selectinload(Warehouse.locations).selectinload(InventoryLocation.stocks)
        ).order_by(Warehouse.id)
    ).all()
    return [warehouse_summary(warehouse) for warehouse in warehouses]


@app.get("/api/capacity")
def rack_capacity(db: Session = Depends(get_db)):
    return _capacity_payload(db)


@app.post("/api/warehouses", status_code=201)
def create_warehouse(payload: WarehouseCreate, db: Session = Depends(get_db)):
    if db.scalar(select(Warehouse.id).where(Warehouse.code == payload.code)):
        raise HTTPException(409, "A warehouse with this code already exists.")
    warehouse = Warehouse(**payload.model_dump())
    db.add(warehouse)
    db.commit()
    db.refresh(warehouse)
    return warehouse_summary(warehouse)


@app.put("/api/warehouses/{warehouse_id}")
def update_warehouse(warehouse_id: int, payload: WarehouseUpdate, db: Session = Depends(get_db)):
    warehouse = db.get(Warehouse, warehouse_id)
    if warehouse is None:
        raise HTTPException(404, "Warehouse not found.")
    for key, value in payload.model_dump(exclude_unset=True).items():
        setattr(warehouse, key, value)
    db.commit()
    db.refresh(warehouse)
    return warehouse_summary(warehouse)


def _product_query():
    return select(Product).where(Product.active.is_(True)).options(
        selectinload(Product.images),
        selectinload(Product.stocks)
        .selectinload(InventoryStock.location)
        .selectinload(InventoryLocation.warehouse),
    )


@app.get("/api/products")
def list_products(
    q: str | None = None,
    warehouse_id: int | None = None,
    category: str | None = None,
    limit: int = Query(default=200, ge=1, le=500),
    db: Session = Depends(get_db),
):
    query = _product_query()
    if q:
        pattern = f"%{q.strip()}%"
        query = query.where(or_(Product.name.ilike(pattern), Product.code.ilike(pattern), Product.barcode.ilike(pattern)))
    if category:
        query = query.where(Product.category == category)
    products = db.scalars(query.order_by(Product.name).limit(limit)).unique().all()
    results = [product_summary(product) for product in products]
    if warehouse_id is not None:
        results = [
            item for item in results
            if any(location["warehouse_id"] == warehouse_id for location in item["locations"])
        ]
    return results


@app.get("/api/products/{product_id}")
def get_product(product_id: int, db: Session = Depends(get_db)):
    product = db.scalar(_product_query().where(Product.id == product_id))
    if product is None:
        raise HTTPException(404, "Item not found.")
    return product_summary(product)


@app.get("/api/warehouses/{warehouse_id}/location-recommendation")
def recommend_location(
    warehouse_id: int,
    quantity: int = Query(default=0, ge=0),
    units_per_carton: int = Query(default=1, ge=1),
    db: Session = Depends(get_db),
):
    warehouse = db.get(Warehouse, warehouse_id)
    if warehouse is None:
        raise HTTPException(404, "Warehouse not found.")

    locations = db.scalars(
        select(InventoryLocation)
        .where(InventoryLocation.warehouse_id == warehouse_id)
        .options(selectinload(InventoryLocation.stocks).selectinload(InventoryStock.product))
    ).all()
    aisle_names = sorted({location.shelf for location in locations} or {"S-01"})
    product_quantities: dict[tuple[str, str], dict[int, int]] = {}
    product_carton_sizes: dict[int, int] = {}
    locations_by_rack: dict[tuple[str, str], list[InventoryLocation]] = {}

    for location in locations:
        rack_key = (location.shelf, location.rack)
        locations_by_rack.setdefault(rack_key, []).append(location)
        for stock in location.stocks:
            product = stock.product
            if not product.active or stock.quantity <= 0:
                continue
            rack_products = product_quantities.setdefault(rack_key, {})
            rack_products[product.id] = rack_products.get(product.id, 0) + stock.quantity
            product_carton_sizes[product.id] = product.units_per_carton

    required_cartons = _carton_count(quantity, units_per_carton)
    candidates = []
    for aisle in aisle_names:
        for rack in RACK_NAMES:
            rack_key = (aisle, rack)
            used_cartons = sum(
                _carton_count(product_quantity, product_carton_sizes[product_id])
                for product_id, product_quantity in product_quantities.get(rack_key, {}).items()
            )
            free_cartons = max(0, RACK_CARTON_CAPACITY - used_cartons)
            rack_locations = locations_by_rack.get(rack_key, [])
            location = min(
                rack_locations,
                key=lambda item: (len(item.stocks), item.row, item.pallet, item.id),
                default=None,
            )
            fits = free_cartons >= max(required_cartons, 1)
            candidates.append(
                {
                    "aisle": aisle,
                    "rack": rack,
                    "row": location.row if location else "01",
                    "pallet": location.pallet if location else "P-01",
                    "used_cartons": used_cartons,
                    "free_cartons": free_cartons,
                    "required_cartons": required_cartons,
                    "fits": fits,
                }
            )

    recommendation = min(
        candidates,
        key=lambda item: (
            not item["fits"],
            -item["free_cartons"],
            item["used_cartons"],
            item["aisle"],
            item["rack"],
        ),
    )
    return {"warehouse_id": warehouse.id, **recommendation}


@app.post("/api/products", status_code=201)
async def create_product(
    name: str = Form(min_length=2, max_length=180),
    code: str | None = Form(default=None, max_length=32),
    category: str = Form(default="General", min_length=2, max_length=100),
    brand: str = Form(default=""),
    barcode: str | None = Form(default=None),
    description: str = Form(default=""),
    quantity: int = Form(ge=0),
    min_stock: int = Form(default=10, ge=0),
    unit: str = Form(default="units"),
    units_per_carton: int = Form(default=1, ge=1),
    warehouse_id: int = Form(),
    rack: str = Form(min_length=1, max_length=30),
    shelf: str = Form(default="A-01", max_length=30),
    row: str = Form(default="01", max_length=30),
    pallet: str = Form(default="P-01", max_length=30),
    image: UploadFile | None = File(default=None),
    db: Session = Depends(get_db),
):
    warehouse = db.get(Warehouse, warehouse_id)
    if warehouse is None:
        raise HTTPException(404, "Selected warehouse does not exist.")
    item_code = (code or "").strip()
    if item_code and db.scalar(select(Product.id).where(Product.code == item_code)) is not None:
        raise HTTPException(409, "An item with this code already exists.")
    image_bytes = None
    if image and image.filename:
        image_bytes = await image.read(10 * 1024 * 1024 + 1)
        if len(image_bytes) > 10 * 1024 * 1024:
            raise HTTPException(413, "Item images must be 10 MB or smaller.")
        try:
            image_signature(image_bytes)
        except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError) as exc:
            raise HTTPException(415, "The uploaded file is not a supported image.") from exc

    product = Product(
        code=item_code or "PENDING",
        name=name,
        category=category,
        brand=brand,
        barcode=barcode or None,
        description=description,
        min_stock=min_stock,
        unit=unit,
        units_per_carton=units_per_carton,
    )
    db.add(product)
    db.flush()
    if not item_code:
        product.code = f"PRD-{product.id:04d}"
    location = _get_or_create_location(db, warehouse_id, rack, shelf, row, pallet)
    db.add(InventoryStock(product_id=product.id, location_id=location.id, quantity=quantity))
    if image_bytes:
        suffix = Path(image.filename or "").suffix.lower()
        suffix = suffix if suffix in {".jpg", ".jpeg", ".png", ".webp", ".gif"} else ".jpg"
        filename = f"{uuid.uuid4().hex}{suffix}"
        (UPLOAD_DIR / filename).write_bytes(image_bytes)
        db.add(
            ProductImage(
                product_id=product.id,
                path=f"uploads/{filename}",
                mime_type=image.content_type or "image/jpeg",
            )
        )
    db.commit()
    return get_product(product.id, db)


@app.put("/api/products/{product_id}")
def update_product(product_id: int, payload: ProductUpdate, db: Session = Depends(get_db)):
    product = db.get(Product, product_id)
    if product is None or not product.active:
        raise HTTPException(404, "Item not found.")
    for key, value in payload.model_dump(exclude_unset=True).items():
        setattr(product, key, value)
    db.commit()
    return get_product(product_id, db)


@app.delete("/api/products/{product_id}")
def delete_product(product_id: int, db: Session = Depends(get_db)):
    product = db.get(Product, product_id)
    if product is None or not product.active:
        raise HTTPException(404, "Item not found.")
    product.active = False
    db.commit()
    return {"message": "Item archived. Its movement history has been retained."}


@app.post("/api/search/image")
async def search_by_image(
    image: UploadFile = File(),
    warehouse_id: int | None = None,
    db: Session = Depends(get_db),
):
    content = await image.read(10 * 1024 * 1024 + 1)
    if len(content) > 10 * 1024 * 1024:
        raise HTTPException(413, "Search images must be 10 MB or smaller.")
    try:
        query_signature = image_signature(content)
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError) as exc:
        raise HTTPException(415, "The uploaded file is not a supported image.") from exc
    products = db.scalars(_product_query()).unique().all()
    matches = []
    for product in products:
        image_record = next((item for item in product.images if item.is_primary), None)
        if image_record is None:
            continue
        image_path = UPLOAD_DIR / Path(image_record.path).name
        if not image_path.is_file():
            continue
        try:
            score = similarity(query_signature, image_signature(image_path.read_bytes()))
        except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError):
            continue
        item = product_summary(product)
        if warehouse_id is not None:
            item["locations"] = [
                location for location in item["locations"]
                if location["warehouse_id"] == warehouse_id
            ]
            if not item["locations"]:
                continue
        item["similarity"] = round(score * 100, 1)
        matches.append(item)
    return sorted(matches, key=lambda item: item["similarity"], reverse=True)[:10]


def _get_or_create_location(
    db: Session, warehouse_id: int, rack: str, shelf: str, row: str, pallet: str
) -> InventoryLocation:
    location = db.scalar(
        select(InventoryLocation).where(
            InventoryLocation.warehouse_id == warehouse_id,
            InventoryLocation.rack == rack,
            InventoryLocation.shelf == shelf,
            InventoryLocation.row == row,
            InventoryLocation.pallet == pallet,
        )
    )
    if location is None:
        location = InventoryLocation(
            warehouse_id=warehouse_id, rack=rack, shelf=shelf, row=row, pallet=pallet
        )
        db.add(location)
        db.flush()
    return location


def _get_stock(db: Session, product_id: int, location_id: int) -> InventoryStock:
    stock = db.scalar(
        select(InventoryStock).where(
            InventoryStock.product_id == product_id, InventoryStock.location_id == location_id
        )
    )
    if stock is None:
        stock = InventoryStock(product_id=product_id, location_id=location_id, quantity=0)
        db.add(stock)
        db.flush()
    return stock


@app.get("/api/inventory")
def inventory_list(warehouse_id: int | None = None, db: Session = Depends(get_db)):
    query = select(InventoryStock).join(Product).where(Product.active.is_(True)).options(
        selectinload(InventoryStock.product).selectinload(Product.images),
        selectinload(InventoryStock.location).selectinload(InventoryLocation.warehouse),
    )
    if warehouse_id is not None:
        query = query.where(InventoryStock.location.has(warehouse_id=warehouse_id))
    stocks = db.scalars(query.order_by(Product.name)).all()
    result = []
    for stock in stocks:
        product = product_summary(stock.product)
        location = stock.location
        result.append(
            {
                "stock_id": stock.id,
                "product_id": product["id"],
                "code": product["code"],
                "name": product["name"],
                "category": product["category"],
                "image_url": product["image_url"],
                "quantity": stock.quantity,
                "location_id": location.id,
                "min_stock": product["min_stock"],
                "unit": product["unit"],
                "units_per_carton": product["units_per_carton"],
                "warehouse_id": location.warehouse_id,
                "warehouse_code": location.warehouse.code,
                "warehouse_name": location.warehouse.name,
                "rack": location.rack,
                "shelf": location.shelf,
                "row": location.row,
                "pallet": location.pallet,
            }
        )
    return result


@app.get("/api/movements")
def movement_list(
    warehouse_id: int | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    limit: int = Query(default=100, ge=1, le=500),
    db: Session = Depends(get_db),
):
    query = select(StockMovement).options(
        selectinload(StockMovement.product),
        selectinload(StockMovement.employee),
        selectinload(StockMovement.source_location).selectinload(InventoryLocation.warehouse),
        selectinload(StockMovement.destination_location).selectinload(InventoryLocation.warehouse),
    )
    if warehouse_id is not None:
        query = query.where(
            or_(
                StockMovement.source_location.has(warehouse_id=warehouse_id),
                StockMovement.destination_location.has(warehouse_id=warehouse_id),
            )
        )
    if date_from:
        query = query.where(StockMovement.created_at >= datetime.combine(date_from, time.min))
    if date_to:
        query = query.where(
            StockMovement.created_at < datetime.combine(date_to + timedelta(days=1), time.min)
        )
    movements = db.scalars(
        query.order_by(StockMovement.created_at.desc(), StockMovement.id.desc()).limit(limit)
    ).all()
    return [
        {
            "id": movement.id,
            "product_id": movement.product_id,
            "product_code": movement.product.code,
            "product_name": movement.product.name,
            "quantity": movement.quantity,
            "movement_type": movement.movement_type,
            "employee": movement.employee.name,
            "note": movement.note,
            "created_at": movement.created_at,
            "source_location": _location_label(movement.source_location),
            "destination_location": _location_label(movement.destination_location),
        }
        for movement in movements
    ]


def _location_label(location: InventoryLocation | None):
    if location is None:
        return None
    return {
        "warehouse": location.warehouse.code,
        "warehouse_name": location.warehouse.name,
        "rack": location.rack,
        "shelf": location.shelf,
        "row": location.row,
        "pallet": location.pallet,
    }


@app.post("/api/movements", status_code=201)
def create_movement(payload: MovementCreate, db: Session = Depends(get_db)):
    movement_type = payload.movement_type.lower()
    if movement_type not in {"receive", "dispatch", "transfer", "relocate"}:
        raise HTTPException(422, "Movement type must be receive, dispatch, transfer or relocate.")
    product = db.get(Product, payload.product_id)
    if product is None or not product.active:
        raise HTTPException(404, "Item not found.")

    source = db.get(InventoryLocation, payload.source_location_id) if payload.source_location_id else None
    if movement_type in {"dispatch", "transfer", "relocate"} and source is None:
        raise HTTPException(422, "Select a source location for this movement.")
    source_stock = None
    if source:
        source_stock = db.scalar(
            select(InventoryStock).where(
                InventoryStock.product_id == product.id, InventoryStock.location_id == source.id
            )
        )
        if source_stock is None or source_stock.quantity < payload.quantity:
            raise HTTPException(409, "The selected location does not have enough stock.")

    destination = None
    if movement_type in {"receive", "transfer", "relocate"}:
        destination = (
            db.get(InventoryLocation, payload.destination_location_id)
            if payload.destination_location_id
            else None
        )
        destination_warehouse_id = payload.destination_warehouse_id
        if destination and destination_warehouse_id and destination.warehouse_id != destination_warehouse_id:
            raise HTTPException(422, "Destination location does not belong to the selected warehouse.")
        if destination is None:
            if destination_warehouse_id is None:
                destination_warehouse_id = source.warehouse_id if source else None
            if destination_warehouse_id is None or db.get(Warehouse, destination_warehouse_id) is None:
                raise HTTPException(422, "Choose a destination warehouse.")
            destination = _get_or_create_location(
                db,
                destination_warehouse_id,
                payload.rack or "R-01",
                payload.shelf or "S-01",
                payload.row or "01",
                payload.pallet or "P-01",
            )
        if source and destination.id == source.id:
            raise HTTPException(422, "Source and destination locations must be different.")
        same_rack = (
            source is not None
            and source.warehouse_id == destination.warehouse_id
            and source.shelf == destination.shelf
            and source.rack == destination.rack
        )
        if not same_rack:
            used_cartons, product_quantities = _rack_usage(
                db,
                destination.warehouse_id,
                destination.shelf,
                destination.rack,
            )
            current_quantity = product_quantities.get(product.id, 0)
            projected_cartons = (
                used_cartons
                - _carton_count(current_quantity, product.units_per_carton)
                + _carton_count(
                    current_quantity + payload.quantity, product.units_per_carton
                )
            )
            if projected_cartons > RACK_CARTON_CAPACITY:
                raise HTTPException(
                    409,
                    f"Destination rack {destination.rack} in aisle {destination.shelf} "
                    f"would hold {projected_cartons} cartons; the limit is "
                    f"{RACK_CARTON_CAPACITY}. Open Rack capacity for a suggested location.",
                )

    employee = db.scalar(select(User).where(User.name == payload.employee_name.strip()))
    if employee is None:
        employee = User(name=payload.employee_name.strip(), role="employee")
        db.add(employee)
        db.flush()

    if source_stock is not None:
        source_stock.quantity -= payload.quantity
    if destination is not None:
        destination_stock = _get_stock(db, product.id, destination.id)
        destination_stock.quantity += payload.quantity

    movement = StockMovement(
        product_id=product.id,
        source_location_id=source.id if source else None,
        destination_location_id=destination.id if destination else None,
        quantity=payload.quantity,
        movement_type=movement_type,
        employee_id=employee.id,
        note=payload.note,
    )
    db.add(movement)
    db.commit()
    db.refresh(movement)
    return {"id": movement.id, "message": "Stock movement recorded."}


def _analytics_payload(db: Session, warehouse_id: int | None, date_from: date | None, date_to: date | None):
    products = db.scalars(_product_query()).unique().all()
    all_stocks = db.scalars(
        select(InventoryStock).join(Product).where(Product.active.is_(True)).options(
            selectinload(InventoryStock.product),
            selectinload(InventoryStock.location).selectinload(InventoryLocation.warehouse),
        )
    ).all()
    if warehouse_id is not None:
        all_stocks = [stock for stock in all_stocks if stock.location.warehouse_id == warehouse_id]
        selected_ids = {stock.product_id for stock in all_stocks}
        products = [product for product in products if product.id in selected_ids]
    quantities: dict[int, int] = {}
    for stock in all_stocks:
        quantities[stock.product_id] = quantities.get(stock.product_id, 0) + stock.quantity

    warehouses = db.scalars(select(Warehouse).order_by(Warehouse.id)).all()
    warehouse_totals = {}
    for warehouse in warehouses:
        if warehouse_id is not None and warehouse.id != warehouse_id:
            continue
        warehouse_totals[warehouse.code] = sum(
            stock.quantity for stock in all_stocks if stock.location.warehouse_id == warehouse.id
        )
    categories = {}
    for product in products:
        categories[product.category] = categories.get(product.category, 0) + quantities.get(product.id, 0)

    movements_query = select(StockMovement).options(
        selectinload(StockMovement.product),
        selectinload(StockMovement.employee),
        selectinload(StockMovement.source_location).selectinload(InventoryLocation.warehouse),
        selectinload(StockMovement.destination_location).selectinload(InventoryLocation.warehouse),
    )
    if warehouse_id is not None:
        movements_query = movements_query.where(
            or_(
                StockMovement.source_location.has(warehouse_id=warehouse_id),
                StockMovement.destination_location.has(warehouse_id=warehouse_id),
            )
        )
    if date_from:
        movements_query = movements_query.where(
            StockMovement.created_at >= datetime.combine(date_from, time.min)
        )
    if date_to:
        movements_query = movements_query.where(
            StockMovement.created_at < datetime.combine(date_to + timedelta(days=1), time.min)
        )
    movements = db.scalars(
        movements_query.order_by(StockMovement.created_at.desc(), StockMovement.id.desc()).limit(200)
    ).all()
    locations_query = select(InventoryLocation)
    if warehouse_id is not None:
        locations_query = locations_query.where(
            InventoryLocation.warehouse_id == warehouse_id
        )
    all_locations = db.scalars(locations_query).all()
    movement_totals_query = select(
        StockMovement.movement_type, func.coalesce(func.sum(StockMovement.quantity), 0)
    ).group_by(StockMovement.movement_type)
    if warehouse_id is not None:
        movement_totals_query = movement_totals_query.where(
            or_(
                StockMovement.source_location.has(warehouse_id=warehouse_id),
                StockMovement.destination_location.has(warehouse_id=warehouse_id),
            )
        )
    if date_from:
        movement_totals_query = movement_totals_query.where(
            StockMovement.created_at >= datetime.combine(date_from, time.min)
        )
    if date_to:
        movement_totals_query = movement_totals_query.where(
            StockMovement.created_at < datetime.combine(date_to + timedelta(days=1), time.min)
        )
    movement_totals = dict(db.execute(movement_totals_query).all())

    def analytics_product(product: Product) -> dict:
        item = product_summary(product)
        item["quantity"] = quantities.get(product.id, 0)
        if warehouse_id is not None:
            item["locations"] = [
                location for location in item["locations"]
                if location["warehouse_id"] == warehouse_id
            ]
        return item

    low_stock, out_of_stock = [], []
    for product in products:
        quantity = quantities.get(product.id, 0)
        item = analytics_product(product)
        if quantity == 0:
            out_of_stock.append(item)
        elif quantity <= product.min_stock:
            low_stock.append(item)

    return {
        "total_products": len(products),
        "total_quantity": sum(quantities.values()),
        "low_stock_count": len(low_stock),
        "out_of_stock_count": len(out_of_stock),
        "total_racks": len(
            {(location.warehouse_id, location.shelf, location.rack) for location in all_locations}
        ),
        "warehouse_totals": warehouse_totals,
        "category_totals": categories,
        "low_stock": low_stock,
        "out_of_stock": out_of_stock,
        "highest_stock": sorted(
            [analytics_product(product) for product in products],
            key=lambda item: item["quantity"],
            reverse=True,
        )[:8],
        "movements": [
            {
                "id": movement.id,
                "product_id": movement.product_id,
                "product_code": movement.product.code,
                "product_name": movement.product.name,
                "quantity": movement.quantity,
                "movement_type": movement.movement_type,
                "employee": movement.employee.name,
                "note": movement.note,
                "created_at": movement.created_at,
                "source_location": _location_label(movement.source_location),
                "destination_location": _location_label(movement.destination_location),
            }
            for movement in movements
        ],
        "received_quantity": movement_totals.get("receive", 0),
        "dispatched_quantity": movement_totals.get("dispatch", 0),
    }


@app.get("/api/dashboard")
def dashboard(db: Session = Depends(get_db)):
    analytics = _analytics_payload(db, None, None, None)
    warehouses = db.scalars(
        select(Warehouse).options(
            selectinload(Warehouse.locations).selectinload(InventoryLocation.stocks)
        ).order_by(Warehouse.id)
    ).all()
    products = db.scalars(
        _product_query().order_by(Product.created_at.desc(), Product.id.desc()).limit(6)
    ).unique().all()
    return {
        "total_warehouses": len(warehouses),
        **analytics,
        "warehouses": [warehouse_summary(warehouse) for warehouse in warehouses],
        "recent_products": [product_summary(product) for product in products],
        "recent_movements": analytics["movements"][:8],
    }


@app.get("/api/analytics")
def analytics(
    warehouse_id: int | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    db: Session = Depends(get_db),
):
    return _analytics_payload(db, warehouse_id, date_from, date_to)


@app.get("/")
def home():
    return FileResponse(Path(__file__).parent / "static" / "index.html")
