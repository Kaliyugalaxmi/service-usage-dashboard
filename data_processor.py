"""
Data loading, safe quality checks, and operational analytics for service-usage.json.

This module reads the source JSON file in read-only mode, removes only exact
duplicate rows, preserves original service names (flagging casing conflicts),
preserves negative costs separately from valid spend, and keeps null p95_ms
values as None.
"""

from __future__ import annotations

import datetime
import json
from collections import defaultdict
from pathlib import Path
from typing import Any

# Resolve paths relative to this project directory so the app works from any CWD.
BASE_DIR = Path(__file__).resolve().parent
DEFAULT_DATA_PATH = BASE_DIR / "service-usage.json"


def load_raw_records(data_path: Path = DEFAULT_DATA_PATH) -> list[dict[str, Any]]:
    """Load the raw JSON array from disk without modifying the source file."""
    with data_path.open("r", encoding="utf-8") as file:
        data = json.load(file)
    if not isinstance(data, list):
        raise ValueError("Expected service-usage.json root to be a JSON array.")
    return data


def _record_dedup_key(record: dict[str, Any]) -> tuple[Any, ...]:
    """Build an exact-match tuple of all fields so only identical rows deduplicate."""
    return (
        record.get("date"),
        record.get("service"),
        record.get("region"),
        record.get("requests"),
        record.get("errors"),
        record.get("p95_ms"),
        record.get("cost_usd"),
    )


