# Stockroom — Warehouse Inventory

A responsive, employee-managed inventory dashboard backed entirely by Python, FastAPI, SQLAlchemy and SQLite. The dashboard, search, product forms, stock movements and analytics are served by FastAPI; the browser frontend is a static presentation layer with no separate JavaScript backend.

## Features

- Four seeded warehouses, 32 grocery and household products, 10 racks per warehouse, demo product images and movement history.
- Product catalog and image uploads, with optional on-device OCR to fill item code, name and quantity from a label photo; warehouse, aisle and rack stay user-selected.
- Rack-capacity dashboard that converts each item's units into cartons, with 4 cartons per rack, 10 racks per aisle, overflow recommendations and guided stock transfers.
- Quantity records tied to individual warehouse/rack/shelf/row/pallet locations.
- Name/ID/barcode search and a working local image matcher using color histograms plus a difference hash. It does not claim to run a trained AI model.
- Receive, dispatch, transfer and relocate stock with persisted employee-attributed movement history.
- Warehouse, stock-health, category, movement and inventory analytics with warehouse/date filters.
- Product archive (movement history is retained), product edits, warehouse create/edit, and CSV export.

## Run locally

Python 3.10 or newer is recommended.

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m app.seed
python -m uvicorn app.main:app --reload
```

Open [http://127.0.0.1:8000](http://127.0.0.1:8000) for the application and [http://127.0.0.1:8000/docs](http://127.0.0.1:8000/docs) for the API. Database tables are initialized on startup, and demo data is seeded idempotently if the database is empty. The standalone seed command can also be run again safely.

The default SQLite database and uploaded images are stored in `data/`. The app loads `DATABASE_URL` from a root `.env` file when present (or from the process environment). Copy `.env.example` to `.env` and replace the example value with your database URL to use another SQLAlchemy-supported database, such as a Supabase PostgreSQL connection string. Keep `.env` private and do not commit database credentials. Set `INVENTORY_DATA_DIR` to change the SQLite and upload data directory.

## Deploy to Vercel

Vercel detects the FastAPI application in `app/main.py` automatically. Before deploying, connect a persistent PostgreSQL database (for example, Neon) and set the Vercel project environment variable `DATABASE_URL` to its connection string. PostgreSQL URLs beginning with `postgres://` or `postgresql://` are supported; the included Psycopg driver is used automatically. The application initializes its tables and demo data when it starts, so use an empty database for a fresh demo deployment.

Import this repository into Vercel and deploy it with the Python framework preset. Vercel's filesystem is temporary: the app uses `/tmp/inventory-data` there for runtime files, but uploaded product images are not durable and may disappear when a function instance is replaced. Use persistent object storage such as Vercel Blob before relying on image uploads in production. Do not use the local SQLite database for a Vercel deployment.

## Image matching and optional model integrations

The included image lookup is functional immediately and runs locally without downloading model weights. Similarity scores are approximate visual matches based on image color and coarse shape; use the product-name/ID search when image matches are ambiguous. Product images are kept in `data/uploads/`.

Item-label OCR runs in the browser using locally served Tesseract.js and English model files. The label photo is not sent to an OCR service; it is uploaded to this app only when the item is saved as its catalog image. OCR fills labeled `Code`, `Name`, `Quantity` and `Units per carton` fields for review before saving.

YOLO/Ultralytics detection and CLIP/OpenCLIP embeddings are **not configured or enabled**. They would require installing their separate PyTorch/model dependencies, selecting model weights, and explicitly integrating inference into the matching pipeline. No model is downloaded or represented as active by this starter application.

## API overview

- `GET/POST /api/warehouses`; `PUT /api/warehouses/{id}`
- `GET/POST /api/products`; `GET/PUT/DELETE /api/products/{id}`
- `POST /api/search/image`; `GET /api/inventory`
- `GET/POST /api/movements`
- `GET /api/dashboard`; `GET /api/analytics`
- `GET /api/health`

Product creation accepts multipart form data (including an optional image). Movement and edit endpoints accept JSON. The generated OpenAPI documentation at `/docs` lists request fields and response shapes.

## Notes

- This is a local-development starter, not a production-hardened multi-user deployment. Add authentication/authorization, database migrations, backup and deployment controls before using it with operational data.
- Product archive hides a SKU from active inventory while preserving its historical stock and movement records.
