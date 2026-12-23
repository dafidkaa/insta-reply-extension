"""Synthetic matching, signal quality, isolation and generation race checks."""

import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import ai
import core
import ranking


class Signals(unittest.TestCase):
    def setUp(self):
        self.now = 1800000000
        self.ranker = ranking.Ranker(
            {
                "keywords": "AI, café, paper",
                "knowledge": "paper thickness and archival quality",
                "products": "stationery",
                "audience": "designers",
                "competitors": "Rival",
                "creators": "@Jun",
                "exclusions": "politics",
            }
        )

    def score(self, text, author="", hours=0, reach=0):
        i = {
            "text": text,
            "author": author,
            "created": self.now - hours * 3600,
            "reach": reach,
        }
        result = self.ranker.score(i, self.now)
        self.assertEqual(result["score"], sum(result["factors"].values()))
        self.assertTrue(0 <= result["score"] <= 100)
        return result

    def test_literal_normalization(self):
        self.assertFalse(core.matches("I sent mail", "AI"))
        self.assertEqual(core.matches("#AI webinar", "ai"), ["ai"])
        self.assertEqual(
            core.matches("CAFÉ\n   AU LAIT", "cafe au lait"), ["cafe au lait"]
        )
        self.assertEqual(core.matches("如何打印文件？", "打印"), ["打印"])
        self.assertTrue(core.matches("C++ library", "C++"))
        self.assertFalse(core.matches("library", ".*"))
        self.assertTrue(ranking.excluded("politi\u200bcs", "politics"))

    def test_weighting_relevance_and_freshness(self):
        fresh = self.score("How much to buy paper?", "Jun", reach=1500)
        self.assertEqual(fresh["score"], 100)
        self.assertTrue(fresh["high_intent"])
        self.assertIn("Target creator", fresh["reasons"])
        old = self.score("How much to buy paper?", "@Juniper", hours=49)
        self.assertFalse(old["high_intent"])
        self.assertLess(old["score"], fresh["score"])
        self.assertEqual(old["factors"]["audience"], 0)
        self.assertEqual(
            self.score("Designers, can you help?")["factors"]["audience"], 10
        )
        complaint = self.score("Rival is too expensive")
        self.assertTrue(complaint["high_intent"])
        self.assertIn("Competitor complaint", complaint["tags"])
        for text in (
            "Buy now! Paper on sale",
            "I am not looking for AI",
            "How much to buy a chair?",
            "I recommend paper",
        ):
            self.assertFalse(self.score(text)["high_intent"], text)
        self.assertLess(
            self.score("How much to buy a chair?")["score"],
            self.score("Paper")["score"],
        )
        self.assertEqual(
            self.score("How much to buy paper about politics?")["score"], 0
        )

    def test_intent_across_languages(self):
        for text in (
            "¿Cuánto cuesta un café?",
            "Je cherche un café.",
            "Wo kann ich AI kaufen?",
            "Wat is de prijs van AI?",
            "Cerco un café",
            "Qual o preço do café?",
        ):
            self.assertTrue(self.score(text)["high_intent"], text)


