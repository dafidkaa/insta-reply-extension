"""Synthetic CSV attribution and account isolation checks."""

import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

import core
import server


class OutcomesTests(unittest.TestCase):
    def setUp(self):
        path = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(core, "ROOT", Path(path)))
        core.setup()
        with core.database() as db:
            self.a = core.save_brand(
                db, {"name": "Fixture", "accounts": "X @one\nX @two"}
            )
            b = core.save_brand(db, {"name": "Second"})
            d = {"platform": "X", "text": "Can you help?"}
            self.x = core.add(db, self.a, d | {"account": "X @one"})["id"]
            self.y = core.add(db, self.a, d | {"account": "X @two"})["id"]
            self.z = core.add(db, b, d)["id"]
            core.edit(
                db,
                self.a,
                self.x,
                {"lead": "Won", "visits": 15, "api_cost": 4, "revenue": 5},
            )
        self.path = f"/api/brands/{self.a['id']}/outcomes"

    def snapshot(self):
        with core.database() as db:
            return core.snapshot(db, self.a)

    def call(self, csv, **body):
        return server.api("POST", self.path, {"csv": csv, **body})

    def apply(self, csv):
        return self.call(csv, confirm=self.call(csv)["token"])

    def test_preview_repeat_and_manual_override(self):
        csv = f'\ufeffutm_content,visits,revenue,conversions,ai_cost\r\n"{self.x}",1,60.1234,1,1\r\n{self.y},3,2,1,0\r\n'
        preview = self.call(csv)
        self.assertEqual(preview["summary"]["revenue"], [5, 62.1234])
        self.assertEqual(self.snapshot()["analytics"]["visits"], 15)
        result = self.call(csv, confirm=preview["token"])
        self.assertEqual(result["updated"], 2)
        snapshot = self.snapshot()
        self.assertEqual(snapshot["analytics"]["revenue"], 62.1234)
        self.assertEqual(snapshot["analytics"]["visits"], 4)
        self.assertEqual(snapshot["analytics"]["cpl"], 5)
        self.assertEqual(snapshot["analytics"]["conversions"], 2)
        self.assertEqual(snapshot["groups"]["account"]["X @one"]["roi"], 1102.5)
        self.assertEqual(snapshot["groups"]["account"]["X @two"]["visits"], 3)
        self.assertEqual(snapshot["groups"]["platform"]["X"]["visits"], 4)
        self.assertEqual(self.call(csv, confirm=preview["token"])["updated"], 0)
        self.assertEqual(self.call(csv)["changes"], [])
        self.assertEqual(self.snapshot()["history"], snapshot["history"])
        with core.database() as db:
            core.edit(db, self.a, self.x, {"visits": 21})
        self.assertEqual(self.snapshot()["analytics"]["visits"], 4)
        self.apply(f"utm_content,visits,revenue\n{self.x},manual,\n{self.y},0,")
        self.assertEqual(self.snapshot()["analytics"]["visits"], 21)
        self.assertEqual(self.snapshot()["analytics"]["revenue"], 62.1234)

    def test_brand_and_file_isolation(self):
        csv = f"utm_content,revenue\n{self.x},9\n{self.z},90"
        with self.assertRaisesRegex(ValueError, "Unknown utm_content"):
            self.call(csv)
        self.assertEqual(self.snapshot()["analytics"]["revenue"], 5)
        with self.assertRaises(ValueError):
            server.api("GET", self.path, {"csv": csv})
        with self.assertRaises(ValueError):
            server.api("POST", self.path + "/extra", {"csv": csv})
        for csv in [
            "",
            f"utm_content,notes\n{self.x},99",
            f"utm_content,visits,visits\n{self.x},1,2",
            f"utm_content,visits\n{self.x},1\n{self.x},2",
            f"utm_content,visits\n{self.x},1.5",
            f"utm_content,visits\n{self.x},=1+1",
            f"utm_content,visits\n{self.x},",
            f"utm_content,revenue\n{self.x},NaN",
            f"utm_content,revenue\n{self.x},-2",
            f"utm_content,revenue\n{self.x},2.12345",
            f"utm_content,visits\n{self.x},1,2",
            'utm_content,visits\n"malformed',
            "x" * 500001,
        ]:
            with self.subTest(csv=csv[:100]), self.assertRaises(ValueError):
                self.call(csv)
        self.assertEqual(self.snapshot()["analytics"]["visits"], 15)

    def test_concurrent_replays(self):
        csv = f"utm_content,revenue\n{self.x},19"
        token = self.call(csv)["token"]
        with ThreadPoolExecutor(2) as pool:
            jobs = [pool.submit(self.call, csv, confirm=token) for _ in range(2)]
            self.assertEqual(sorted(job.result()["updated"] for job in jobs), [0, 1])
        snapshot = self.snapshot()
        self.assertEqual(snapshot["analytics"]["revenue"], 19)
        self.assertEqual(
            sum(event["action"] == "CSV import" for event in snapshot["history"]), 1
        )

    def test_stale_preview_and_atomic_rollback(self):
        csv = f"utm_content,visits\n{self.x},1\n{self.y},2"
        token = self.call(csv)["token"]
        with self.assertRaisesRegex(ValueError, "Preview has changed"):
            self.call(csv + "0", confirm=token)
        with core.database() as db:
            core.edit(db, self.a, self.x, {"visits": 99})
        with self.assertRaisesRegex(ValueError, "Preview has changed"):
            self.call(csv, confirm=token)
        with (
            patch.object(
                core, "event", side_effect=[None, RuntimeError("Simulated failure")]
            ),
            self.assertRaises(RuntimeError),
        ):
            self.apply(csv)
        self.assertEqual(self.snapshot()["analytics"]["visits"], 99)
        self.assertTrue(all("imported" not in row for row in self.snapshot()["items"]))
