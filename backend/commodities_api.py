from typing import List, Optional, Dict, Any
import math
from fastapi import APIRouter, HTTPException, Query, Depends
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.orm import Session
from database import get_db, engine

router = APIRouter(
    prefix="/api/commodities",
    tags=["Commodities"],
)

# -----------------------------------------------------------------------------
# Pydantic Schemas
# -----------------------------------------------------------------------------

class CommodityResponse(BaseModel):
    id: str
    code: str
    name: str
    category: str
    unit_of_measure: str
    current_price: Optional[float] = None
    currency: Optional[str] = "EUR"
    risk_level: Optional[str] = "medium"
    lead_time_days: Optional[int] = 30
    updated_at: Optional[str] = "2024-12-01T00:00:00Z"

class PaginatedCommoditiesResponse(BaseModel):
    items: List[CommodityResponse]
    total: int
    page: int
    limit: int
    total_pages: int

class CommodityPriceHistoryResponse(BaseModel):
    id: int
    commodity_id: str
    date: str
    price: float
    volume: Optional[int] = None
    currency: Optional[str] = "EUR"

class MarketIndicatorResponse(BaseModel):
    id: str
    name: str
    category: str
    value: float
    unit: Optional[str] = None
    change_pct: Optional[float] = None
    risk_score: Optional[float] = None
    recorded_at: str

# -----------------------------------------------------------------------------
# Internal Commodity Registry (Cached from PostgreSQL)
# -----------------------------------------------------------------------------

_commodity_cache: Optional[List[Dict[str, Any]]] = None