def _find_casing_conflicts(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """
    Detect service names that differ only by letter casing or whitespace.

    We do NOT merge them; we only report the conflicting variants so callers
    can see them clearly.
    """
    variants_by_key: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    for record in records:
        service = record["service"]
        normalized_key = service.strip().lower()
        variants_by_key[normalized_key][service] += 1

    conflicts: list[dict[str, Any]] = []
    for normalized_key, counts in sorted(variants_by_key.items()):
        if len(counts) > 1:
            conflicts.append(
                {
                    "normalized_key": normalized_key,
                    "variants": sorted(counts.keys()),
                    "record_counts": dict(sorted(counts.items())),
                }
            )
    return conflicts


def _process_records(
    raw_records: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """
    Deduplicate exact matches, sort chronologically, and attach data-quality flags.

    Original values (`service`, `cost_usd`, `p95_ms`) are never overwritten.
    """
    seen_keys: set[tuple[Any, ...]] = set()
    unique_records: list[dict[str, Any]] = []
    exact_duplicates_removed: list[dict[str, Any]] = []

    for row in raw_records:
        key = _record_dedup_key(row)
        if key in seen_keys:
            exact_duplicates_removed.append(
                {"date": row.get("date"), "service": row.get("service")}
            )
            continue
        seen_keys.add(key)
        unique_records.append(dict(row))

    # Count rows that appeared out of chronological order in the source file.
    out_of_order_count = 0
    prev_date = ""
    for row in unique_records:
        if row["date"] < prev_date:
            out_of_order_count += 1
        prev_date = row["date"]

    # Sort deterministically by date, then original service name.
    unique_records.sort(key=lambda r: (r["date"], r["service"]))

    # Identify service casing conflicts across the deduplicated dataset.
    casing_conflicts = _find_casing_conflicts(unique_records)
    conflicting_keys = {c["normalized_key"] for c in casing_conflicts}

    # Find dates where multiple casing variants appear for the same normalized service.
    date_norm_counts: dict[tuple[str, str], set[str]] = defaultdict(set)
    for row in unique_records:
        date_norm_counts[(row["date"], row["service"].strip().lower())].add(
            row["service"]
        )

    # Track quality counts and build flagged output records.
    null_p95_records: list[dict[str, Any]] = []
    negative_cost_records: list[dict[str, Any]] = []
    casing_conflict_records: list[dict[str, Any]] = []
    processed: list[dict[str, Any]] = []

    for row in unique_records:
        flags: list[str] = []
        service = row["service"]
        norm_key = service.strip().lower()
        p95_ms = row["p95_ms"]
        cost_usd = row["cost_usd"]
        requests = row["requests"]
        errors = row["errors"]

        if p95_ms is None:
            flags.append("missing_p95")
            null_p95_records.append({"date": row["date"], "service": service})

        if cost_usd < 0:
            flags.append("negative_cost")
            negative_cost_records.append(
                {"date": row["date"], "service": service, "cost_usd": cost_usd}
            )

        # Flag records involved in a casing conflict on the same date or non-lowercase variant.
        same_day_variants = date_norm_counts[(row["date"], norm_key)]
        if norm_key in conflicting_keys and (
            len(same_day_variants) > 1 or service != norm_key
        ):
            flags.append("service_casing_conflict")
            casing_conflict_records.append({"date": row["date"], "service": service})

        error_rate_pct = round((errors / requests) * 100, 2) if requests > 0 else 0.0

        processed.append(
            {
                "date": row["date"],
                "service": service,
                "region": row["region"],
                "requests": requests,
                "errors": errors,
                "error_rate_pct": error_rate_pct,
                "p95_ms": p95_ms,
                "cost_usd": cost_usd,
                "flags": flags,
            }
        )

    warnings = _build_quality_warnings(
        exact_duplicates_removed=exact_duplicates_removed,
        casing_conflicts=casing_conflicts,
        negative_cost_records=negative_cost_records,
        null_p95_records=null_p95_records,
        out_of_order_count=out_of_order_count,
    )

    quality_report = {
        "raw_record_count": len(raw_records),
        "deduplicated_record_count": len(processed),
        "exact_duplicates_removed_count": len(exact_duplicates_removed),
        "exact_duplicates_removed": exact_duplicates_removed,
        "casing_conflicts": casing_conflicts,
        "casing_conflict_record_count": len(casing_conflict_records),
        "negative_cost_count": len(negative_cost_records),
        "negative_cost_records": negative_cost_records,
        "null_p95_count": len(null_p95_records),
        "null_p95_records": null_p95_records,
        "out_of_order_count": out_of_order_count,
        "warnings": warnings,
    }
    return processed, quality_report


def _build_quality_warnings(
    exact_duplicates_removed: list[dict[str, Any]],
    casing_conflicts: list[dict[str, Any]],
    negative_cost_records: list[dict[str, Any]],
    null_p95_records: list[dict[str, Any]],
    out_of_order_count: int,
) -> list[str]:
    """Generate clear human-readable data-quality warnings for the API response."""
    warnings: list[str] = []

    if exact_duplicates_removed:
        sample = exact_duplicates_removed[0]
        warnings.append(
            f"Removed {len(exact_duplicates_removed)} exact duplicate record(s) "
            f"(e.g., {sample['date']} {sample['service']})."
        )

    for conflict in casing_conflicts:
        variants = ", ".join(conflict["variants"])
        warnings.append(
            f"Service casing conflict preserved without merging: {variants}."
        )

    if negative_cost_records:
        total_neg = round(sum(r["cost_usd"] for r in negative_cost_records), 2)
        warnings.append(
            f"Preserved {len(negative_cost_records)} negative cost record(s) "
            f"(total {total_neg} USD) separately from valid spend."
        )

    if null_p95_records:
        warnings.append(
            f"Kept {len(null_p95_records)} record(s) with null p95_ms as null and "
            f"excluded them from latency averages."
        )

    if out_of_order_count:
        warnings.append(
            f"Sorted {out_of_order_count} out-of-order source record(s) chronologically."
        )

    return warnings


def compute_summary(records: list[dict[str, Any]]) -> dict[str, Any]:
    """Compute operational KPIs for a list of processed records."""
    if not records:
        return {
            "record_count": 0,
            "date_range": None,
            "total_requests": 0,
            "total_errors": 0,
            "weighted_error_rate_pct": 0.0,
            "valid_spend_usd": 0.0,
            "negative_cost_usd": 0.0,
            "negative_cost_count": 0,
            "net_cost_usd": 0.0,
            "avg_p95_ms": None,
            "missing_p95_count": 0,
        }

    total_requests = sum(r["requests"] for r in records)
    total_errors = sum(r["errors"] for r in records)
    weighted_error_rate_pct = (
        round((total_errors / total_requests) * 100, 2) if total_requests > 0 else 0.0
    )

    # Separate positive/zero spend from negative cost entries without altering values.
    valid_spend_usd = round(
        sum(r["cost_usd"] for r in records if r["cost_usd"] >= 0), 2
    )
    negative_costs = [r["cost_usd"] for r in records if r["cost_usd"] < 0]
    negative_cost_usd = round(sum(negative_costs), 2)
    net_cost_usd = round(valid_spend_usd + negative_cost_usd, 2)

    # Keep null p95_ms as None; compute average only over non-null values.
    valid_p95 = [r["p95_ms"] for r in records if r["p95_ms"] is not None]
    avg_p95_ms = round(sum(valid_p95) / len(valid_p95), 2) if valid_p95 else None
    missing_p95_count = len(records) - len(valid_p95)

    dates = [r["date"] for r in records]
    return {
        "record_count": len(records),
        "date_range": {"start": min(dates), "end": max(dates)},
        "total_requests": total_requests,
        "total_errors": total_errors,
        "weighted_error_rate_pct": weighted_error_rate_pct,
        "valid_spend_usd": valid_spend_usd,
        "negative_cost_usd": negative_cost_usd,
        "negative_cost_count": len(negative_costs),
        "net_cost_usd": net_cost_usd,
        "avg_p95_ms": avg_p95_ms,
        "missing_p95_count": missing_p95_count,
    }


def _build_daily_series(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Aggregate records by date for chronological trend tracking."""
    by_date: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for record in records:
        by_date[record["date"]].append(record)

    series: list[dict[str, Any]] = []
    for date_str in sorted(by_date.keys()):
        day_summary = compute_summary(by_date[date_str])
        series.append(
            {
                "date": date_str,
                "requests": day_summary["total_requests"],
                "errors": day_summary["total_errors"],
                "error_rate_pct": day_summary["weighted_error_rate_pct"],
                "valid_spend_usd": day_summary["valid_spend_usd"],
                "negative_cost_usd": day_summary["negative_cost_usd"],
                "avg_p95_ms": day_summary["avg_p95_ms"],
            }
        )
    return series


def _detect_degradation_alerts(
    records: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """
    Compare the last 10 days against the earlier baseline per service
    to highlight sharp error-rate or latency increases.
    """
    by_service: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for record in records:
        by_service[record["service"]].append(record)

    alerts: list[dict[str, Any]] = []
    for service, rows in sorted(by_service.items()):
        if len(rows) < 15:
            continue

        baseline = rows[:-10]
        recent = rows[-10:]

        base_req = sum(r["requests"] for r in baseline)
        base_err = sum(r["errors"] for r in baseline)
        recent_req = sum(r["requests"] for r in recent)
        recent_err = sum(r["errors"] for r in recent)

        base_rate = (base_err / base_req) * 100 if base_req > 0 else 0.0
        recent_rate = (recent_err / recent_req) * 100 if recent_req > 0 else 0.0

        base_p95_vals = [r["p95_ms"] for r in baseline if r["p95_ms"] is not None]
        recent_p95_vals = [r["p95_ms"] for r in recent if r["p95_ms"] is not None]
        base_p95 = sum(base_p95_vals) / len(base_p95_vals) if base_p95_vals else 0.0
        recent_p95 = (
            sum(recent_p95_vals) / len(recent_p95_vals) if recent_p95_vals else 0.0
        )

        # Flag if error rate or p95 latency more than doubled in the recent window.
        rate_ratio = recent_rate / base_rate if base_rate > 0 else 0.0
        p95_ratio = recent_p95 / base_p95 if base_p95 > 0 else 0.0

        if rate_ratio >= 2.0 or p95_ratio >= 2.0:
            peak_day = max(recent, key=lambda r: r["error_rate_pct"])
            alerts.append(
                {
                    "service": service,
                    "baseline_error_rate_pct": round(base_rate, 2),
                    "recent_error_rate_pct": round(recent_rate, 2),
                    "baseline_avg_p95_ms": round(base_p95, 2),
                    "recent_avg_p95_ms": round(recent_p95, 2),
                    "peak_date": peak_day["date"],
                    "peak_error_rate_pct": peak_day["error_rate_pct"],
                    "peak_p95_ms": peak_day["p95_ms"],
                }
            )
    return alerts


def compute_trends(records: list[dict[str, Any]]) -> dict[str, Any]:
    """Compute operational trends, traffic patterns, and summary highlights."""
    if not records:
        return {
            "daily_series": [],
            "degradation_alerts": [],
            "weekday_vs_weekend": None,
            "top_services": {},
            "highlights": [],
        }

    daily_series = _build_daily_series(records)
    degradation_alerts = _detect_degradation_alerts(records)

    # Compare average daily request volume on weekdays vs weekends.
    weekday_reqs: list[int] = []
    weekend_reqs: list[int] = []
    for day in daily_series:
        day_of_week = datetime.date.fromisoformat(day["date"]).weekday()
        if day_of_week < 5:
            weekday_reqs.append(day["requests"])
        else:
            weekend_reqs.append(day["requests"])

    weekday_avg = (
        round(sum(weekday_reqs) / len(weekday_reqs), 2) if weekday_reqs else 0.0
    )
    weekend_avg = (
        round(sum(weekend_reqs) / len(weekend_reqs), 2) if weekend_reqs else 0.0
    )
    weekend_drop_pct = (
        round(((weekday_avg - weekend_avg) / weekday_avg) * 100, 1)
        if weekday_avg > 0 and weekend_reqs
        else 0.0
    )

    weekday_vs_weekend = {
        "weekday_avg_requests": weekday_avg,
        "weekend_avg_requests": weekend_avg,
        "weekend_drop_pct": weekend_drop_pct,
    }

    # Summarize per-service totals to identify top traffic, spend, and error drivers.
    by_service: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for record in records:
        by_service[record["service"]].append(record)

    service_summaries = {
        svc: compute_summary(rows) for svc, rows in by_service.items()
    }
    top_traffic = max(
        service_summaries.items(), key=lambda item: item[1]["total_requests"]
    )
    top_spend = max(
        service_summaries.items(), key=lambda item: item[1]["valid_spend_usd"]
    )
    top_error_rate = max(
        service_summaries.items(), key=lambda item: item[1]["weighted_error_rate_pct"]
    )

    top_services = {
        "highest_traffic": {
            "service": top_traffic[0],
            "total_requests": top_traffic[1]["total_requests"],
        },
        "highest_valid_spend": {
            "service": top_spend[0],
            "valid_spend_usd": top_spend[1]["valid_spend_usd"],
        },
        "highest_error_rate": {
            "service": top_error_rate[0],
            "weighted_error_rate_pct": top_error_rate[1]["weighted_error_rate_pct"],
        },
    }

    highlights: list[dict[str, str]] = []
    for alert in degradation_alerts:
        highlights.append(
            {
                "type": "warning",
                "title": f"Latency & error degradation on {alert['service']}",
                "detail": (
                    f"Recent 10-day error rate rose from {alert['baseline_error_rate_pct']}% "
                    f"to {alert['recent_error_rate_pct']}% (peaking at "
                    f"{alert['peak_error_rate_pct']}% and {alert['peak_p95_ms']} ms p95 on "
                    f"{alert['peak_date']})."
                ),
            }
        )

    if weekday_reqs and weekend_reqs:
        highlights.append(
            {
                "type": "info",
                "title": "Weekday vs. weekend traffic pattern",
                "detail": (
                    f"Average daily requests drop by {weekend_drop_pct}% on weekends "
                    f"({weekend_avg:,.0f} vs {weekday_avg:,.0f} on weekdays)."
                ),
            }
        )

    if len(service_summaries) > 1:
        highlights.append(
            {
                "type": "info",
                "title": "Top traffic and spend service",
                "detail": (
                    f"{top_traffic[0]} leads traffic ({top_traffic[1]['total_requests']:,} "
                    f"requests); {top_spend[0]} leads valid spend "
                    f"(${top_spend[1]['valid_spend_usd']:,.2f})."
                ),
            }
        )

    return {
        "daily_series": daily_series,
        "degradation_alerts": degradation_alerts,
        "weekday_vs_weekend": weekday_vs_weekend,
        "top_services": top_services,
        "highlights": highlights,
    }


def get_services(data_path: Path = DEFAULT_DATA_PATH) -> dict[str, Any]:
    """Return preserved unique service names and any detected casing conflicts."""
    raw_records = load_raw_records(data_path)
    processed, quality = _process_records(raw_records)
    services = sorted({r["service"] for r in processed}, key=lambda s: (s.lower(), s))
    return {
        "services": services,
        "casing_conflicts": quality["casing_conflicts"],
    }


def get_usage_dashboard_data(
    service: str | None = None,
    data_path: Path = DEFAULT_DATA_PATH,
) -> dict[str, Any]:
    """
    Load dataset, apply safe processing, optionally filter by exact service name,
    and return records, KPI summary, operational trends, and data-quality info.
    """
    raw_records = load_raw_records(data_path)
    processed, quality = _process_records(raw_records)

    # Exact-match filtering preserves distinct casing variants without merging them.
    active_filter = service if service and service != "all" else None
    if active_filter is not None:
        filtered_records = [r for r in processed if r["service"] == active_filter]
    else:
        filtered_records = processed

    return {
        "service_filter": active_filter,
        "summary": compute_summary(filtered_records),
        "trends": compute_trends(filtered_records),
        "data_quality": quality,
        "records": filtered_records,
    }
