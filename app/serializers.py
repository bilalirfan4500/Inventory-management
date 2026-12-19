from .models import InventoryStock, Product, Warehouse


def warehouse_summary(warehouse: Warehouse) -> dict:
    stocks = [
        stock for location in warehouse.locations for stock in location.stocks
        if stock.product.active
    ]
    return {
        "id": warehouse.id,
        "code": warehouse.code,
        "name": warehouse.name,
        "location": warehouse.location,
        "description": warehouse.description,
        "total_racks": len({(location.shelf, location.rack) for location in warehouse.locations}),
        "total_products": len({stock.product_id for stock in stocks}),
        "total_quantity": sum(stock.quantity for stock in stocks),
    }


def product_summary(product: Product) -> dict:
    image = next((item.path for item in product.images if item.is_primary), None)
    stock_total = sum(stock.quantity for stock in product.stocks)
    locations = []
    for stock in product.stocks:
        location = stock.location
        locations.append(
            {
                "stock_id": stock.id,
                "location_id": location.id,
                "warehouse_id": location.warehouse_id,
                "warehouse_code": location.warehouse.code,
                "warehouse_name": location.warehouse.name,
                "warehouse_location": location.warehouse.location,
                "rack": location.rack,
                "shelf": location.shelf,
                "row": location.row,
                "pallet": location.pallet,
                "quantity": stock.quantity,
            }
        )
    return {
        "id": product.id,
        "code": product.code,
        "name": product.name,
        "category": product.category,
        "brand": product.brand,
        "barcode": product.barcode,
        "description": product.description,
        "min_stock": product.min_stock,
        "unit": product.unit,
        "units_per_carton": product.units_per_carton,
        "quantity": stock_total,
        "image_url": f"/{image}" if image else None,
        "created_at": product.created_at,
        "locations": locations,
    }
