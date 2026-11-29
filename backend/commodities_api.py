"""
ECCO Procurement Intelligence — Commodities & Market Indicators API

Backed directly by the PostgreSQL `synthetic` schema:
  - `synthetic.dim_commodity` (13 commodity indices)
  - `synthetic.fact_commodity_monthly` (81 monthly observations, 2020-01 to 2026-09)
  - `synthetic.fact_fx_monthly` (USD->EUR conversion via units_per_eur)
  - `synthetic.bridge_material_commodity` (material exposure links)
"""

import math
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.orm import Session

from database import get_db
from synthetic_models import SYNTHETIC_SCHEMA

router = APIRouter(
    prefix="/api/commodities",
    tags=["Commodities"],
)


class CommodityResponse(BaseModel):
    id: str
    code: str
    name: str
    category: str
    unit_of_measure: str
    current_price: Optional[float] = None
    price_usd: Optional[float] = None
    currency: Optional[str] = "EUR"
    risk_level: Optional[str] = "medium"
    lead_time_days: Optional[int] = 30
    exposed_skus: Optional[int] = 0
    source_label: Optional[str] = None
    updated_at: Optional[str] = None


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
    price_usd: Optional[float] = None
    volume: Optional[int] = None
    currency: Optional[str] = "EUR"
    publication_status: Optional[str] = "Published"


class MarketIndicatorResponse(BaseModel):
    id: str
    name: str
    category: str
    value: float
    unit: Optional[str] = None
    change_pct: Optional[float] = None
    risk_score: Optional[float] = None
    recorded_at: str


COMMODITY_CATEGORY_MAP: Dict[str, str] = {
    "Adipic Acid": "polymers",
    "Benzene": "polymers",
    "Methanol": "polymers",
    "Polyamide": "polymers",
    "Polyester": "polymers",
    "Coal": "energy",
    "Crude Oil": "energy",
    "Natural Gas": "energy",
    "Cotton": "textiles",
    "Wool": "textiles",
    "Rubber": "rubber",
    "Copper + Zinc": "hardware",
    "Paper": "hardware",
}


def _safe_float(val: Any) -> Optional[float]:
    if val is None:
        return None
    try:
        num = float(val)
        return num if math.isfinite(num) else None
    except (TypeError, ValueError):
        return None


def _fetch_commodities_from_db(db: Session) -> List[Dict[str, Any]]:
    rows = db.execute(
        text(f"""
            WITH latest_pub AS (
                SELECT DISTINCT ON (fc.commodity_id)
                    fc.commodity_id,
                    fc.month AS latest_month,
                    fc.index_price::float AS latest_usd,
                    fc.index_unit,
                    COALESCE(fx.units_per_eur, 1.15)::float AS usd_per_eur
                FROM "{SYNTHETIC_SCHEMA}".fact_commodity_monthly fc
                LEFT JOIN "{SYNTHETIC_SCHEMA}".fact_fx_monthly fx
                    ON fc.month = fx.month
                    AND fx.from_currency = 'EUR'
                    AND fx.to_currency = 'USD'
                WHERE fc.index_price IS NOT NULL
                ORDER BY fc.commodity_id, fc.month DESC
            ),
            stats AS (
                SELECT
                    commodity_id,
                    AVG(index_price)::float AS mean_usd,
                    COALESCE(STDDEV(index_price), 0)::float AS std_usd
                FROM "{SYNTHETIC_SCHEMA}".fact_commodity_monthly
                WHERE index_price IS NOT NULL
                GROUP BY commodity_id
            ),
            exp AS (
                SELECT
                    bmc.commodity_id,
                    COUNT(DISTINCT bmc.material_id)::int AS exposed_skus,
                    ROUND(AVG(bvm.lead_time_days))::int AS avg_lead_days
                FROM "{SYNTHETIC_SCHEMA}".bridge_material_commodity bmc
                LEFT JOIN "{SYNTHETIC_SCHEMA}".bridge_vendor_material bvm
                    ON bmc.material_id = bvm.material_id
                GROUP BY bmc.commodity_id
            )
            SELECT
                c.commodity_id,
                c.commodity_name,
                c.index_unit,
                c.source_label,
                lp.latest_month,
                lp.latest_usd,
                lp.usd_per_eur,
                st.mean_usd,
                st.std_usd,
                COALESCE(exp.exposed_skus, 0) AS exposed_skus,
                COALESCE(exp.avg_lead_days, 30) AS avg_lead_days
            FROM "{SYNTHETIC_SCHEMA}".dim_commodity c
            LEFT JOIN latest_pub lp ON c.commodity_id = lp.commodity_id
            LEFT JOIN stats st ON c.commodity_id = st.commodity_id
            LEFT JOIN exp ON c.commodity_id = exp.commodity_id
            ORDER BY c.commodity_id ASC
        """)
    ).mappings().all()

    items: List[Dict[str, Any]] = []
    for r in rows:
        name = r["commodity_name"]
        cat = COMMODITY_CATEGORY_MAP.get(name, "polymers")
        mean_usd = _safe_float(r["mean_usd"]) or 1.0
        std_usd = _safe_float(r["std_usd"]) or 0.0
        cv_pct = (std_usd / mean_usd) * 100.0 if mean_usd > 0 else 0.0

        risk = (
            "critical" if cv_pct >= 28.0
            else "high" if cv_pct >= 20.0
            else "medium" if cv_pct >= 12.0
            else "low"
        )

        latest_usd = _safe_float(r["latest_usd"])
        usd_per_eur = _safe_float(r["usd_per_eur"]) or 1.15
        latest_eur = round(latest_usd / usd_per_eur, 2) if latest_usd is not None else None
        latest_month_str = str(r["latest_month"]) if r["latest_month"] else "2026-09-01"

        items.append({
            "id": r["commodity_id"],
            "code": r["commodity_id"],
            "name": name,
            "category": cat,
            "unit_of_measure": r["index_unit"],
            "current_price": latest_eur,
            "price_usd": round(latest_usd, 2) if latest_usd is not None else None,
            "currency": "EUR",
            "risk_level": risk,
            "lead_time_days": int(r["avg_lead_days"] or 30),
            "exposed_skus": int(r["exposed_skus"] or 0),
            "source_label": r["source_label"],
            "updated_at": f"{latest_month_str}T00:00:00Z",
        })

    return items


