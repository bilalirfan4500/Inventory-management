import random
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from sqlalchemy import select

from .database import Base, SessionLocal, UPLOAD_DIR, engine
from .models import (
    InventoryLocation,
    InventoryStock,
    Product,
    ProductImage,
    StockMovement,
    User,
    Warehouse,
)


WAREHOUSE_DATA = [
    ("WH-01", "Warehouse 01", "Karachi", "Southern distribution hub serving Karachi and nearby regions."),
    ("WH-02", "Warehouse 02", "Lahore", "Central Punjab fulfillment and grocery distribution center."),
    ("WH-03", "Warehouse 03", "Islamabad", "Northern region warehouse for retail and wholesale orders."),
    ("WH-04", "Warehouse 04", "Multan", "South Punjab regional stock and dispatch center."),
]

PRODUCT_DATA = [
    ("Sooper Biscuits", "Biscuits", "EBM", 18, 8),
    ("Oreo Original", "Biscuits", "Oreo", 42, 10),
    ("Pepsi 1.5L", "Beverages", "Pepsi", 26, 12),
    ("Coca-Cola 1.5L", "Beverages", "Coca-Cola", 0, 12),
    ("Lays Masala", "Snacks", "Lays", 7, 10),
    ("Knorr Chicken Noodles", "Instant Food", "Knorr", 54, 15),
    ("Nestle Pure Life Water", "Beverages", "Nestle", 32, 12),
    ("Milkpak UHT 1L", "Dairy", "Nestle", 9, 12),
    ("LU Prince Biscuits", "Biscuits", "LU", 68, 10),
    ("Candyland Choco", "Confectionery", "Candyland", 120, 25),
    ("Tapal Danedar 190g", "Tea & Coffee", "Tapal", 23, 8),
    ("National Ketchup 500g", "Condiments", "National", 14, 8),
    ("Shan Biryani Masala", "Spices", "Shan", 43, 10),
    ("Dalda Cooking Oil 1L", "Cooking Essentials", "Dalda", 6, 12),
    ("Rafhan Custard 300g", "Desserts", "Rafhan", 31, 8),
    ("Milo Chocolate Malt", "Breakfast", "Nestle", 19, 8),
    ("Nescafe Classic 100g", "Tea & Coffee", "Nescafe", 12, 6),
    ("Mitchells Jam 450g", "Spreads", "Mitchells", 38, 8),
    ("Olpers Milk 1L", "Dairy", "Olpers", 0, 12),
    ("Fanta Orange 1.5L", "Beverages", "Fanta", 47, 12),
    ("Sprite Lemon 1.5L", "Beverages", "Sprite", 21, 12),
    ("Kurleez Chatpatta", "Snacks", "Kolson", 83, 15),
    ("Peek Freans Digestive", "Biscuits", "Peek Freans", 5, 10),
    ("Menu Chicken Nuggets", "Frozen Food", "Menu", 28, 8),
    ("Sufi Sunflower Oil 1L", "Cooking Essentials", "Sufi", 17, 10),
    ("National Pickle 400g", "Condiments", "National", 33, 8),
    ("Shezan Mango Juice 1L", "Beverages", "Shezan", 4, 10),
    ("Mehran Vermicelli 150g", "Instant Food", "Mehran", 56, 12),
    ("English Tea 95g", "Tea & Coffee", "English Tea", 15, 8),
    ("Walls Cornetto", "Frozen Food", "Walls", 22, 10),
    ("Colgate Toothpaste 100g", "Personal Care", "Colgate", 64, 10),
    ("Surf Excel 1kg", "Household", "Surf Excel", 11, 8),
]

PALETTE = [
    (30, 95, 160), (213, 78, 64), (43, 141, 103), (205, 143, 43),
    (104, 78, 158), (45, 136, 158), (192, 81, 123), (88, 125, 68),
]


def make_placeholder(name: str, category: str, color: tuple[int, int, int]) -> bytes:
    image = Image.new("RGB", (440, 320), "#f2f5f9")
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((38, 38, 402, 282), radius=24, fill="white", outline="#e1e7ef", width=2)
    draw.rounded_rectangle((63, 64, 377, 154), radius=18, fill=color)
    draw.ellipse((177, 88, 263, 174), fill="#ffffff")
    draw.rounded_rectangle((92, 178, 348, 235), radius=10, fill="#ffffff")
    draw.text((107, 193), name[:28], fill="#18253b")
    draw.text((108, 249), f"DEMO IMAGE  /  {category.upper()}"[:42], fill="#738198")
    buffer = BytesIO()
    image.save(buffer, format="JPEG", quality=88)
    return buffer.getvalue()