class Learning(unittest.TestCase):
    def setUp(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(core, "ROOT", Path(tmp)))
        core.setup()
        with core.database() as db:
            self.a = core.save_brand(
                db, {"name": "North", "keywords": "ink", "exclusions": "private"}
            )
            self.b = core.save_brand(db, {"name": "South", "keywords": "ink"})

    def add(self, text, brand=None, created=None, platform="X"):
        with core.database() as db:
            return core.add(
                db,
                brand or self.a,
                {"text": text, "platform": platform},
                created=created,
            )

    def approve(self, item, draft, brand=None):
        with core.database() as db:
            return core.edit(
                db, brand or self.a, item["id"], {"draft": draft, "stage": "Approved"}
            )

    def snapshot(self, brand=None):
        with core.database() as db:
            return core.snapshot(db, brand or self.a)

    def generate(self, item, expected=None):
        return core.generate_reply(
            self.a["id"], item["id"], "Support", expected=expected
        )

    def test_windows_eligibility_and_trends(self):
        now = 1800000000
        with patch.object(core.time, "time", return_value=now):
            self.add("Ink history", created=now - 26 * 3600)
            self.add("Ink update")
            self.add("INK   update")
            wanted = self.add("Looking for ink")
            self.add("Private ink")
            self.add("Ink in South", brand=self.b)
            self.assertFalse(self.snapshot()["daily"]["trends"])
            self.approve(self.add("Ink question"), "Helpful")
            data = self.snapshot()
            self.assertEqual(
                data["daily"]["trends"], [{"topic": "ink", "current": 3, "previous": 1}]
            )
            self.assertEqual(data["daily"]["high_intent"], 1)
            self.assertEqual(data["daily"]["top"][0], wanted["id"])
            self.assertIn("Trending", data["items"][0]["tags"])
            self.assertFalse(self.snapshot(self.b)["daily"]["trends"])
            self.assertFalse(data["items"][-1]["high_intent"])
            self.assertNotIn("Trending", data["items"][-1]["tags"])

    @patch.object(ai, "generate", return_value=["Automatic answer", "Another option"])
    def test_edit_preference_and_retraction(self, call):
        self.approve(self.add("Foreign", brand=self.b), "Wrong brand", brand=self.b)
        self.approve(self.add("Example"), "Contact @sample")
        edited = self.add("Ink")
        self.generate(edited)
        self.approve(edited, "Which size?")
        self.approve(self.add("Ink also", platform="Reddit"), "Start at step one")
        self.approve(self.add("Ink duplicate"), "Which size?")
        accepted = self.add("Ink candidate")
        self.generate(accepted)
        self.approve(accepted, "Automatic answer")
        self.generate(self.add("Ink recommendation?"))
        _, item, examples, mode = call.call_args.args
        self.assertEqual(
            examples, ["Which size?", "Start at step one", "Automatic answer"]
        )
        self.assertEqual(item["learning"]["edited"], 1)
        self.assertNotIn("Wrong brand", examples)
        self.assertNotIn("Contact @sample", examples)
        system = ai._context(self.a, item, examples, mode)[0]["content"]
        prompt = json.loads(system.split("Brand JSON: ")[1])
        self.assertEqual(prompt["observed_style"]["typical_word_count"], 2)
        self.assertEqual(prompt["observed_style"]["ends_in_question_percent"], 33)
        with core.database() as db:
            core.edit(db, self.a, accepted["id"], {"stage": "Archived"})
        self.assertEqual(self.snapshot()["learning"]["examples"], 2)
        self.generate(self.add("More ink"))
        self.assertNotIn("Automatic answer", call.call_args.args[2])

    @patch.object(ai, "generate", return_value=["Draft", "Second"])
    def test_latest_edited_approval(self, call):
        candidate = self.add("Ink")
        self.generate(candidate)
        self.approve(candidate, "Revised once")
        self.approve(candidate, "Final answer")
        self.generate(self.add("Ink again"))
        self.assertEqual(call.call_args.args[2], ["Final answer"])
        self.assertEqual(self.snapshot()["learning"]["edited"], 1)
        self.assertEqual(self.snapshot(self.b)["learning"]["examples"], 0)

    @patch.object(ai, "generate", return_value=["Private details", "Safe answer"])
    def test_stale_record_and_excluded_output(self, call):
        candidate = self.add("Ink")
        with core.database() as db:
            expected = core.read(db, self.a["id"], candidate["id"])
            core.edit(db, self.a, candidate["id"], {"notes": "Changed"})
        with self.assertRaisesRegex(ValueError, "Conversation changed"):
            self.generate(candidate, expected=expected)
        call.assert_not_called()
        with self.assertRaisesRegex(ValueError, "withheld"):
            self.generate(candidate)
        self.assertEqual(self.snapshot()["items"][0]["stage"], "New")


class InferencePolicy(unittest.TestCase):
    @patch.object(ai, "_request")
    @patch.object(ai.subprocess, "run")
    def test_auto_respects_capacity_and_busy_gpu(self, probe, request):
        tags = {"models": [{"name": "local:fixture", "size": 8 * 2**30}]}
        answer = {"message": {"content": json.dumps({"replies": ["Try A", "Try B"]})}}

        def generate(flag):
            request.side_effect = [tags, answer]
            with patch.dict(os.environ, {"REPLYDESK_GPU": flag}):
                ai.generate(
                    {"model": "local:fixture"}, {"text": "Question"}, [], "Support"
                )
            return request.call_args.args[1]["options"]

        self.assertEqual(generate("")["num_gpu"], 0)
        self.assertNotIn("num_gpu", generate("1"))
        probe.assert_not_called()
        for sample in [
            "3000, 0",
            "16000, 20",
            "16000, N/A",
            "16000, 0\n4000, 2",
            "12287, 0",
        ]:
            probe.return_value.stdout = sample
            self.assertEqual(generate("auto")["num_gpu"], 0)
        probe.return_value.stdout = "12288, 19"
        self.assertNotIn("num_gpu", generate("auto"))
        for error in (OSError(), subprocess.TimeoutExpired("probe", 2)):
            probe.side_effect = error
            self.assertEqual(generate("auto")["num_gpu"], 0)