@router.get("", response_model=PaginatedCommoditiesResponse)
def list_commodities(
    category: Optional[str] = Query(
        default=None,
        description="Category filter ('all', 'polymers', 'energy', 'textiles', 'rubber', 'hardware')",
    ),
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=50, ge=1, le=500),
    search: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
):
    filtered = _fetch_commodities_from_db(db)

    if category and category.lower() != "all":
        cat_lower = category.lower().strip()
        # Accept legacy 'leather' alias cleanly by mapping to energy/feedstock & polymers or exact match
        if cat_lower == "leather":
            filtered = [c for c in filtered if c["category"] in ("energy", "textiles")]
        else:
            filtered = [c for c in filtered if c["category"] == cat_lower]

    if search:
        q = search.lower().strip()
        filtered = [
            c for c in filtered
            if q in c["name"].lower() or q in c["code"].lower() or q in c["category"].lower()
        ]

    total = len(filtered)
    total_pages = math.ceil(total / limit) if total > 0 else 1
    offset = (page - 1) * limit
    return {
        "items": filtered[offset: offset + limit],
        "total": total,
        "page": page,
        "limit": limit,
        "total_pages": total_pages,
    }


@router.get("/market-indicators", response_model=List[MarketIndicatorResponse])
def get_market_indicators(db: Session = Depends(get_db)):
    """
    Computes market benchmark indicators and MoM % change dynamically from
    PostgreSQL `synthetic.fact_commodity_monthly`.
    """
    rows = db.execute(
        text(f"""
            WITH ranked AS (
                SELECT
                    c.commodity_id,
                    c.commodity_name,
                    c.index_unit,
                    fc.month,
                    fc.index_price::float AS price_usd,
                    ROW_NUMBER() OVER (PARTITION BY c.commodity_id ORDER BY fc.month DESC) AS rn
                FROM "{SYNTHETIC_SCHEMA}".dim_commodity c
                JOIN "{SYNTHETIC_SCHEMA}".fact_commodity_monthly fc
                    ON c.commodity_id = fc.commodity_id
                WHERE fc.index_price IS NOT NULL
            ),
            vol AS (
                SELECT
                    commodity_id,
                    (COALESCE(STDDEV(index_price), 0) / NULLIF(AVG(index_price), 0) * 100.0)::float AS cv_pct
                FROM "{SYNTHETIC_SCHEMA}".fact_commodity_monthly
                WHERE index_price IS NOT NULL
                GROUP BY commodity_id
            )
            SELECT
                curr.commodity_id,
                curr.commodity_name,
                curr.index_unit,
                curr.month,
                curr.price_usd AS latest_price,
                prev.price_usd AS prev_price,
                COALESCE(vol.cv_pct, 15.0) AS cv_pct
            FROM ranked curr
            LEFT JOIN ranked prev
                ON curr.commodity_id = prev.commodity_id AND prev.rn = 2
            LEFT JOIN vol ON curr.commodity_id = vol.commodity_id
            WHERE curr.rn = 1
            ORDER BY cv_pct DESC
            LIMIT 6
        """)
    ).mappings().all()

    indicators: List[Dict[str, Any]] = []
    for idx, r in enumerate(rows, 1):
        latest = _safe_float(r["latest_price"]) or 0.0
        prev = _safe_float(r["prev_price"])
        change_pct = round(((latest - prev) / prev) * 100.0, 2) if (prev and prev > 0) else 0.0
        cv_pct = _safe_float(r["cv_pct"]) or 0.0
        risk_score = round(min(99.0, max(10.0, cv_pct * 2.5)), 1)

        indicators.append({
            "id": r["commodity_id"],
            "name": f"{r['commodity_name']} Benchmark Index",
            "category": COMMODITY_CATEGORY_MAP.get(r["commodity_name"], "polymers"),
            "value": round(latest, 2),
            "unit": r["index_unit"],
            "change_pct": change_pct,
            "risk_score": risk_score,
            "recorded_at": f"{r['month']}T00:00:00Z",
        })

    return indicators