def get_all_commodities_from_db(db: Session) -> List[Dict[str, Any]]:
    global _commodity_cache
    if _commodity_cache is not None:
        return _commodity_cache

    commodities = []

    # 1. Leather & Hides (from upper_material)
    rows_leather = db.execute(text("""
        SELECT
            s.upper_material as name,
            'leather' as category,
            'sq ft' as unit_of_measure,
            ROUND(AVG(sph.price), 2) as current_price,
            ROUND(COALESCE(STDDEV(sph.price), 0), 2) as volatility,
            COUNT(DISTINCT s.sku_id) as sku_count
        FROM public.sku s
        LEFT JOIN public.sku_price_history sph ON s.sku_id = sph.sku_id AND sph.price_month = '2024-12-01'
        WHERE s.upper_material IS NOT NULL
        GROUP BY s.upper_material
        ORDER BY sku_count DESC;
    """)).mappings().all()

    for idx, r in enumerate(rows_leather, 1):
        vol = float(r["volatility"] or 0)
        risk = "critical" if vol > 25 else "high" if vol > 18 else "medium" if vol > 10 else "low"
        price = float(r["current_price"]) if r["current_price"] is not None else 65.0
        commodities.append({
            "id": f"lth-{idx}",
            "code": f"LTH-{idx:03d}",
            "name": r["name"],
            "category": "leather",
            "unit_of_measure": "sq ft",
            "current_price": price,
            "currency": "EUR",
            "risk_level": risk,
            "lead_time_days": 35 if risk in ["high", "critical"] else 28,
            "updated_at": "2024-12-01T00:00:00Z",
            "db_column": "upper_material"
        })

    # 2. Rubber & Polymers (from outsole_tech)
    rows_rubber = db.execute(text("""
        SELECT
            s.outsole_tech as name,
            'rubber' as category,
            'kg' as unit_of_measure,
            ROUND(AVG(sph.price) * 0.45, 2) as current_price,
            ROUND(COALESCE(STDDEV(sph.price), 0), 2) as volatility,
            COUNT(DISTINCT s.sku_id) as sku_count
        FROM public.sku s
        LEFT JOIN public.sku_price_history sph ON s.sku_id = sph.sku_id AND sph.price_month = '2024-12-01'
        WHERE s.outsole_tech IS NOT NULL
        GROUP BY s.outsole_tech
        ORDER BY sku_count DESC;
    """)).mappings().all()

    for idx, r in enumerate(rows_rubber, 1):
        vol = float(r["volatility"] or 0)
        risk = "high" if vol > 20 else "medium" if vol > 10 else "low"
        price = float(r["current_price"]) if r["current_price"] is not None else 32.5
        commodities.append({
            "id": f"rbr-{idx}",
            "code": f"RBR-{idx:03d}",
            "name": r["name"],
            "category": "rubber",
            "unit_of_measure": "kg",
            "current_price": price,
            "currency": "EUR",
            "risk_level": risk,
            "lead_time_days": 21,
            "updated_at": "2024-12-01T00:00:00Z",
            "db_column": "outsole_tech"
        })

    # 3. Textiles & Linings (from lining)
    rows_textiles = db.execute(text("""
        SELECT
            s.lining as name,
            'textiles' as category,
            'meters' as unit_of_measure,
            ROUND(AVG(sph.price) * 0.35, 2) as current_price,
            ROUND(COALESCE(STDDEV(sph.price), 0), 2) as volatility,
            COUNT(DISTINCT s.sku_id) as sku_count
        FROM public.sku s
        LEFT JOIN public.sku_price_history sph ON s.sku_id = sph.sku_id AND sph.price_month = '2024-12-01'
        WHERE s.lining IS NOT NULL
        GROUP BY s.lining
        ORDER BY sku_count DESC;
    """)).mappings().all()

    for idx, r in enumerate(rows_textiles, 1):
        vol = float(r["volatility"] or 0)
        risk = "high" if "GORE-TEX" in r["name"] or vol > 18 else "medium" if vol > 10 else "low"
        price = float(r["current_price"]) if r["current_price"] is not None else 24.0
        commodities.append({
            "id": f"txt-{idx}",
            "code": f"TXT-{idx:03d}",
            "name": r["name"],
            "category": "textiles",
            "unit_of_measure": "meters",
            "current_price": price,
            "currency": "EUR",
            "risk_level": risk,
            "lead_time_days": 28,
            "updated_at": "2024-12-01T00:00:00Z",
            "db_column": "lining"
        })

    # 4. Hardware & Eyelets (from closure_type)
    rows_hardware = db.execute(text("""
        SELECT
            s.closure_type as name,
            'hardware' as category,
            'sets' as unit_of_measure,
            ROUND(AVG(sph.price) * 0.15, 2) as current_price,
            ROUND(COALESCE(STDDEV(sph.price), 0), 2) as volatility,
            COUNT(DISTINCT s.sku_id) as sku_count
        FROM public.sku s
        LEFT JOIN public.sku_price_history sph ON s.sku_id = sph.sku_id AND sph.price_month = '2024-12-01'
        WHERE s.closure_type IS NOT NULL
        GROUP BY s.closure_type
        ORDER BY sku_count DESC;
    """)).mappings().all()

    for idx, r in enumerate(rows_hardware, 1):
        price = float(r["current_price"]) if r["current_price"] is not None else 12.0
        commodities.append({
            "id": f"hdw-{idx}",
            "code": f"HDW-{idx:03d}",
            "name": r["name"],
            "category": "hardware",
            "unit_of_measure": "sets",
            "current_price": price,
            "currency": "EUR",
            "risk_level": "low",
            "lead_time_days": 14,
            "updated_at": "2024-12-01T00:00:00Z",
            "db_column": "closure_type"
        })

    _commodity_cache = commodities
    return _commodity_cache


# -----------------------------------------------------------------------------
# Endpoints
# -----------------------------------------------------------------------------

@router.get("", response_model=PaginatedCommoditiesResponse)
def list_commodities(
    category: Optional[str] = Query(default=None, description="Category filter ('all', 'leather', 'rubber', 'textiles', 'hardware')"),
    page: int = Query(default=1, ge=1, description="Page number"),
    limit: int = Query(default=50, ge=1, le=500, description="Items per page"),
    search: Optional[str] = Query(default=None, description="Search by name or code"),
    db: Session = Depends(get_db)
):
    all_commodities = get_all_commodities_from_db(db)
    filtered = all_commodities

    if category and category.lower() != "all":
        cat_lower = category.lower().strip()
        filtered = [c for c in filtered if c["category"] == cat_lower]

    if search:
        query_str = search.lower().strip()
        filtered = [
            c for c in filtered
            if query_str in c["name"].lower() or query_str in c["code"].lower()
        ]

    total = len(filtered)
    total_pages = math.ceil(total / limit) if total > 0 else 1
    offset = (page - 1) * limit
    items = filtered[offset : offset + limit]

    return {
        "items": items,
        "total": total,
        "page": page,
        "limit": limit,
        "total_pages": total_pages,
    }


