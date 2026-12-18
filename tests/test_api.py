"""API endpoint tests for main.py using FastAPI TestClient."""

import unittest

from fastapi.testclient import TestClient

from main import app


class TestServiceUsageAPI(unittest.TestCase):
    """Verify HTTP routes, filtering, metrics, and data-quality payloads."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.client = TestClient(app)

    def test_root_serves_dashboard_html_and_static_assets(self) -> None:
        root_resp = self.client.get("/")
        self.assertEqual(root_resp.status_code, 200)
        self.assertIn("text/html", root_resp.headers["content-type"])
        self.assertIn("Service Usage Dashboard", root_resp.text)
        self.assertIn("Average Recorded P95 Latency", root_resp.text)

        css_resp = self.client.get("/static/styles.css")
        self.assertEqual(css_resp.status_code, 200)
        self.assertIn("text/css", css_resp.headers["content-type"])

        js_resp = self.client.get("/static/app.js")
        self.assertEqual(js_resp.status_code, 200)
        self.assertIn("javascript", js_resp.headers["content-type"])

    def test_health_endpoint(self) -> None:
        response = self.client.get("/api/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok"})

    def test_services_endpoint_preserves_original_names(self) -> None:
        response = self.client.get("/api/services")
        self.assertEqual(response.status_code, 200)
        payload = response.json()

        self.assertIn("services", payload)
        self.assertIn("payments-api", payload["services"])
        self.assertIn("Payments-API", payload["services"])
        self.assertEqual(len(payload["casing_conflicts"]), 1)

    def test_usage_endpoint_all_records(self) -> None:
        response = self.client.get("/api/usage")
        self.assertEqual(response.status_code, 200)
        payload = response.json()

        self.assertIsNone(payload["service_filter"])
        self.assertEqual(payload["summary"]["record_count"], 240)
        self.assertEqual(len(payload["records"]), 240)
        self.assertGreater(len(payload["data_quality"]["warnings"]), 0)
        self.assertGreater(len(payload["trends"]["highlights"]), 0)

    def test_usage_endpoint_filter_by_search(self) -> None:
        response = self.client.get("/api/usage?service=search")
        self.assertEqual(response.status_code, 200)
        payload = response.json()

        self.assertEqual(payload["service_filter"], "search")
        self.assertEqual(payload["summary"]["record_count"], 30)
        self.assertEqual(len(payload["records"]), 30)
        self.assertTrue(all(r["service"] == "search" for r in payload["records"]))
        self.assertEqual(payload["summary"]["negative_cost_usd"], -130.28)
        self.assertEqual(payload["summary"]["negative_cost_count"], 1)

    def test_usage_endpoint_does_not_merge_casing_variants(self) -> None:
        lower_resp = self.client.get("/api/usage?service=payments-api")
        upper_resp = self.client.get("/api/usage?service=Payments-API")

        self.assertEqual(lower_resp.status_code, 200)
        self.assertEqual(upper_resp.status_code, 200)
        self.assertEqual(lower_resp.json()["summary"]["record_count"], 30)
        self.assertEqual(upper_resp.json()["summary"]["record_count"], 1)

    def test_usage_endpoint_unknown_service_returns_empty_safely(self) -> None:
        response = self.client.get("/api/usage?service=does-not-exist")
        self.assertEqual(response.status_code, 200)
        payload = response.json()

        self.assertEqual(payload["summary"]["record_count"], 0)
        self.assertEqual(payload["summary"]["total_requests"], 0)
        self.assertIsNone(payload["summary"]["avg_p95_ms"])
        self.assertEqual(payload["records"], [])


if __name__ == "__main__":
    unittest.main()