@router.get("/{commodity_id}", response_model=CommodityResponse)
def get_commodity_by_id(commodity_id: str, db: Session = Depends(get_db)):
    for c in _fetch_commodities_from_db(db):
        if c["id"].lower() == commodity_id.lower() or c["code"].lower() == commodity_id.lower():
            return c
    raise HTTPException(status_code=404, detail=f"Commodity '{commodity_id}' not found.")


@router.get("/{commodity_id}/prices", response_model=List[CommodityPriceHistoryResponse])
def get_commodity_price_history(
    commodity_id: str,
    days: Optional[int] = Query(default=None),
    db: Session = Depends(get_db),
):
    exists = db.execute(
        text(f'SELECT commodity_id FROM "{SYNTHETIC_SCHEMA}".dim_commodity WHERE LOWER(commodity_id) = LOWER(:cid)'),
        {"cid": commodity_id},
    ).scalar_one_or_none()
    if not exists:
        raise HTTPException(status_code=404, detail=f"Commodity '{commodity_id}' not found.")

    rows = db.execute(
        text(f"""
            SELECT
                fc.commodity_id,
                to_char(fc.month, 'YYYY-MM-DD') AS date,
                fc.index_price::float AS price_usd,
                fc.publication_status,
                COALESCE(fx.units_per_eur, 1.15)::float AS usd_per_eur,
                COALESCE(vol.po_qty, 0)::int AS po_volume
            FROM "{SYNTHETIC_SCHEMA}".fact_commodity_monthly fc
            LEFT JOIN "{SYNTHETIC_SCHEMA}".fact_fx_monthly fx
                ON fc.month = fx.month
                AND fx.from_currency = 'EUR'
                AND fx.to_currency = 'USD'
            LEFT JOIN (
                SELECT
                    bmc.commodity_id,
                    f.month,
                    ROUND(SUM(COALESCE(f.po_qty, 0) * bmc.exposure_weight)) AS po_qty
                FROM "{SYNTHETIC_SCHEMA}".fact_procurement_monthly f
                JOIN "{SYNTHETIC_SCHEMA}".bridge_material_commodity bmc
                    ON f.material_id = bmc.material_id
                GROUP BY bmc.commodity_id, f.month
            ) vol ON fc.commodity_id = vol.commodity_id AND fc.month = vol.month
            WHERE fc.commodity_id = :cid
              AND fc.index_price IS NOT NULL
            ORDER BY fc.month ASC
        """),
        {"cid": exists},
    ).mappings().all()

    results = []
    for idx, r in enumerate(rows, 1):
        usd = _safe_float(r["price_usd"])
        rate = _safe_float(r["usd_per_eur"]) or 1.15
        if usd is None:
            continue
        results.append({
            "id": idx,
            "commodity_id": r["commodity_id"],
            "date": r["date"],
            "price": round(usd / rate, 2),
            "price_usd": round(usd, 2),
            "volume": int(r["po_volume"] or 0),
            "currency": "EUR",
            "publication_status": r["publication_status"],
        })

    return results