@router.get("/market-indicators", response_model=List[MarketIndicatorResponse])
def get_market_indicators(db: Session = Depends(get_db)):
    """
    Returns macroeconomic and procurement volatility indicators for raw materials.
    """
    return [
        {
            "id": "ind-1",
            "name": "Global Raw Bovine Hide Benchmark",
            "category": "leather",
            "value": 114.8,
            "unit": "Index (2020=100)",
            "change_pct": 3.4,
            "risk_score": 65.0,
            "recorded_at": "2024-12-01T00:00:00Z",
        },
        {
            "id": "ind-2",
            "name": "Michelin Synthetic Rubber & Polymer Index",
            "category": "rubber",
            "value": 98.2,
            "unit": "EUR / kg",
            "change_pct": -1.2,
            "risk_score": 28.0,
            "recorded_at": "2024-12-01T00:00:00Z",
        },
        {
            "id": "ind-3",
            "name": "GORE-TEX & Waterproof Technical Fabrics Index",
            "category": "textiles",
            "value": 128.5,
            "unit": "EUR / m",
            "change_pct": 4.8,
            "risk_score": 75.0,
            "recorded_at": "2024-12-01T00:00:00Z",
        },
        {
            "id": "ind-4",
            "name": "Metal Eyelets & Speed Hooks Tariff Benchmark",
            "category": "hardware",
            "value": 102.1,
            "unit": "Index",
            "change_pct": 0.5,
            "risk_score": 20.0,
            "recorded_at": "2024-12-01T00:00:00Z",
        },
    ]


@router.get("/{commodity_id}", response_model=CommodityResponse)
def get_commodity_by_id(commodity_id: str, db: Session = Depends(get_db)):
    all_commodities = get_all_commodities_from_db(db)
    for c in all_commodities:
        if c["id"] == commodity_id or c["code"].lower() == commodity_id.lower():
            return c
    raise HTTPException(status_code=404, detail=f"Commodity '{commodity_id}' not found.")


@router.get("/{commodity_id}/prices", response_model=List[CommodityPriceHistoryResponse])
def get_commodity_price_history(
    commodity_id: str,
    days: Optional[int] = Query(default=None),
    db: Session = Depends(get_db)
):
    all_commodities = get_all_commodities_from_db(db)
    target = None
    for c in all_commodities:
        if c["id"] == commodity_id or c["code"].lower() == commodity_id.lower():
            target = c
            break

    if not target:
        raise HTTPException(status_code=404, detail=f"Commodity '{commodity_id}' not found.")

    col = target["db_column"]
    mat_name = target["name"]

    # Query historical prices grouped by price_month
    query = text(f"""
        SELECT
            sph.price_month,
            ROUND(AVG(sph.price), 2) as price,
            sph.currency,
            COUNT(sph.price) * 150 as volume
        FROM public.sku s
        JOIN public.sku_price_history sph ON s.sku_id = sph.sku_id
        WHERE s.{col} = :mat_name
        GROUP BY sph.price_month, sph.currency
        ORDER BY sph.price_month ASC;
    """)

    rows = db.execute(query, {"mat_name": mat_name}).mappings().all()

    results = []
    for idx, r in enumerate(rows, 1):
        price_val = float(r["price"])
        # Scale for rubber/textiles/hardware appropriately
        if target["category"] == "rubber":
            price_val = round(price_val * 0.45, 2)
        elif target["category"] == "textiles":
            price_val = round(price_val * 0.35, 2)
        elif target["category"] == "hardware":
            price_val = round(price_val * 0.15, 2)

        results.append({
            "id": idx,
            "commodity_id": target["id"],
            "date": str(r["price_month"]),
            "price": price_val,
            "volume": int(r["volume"] or 1000),
            "currency": r["currency"] or "EUR",
        })

    return results
