"""Unit tests for data_processor.py."""

import hashlib
import unittest

from data_processor import (
    DEFAULT_DATA_PATH,
    compute_summary,
    get_services,
    get_usage_dashboard_data,
)


class TestDataProcessor(unittest.TestCase):
    """Verify safe handling of dataset quality issues, metrics, and trends."""

    def test_exact_duplicates_only_are_removed_and_json_unchanged(self) -> None:
        before_hash = hashlib.sha256(DEFAULT_DATA_PATH.read_bytes()).hexdigest()

        result = get_usage_dashboard_data()
        quality = result["data_quality"]
        records = result["records"]

        self.assertEqual(quality["raw_record_count"], 241)
        self.assertEqual(quality["deduplicated_record_count"], 240)
        self.assertEqual(quality["exact_duplicates_removed_count"], 1)
        self.assertEqual(len(records), 240)

        # Confirm 2026-10-12 payments-api appears only once after deduplication.
        oct12_payments = [
            r
            for r in records
            if r["date"] == "2026-10-12" and r["service"] == "payments-api"
        ]
        self.assertEqual(len(oct12_payments), 1)

        after_hash = hashlib.sha256(DEFAULT_DATA_PATH.read_bytes()).hexdigest()
        self.assertEqual(before_hash, after_hash)

    def test_service_names_preserved_and_casing_conflicts_flagged(self) -> None:
        services_info = get_services()
        services = services_info["services"]

        # Both variants must remain distinct instead of being silently merged.
        self.assertIn("payments-api", services)
        self.assertIn("Payments-API", services)
        self.assertEqual(len(services), 9)
        self.assertEqual(len(services_info["casing_conflicts"]), 1)
        self.assertEqual(
            services_info["casing_conflicts"][0]["variants"],
            ["Payments-API", "payments-api"],
        )

        # Check that 2026-10-19 conflicting records carry the casing conflict flag.
        all_data = get_usage_dashboard_data()
        oct19_payments = [
            r
            for r in all_data["records"]
            if r["date"] == "2026-10-19" and r["service"].lower() == "payments-api"
        ]
        self.assertEqual(len(oct19_payments), 2)
        for row in oct19_payments:
            self.assertIn("service_casing_conflict", row["flags"])

    def test_negative_cost_preserved_and_separated_from_valid_spend(self) -> None:
        search_data = get_usage_dashboard_data(service="search")
        summary = search_data["summary"]
        records = search_data["records"]

        neg_rows = [r for r in records if r["cost_usd"] < 0]
        self.assertEqual(len(neg_rows), 1)
        self.assertEqual(neg_rows[0]["date"], "2026-10-09")
        self.assertEqual(neg_rows[0]["cost_usd"], -130.28)
        self.assertIn("negative_cost", neg_rows[0]["flags"])

        self.assertEqual(summary["negative_cost_count"], 1)
        self.assertEqual(summary["negative_cost_usd"], -130.28)
        self.assertGreater(summary["valid_spend_usd"], 0)
        self.assertEqual(
            summary["net_cost_usd"],
            round(summary["valid_spend_usd"] + summary["negative_cost_usd"], 2),
        )

    def test_null_p95_preserved_as_none_and_excluded_from_average(self) -> None:
        all_data = get_usage_dashboard_data()
        null_rows = [r for r in all_data["records"] if r["p95_ms"] is None]

        self.assertEqual(len(null_rows), 2)
        self.assertEqual(all_data["summary"]["missing_p95_count"], 2)
        for row in null_rows:
            self.assertIsNone(row["p95_ms"])
            self.assertIn("missing_p95", row["flags"])

        # Synthetic check: if all records have p95_ms=None, avg_p95_ms must be None.
        empty_p95_summary = compute_summary(
            [
                {
                    "date": "2026-10-05",
                    "service": "media-resize",
                    "region": "us-east-1",
                    "requests": 100,
                    "errors": 2,
                    "p95_ms": None,
                    "cost_usd": 10.0,
                }
            ]
        )
        self.assertIsNone(empty_p95_summary["avg_p95_ms"])
        self.assertEqual(empty_p95_summary["weighted_error_rate_pct"], 2.0)

    def test_records_sorted_chronologically_and_trends_detected(self) -> None:
        all_data = get_usage_dashboard_data()
        dates = [r["date"] for r in all_data["records"]]

        self.assertEqual(dates, sorted(dates))
        self.assertEqual(all_data["data_quality"]["out_of_order_count"], 1)

        alerts = all_data["trends"]["degradation_alerts"]
        alerted_services = [a["service"] for a in alerts]
        self.assertIn("search", alerted_services)
        self.assertIsNotNone(all_data["trends"]["weekday_vs_weekend"])


if __name__ == "__main__":
    unittest.main()