def seed_data() -> None:
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        if db.scalar(select(Warehouse.id).limit(1)) is None:
            db.add_all(
                Warehouse(code=code, name=name, location=city, description=description)
                for code, name, city, description in WAREHOUSE_DATA
            )
            db.flush()
            for warehouse in db.scalars(select(Warehouse)).all():
                for rack_index in range(1, 11):
                    for shelf_index in range(1, 5):
                        db.add(
                            InventoryLocation(
                                warehouse_id=warehouse.id,
                                rack=f"R-{rack_index:02d}",
                                shelf=f"S-{shelf_index:02d}",
                                row=f"{(rack_index % 3) + 1:02d}",
                                pallet=f"P-{((rack_index + shelf_index) % 18) + 1:02d}",
                            )
                        )
            db.flush()

        if db.scalar(select(Product.id).limit(1)) is None:
            rng = random.Random(31)
            warehouses = db.scalars(select(Warehouse).order_by(Warehouse.id)).all()
            locations_by_warehouse = {
                warehouse.id: db.scalars(
                    select(InventoryLocation)
                    .where(InventoryLocation.warehouse_id == warehouse.id)
                    .order_by(InventoryLocation.id)
                ).all()
                for warehouse in warehouses
            }
            for index, (name, category, brand, quantity, threshold) in enumerate(PRODUCT_DATA, 1):
                product = Product(
                    code=f"PRD-{index:04d}",
                    name=name,
                    category=category,
                    brand=brand,
                    barcode=f"8964{index:08d}",
                    description=f"{brand} {name} — demo catalog product.",
                    min_stock=threshold,
                    unit="cases",
                )
                db.add(product)
                db.flush()
                image_path = UPLOAD_DIR / f"demo-product-{index:03d}.jpg"
                if not image_path.exists():
                    image_path.write_bytes(make_placeholder(name, category, PALETTE[(index - 1) % len(PALETTE)]))
                db.add(
                    ProductImage(
                        product_id=product.id,
                        path=f"uploads/{image_path.name}",
                        mime_type="image/jpeg",
                    )
                )
                warehouse = warehouses[(index - 1) % len(warehouses)]
                location_list = locations_by_warehouse[warehouse.id]
                location = location_list[(index * 7) % len(location_list)]
                db.add(InventoryStock(product_id=product.id, location_id=location.id, quantity=quantity))
                if index % 7 == 0:
                    second_location = locations_by_warehouse[warehouses[(index + 1) % 4].id][(index * 3) % 40]
                    db.add(
                        InventoryStock(
                            product_id=product.id,
                            location_id=second_location.id,
                            quantity=rng.randint(3, 18),
                        )
                    )
            db.flush()

        if (
            db.scalar(select(User.id).limit(1)) is None
            and db.scalar(
                select(Product.id).where(Product.code.like("PRD-%")).limit(1)
            ) is not None
        ):
            employee = User(name="Muhammad Hamza", role="employee")
            db.add(employee)
            db.flush()
            products = db.scalars(select(Product).limit(8)).all()
            stocks = db.scalars(select(InventoryStock).limit(12)).all()
            for index, stock in enumerate(stocks):
                db.add(
                    StockMovement(
                        product_id=stock.product_id,
                        source_location_id=None if index % 2 == 0 else stock.location_id,
                        destination_location_id=stock.location_id if index % 2 == 0 else None,
                        quantity=(index + 1) * 2,
                        movement_type="receive" if index % 2 == 0 else "dispatch",
                        employee_id=employee.id,
                        note="Sample opening movement",
                    )
                )

        for image, product in db.execute(
            select(ProductImage, Product).join(Product)
        ).all():
            image_path = UPLOAD_DIR / Path(image.path).name
            if image_path.name.startswith("demo-product-") and not image_path.is_file():
                image_path.write_bytes(
                    make_placeholder(
                        product.name,
                        product.category,
                        PALETTE[(product.id - 1) % len(PALETTE)],
                    )
                )
        db.commit()


if __name__ == "__main__":
    seed_data()
    print("Demo inventory data is ready.")
