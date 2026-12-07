"""Regression tests for additive hardware telemetry fields in GET /api/system."""
import unittest
from fastapi.testclient import TestClient

from local_studio import app as studio_app


class SystemTelemetryTests(unittest.TestCase):
    def test_system_endpoint_preserves_legacy_fields_and_exposes_real_hardware_metrics(self):
        client = TestClient(studio_app.app)
        response = client.get("/api/system")
        self.assertEqual(response.status_code, 200)
        data = response.json()
        for key in ("ffmpeg", "ffprobe", "torch", "cuda", "gpu", "model_cache"):
            self.assertIn(key, data)
        self.assertIsInstance(data["cpu_threads"], int)
        self.assertGreaterEqual(data["cpu_threads"], 1)
        self.assertIsInstance(data["python_version"], str)
        self.assertTrue(len(data["python_version"]) >= 3)
        if data["ram_total_mb"] is not None:
            self.assertGreater(data["ram_total_mb"], 0)
            self.assertGreaterEqual(data["ram_free_mb"], 0)
            self.assertLessEqual(data["ram_free_mb"], data["ram_total_mb"])
        if data["cuda"]:
            self.assertIsInstance(data["gpu"], str)
            self.assertGreater(data["vram_total_mb"], 0)
            self.assertGreaterEqual(data["vram_free_mb"], 0)


if __name__ == "__main__":
    unittest.main()
