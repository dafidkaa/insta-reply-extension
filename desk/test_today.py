"""Review, planning, isolation and real API paths with synthetic brands."""

import datetime as dt
import json
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

import ai
import campaigns
import core
import discovery
import listening
import server


def call(path, **d):
    return server.api("POST" if d else "GET", "/api/" + path, d)


class ReviewTest(unittest.TestCase):
    def setUp(self):
        path = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(core, "ROOT", Path(path)))
        core.setup()
        self.a = call(
            "brands",
            name="A",
            knowledge="private A",
            keywords="paper, proof",
            accounts="X @one\nLinkedIn A\nYouTube A",
            exclusions="sensitive",
            goals={"LinkedIn A": "Audience", "YouTube A": "Support"},
        )
        self.b = call(
            "brands", name="B", keywords="paper", accounts="X @two", goal="Audience"
        )
        self.base = "brands/" + self.a["id"]
        self.other = "brands/" + self.b["id"]

    def add(self, text="Recommend paper?", platform="X", brand=None, **data):
        return call(
            (brand or self.base) + "/items", text=text, platform=platform, **data
        )

    def review(self, item, action, **kw):
        return call(
            "brands/" + item["brand"] + "/review",
            item=item["id"],
            revision=item["revision"],
            action=action,
            **kw,
        )

    def test_pause_during_inference_prevents_stale_copy(self):
        item = self.add()

        def pause(*_, **kwargs):
            call(self.base + "/learning", action="pause")
            return ["Try a proof.", "Check the color."]

        with (
            patch.object(ai, "generate", side_effect=pause),
            self.assertRaisesRegex(ValueError, "settings changed"),
        ):
            call(self.base + "/items/" + item["id"] + "/generate", mode="Support")
        self.assertEqual(call("today")["items"][0]["stage"], "New")

    def test_legacy_record_and_account_choice(self):
        item = self.add()
        with core.database() as db:
            db.execute(
                "UPDATE items SET data=json_remove(data,'$.revision') WHERE id=?",
                (item["id"],),
            )
            db.execute(
                "UPDATE brands SET data=json_remove(data,'$.goal','$.goals') WHERE id=?",
                (self.a["id"],),
            )
        old = call("today")["items"][0]
        self.assertEqual(old["revision"], 0)
        self.assertEqual(old["goal"], "Sales")
        call(self.base, accounts="X @one\nX @other")
        with self.assertRaisesRegex(ValueError, "Choose an account"):
            call(
                self.base + "/items/" + item["id"],
                stage="Approved",
                draft="Check a proof.",
            )
        self.assertEqual(
            self.review(old, "approve", account="X @one", draft="Check a proof.")[
                "stage"
            ],
            "Approved",
        )

    def test_scoped_goals_and_ranking(self):
        self.add("Our print on paper is broken", "YouTube")
        self.add("How do you choose paper?", "LinkedIn")
        self.add("How do you choose paper?", "X")
        self.add("How do you choose paper?", "X", brand=self.other)
        self.add("sensitive paper")
        items = call("today")["items"]
        self.assertNotIn("private A", str(items))
        self.assertEqual(len(items), 4)
        self.assertEqual([x["priority"] for x in items], [True, True, True, False])
        self.assertNotEqual(items[0]["brand"], items[1]["brand"])
        self.assertEqual(len(call(self.other + "/review")["items"]), 1)
        self.assertEqual(
            {i["platform"]: i["goal"] for i in items if i["brand"] == self.a["id"]},
            {"X": "Sales", "LinkedIn": "Audience", "YouTube": "Support"},
        )
        self.assertEqual(call(self.base, model="sample")["goals"], self.a["goals"])
        self.assertEqual(call(self.base, accounts="X @one")["goals"], {})
        with self.assertRaises(ValueError):
            call(self.base, goal="Approve")
        with self.assertRaises(ValueError):
            call(self.base, goals={"X @one": []})

    def test_deduplication_across_brands_preserves_both_inboxes(self):
        x = self.add(url="https://twitter.com/jane/status/1337?s=20")
        y = self.add(url="https://x.com/i/status/1337", brand=self.other)
        self.assertEqual(call("today")["duplicates"], 1)
        first = call("today")["items"][0]
        self.assertEqual(len(first["other_matches"]), 1)
        self.assertNotIn(first["brand"], first["other_matches"])
        self.assertNotIn("other_matches", call(self.base + "/review")["items"][0])
        self.assertEqual(len(call(self.base)["items"]), 1)
        self.assertEqual(len(call(self.other)["items"]), 1)
        self.review(y, "approve", draft="Start with a proof.", account="X @two")
        self.assertEqual(call("today")["items"], [])
        with self.assertRaisesRegex(ValueError, "already"):
            call(self.base + "/items/" + x["id"], draft="Other", stage="Approved")
        self.add(url="https://youtube.com/watch?v=abc&lc=1", platform="YouTube")
        self.add(url="https://www.youtube.com/watch?lc=2&v=abc", platform="YouTube")
        self.assertEqual(len(call("today")["items"]), 2)
        self.assertEqual(
            campaigns.identity({"url": "https://youtu.be/abc?si=x"}),
            campaigns.identity(
                {"url": "https://www.youtube.com/watch?v=abc&utm_medium=social"}
            ),
        )

    def test_review_approval_and_revision_guards(self):
        x = self.add()
        with self.assertRaises(ValueError):
            self.review(x, "approve", draft="Sensitive")
        with self.assertRaises(ValueError):
            self.review(x, "approve", draft="Paper", account="X @two")
        with self.assertRaises(ValueError):
            call(
                self.other + "/review",
                action="skip",
                item=x["id"],
                revision=x["revision"],
            )
        with self.assertRaises(ValueError):
            call(self.base + "/review", action="skip", item=x["id"])
        x = self.review(x, "lead")
        with self.assertRaises(ValueError):
            self.review(x, "publish")
        y = self.review(x, "approve", draft="Use a proof.", account="X @one")
        self.assertEqual(y["stage"], "Approved")
        with self.assertRaisesRegex(ValueError, "changed"):
            self.review(x, "skip")
        self.assertEqual(call(self.base)["learning"]["examples"], 1)
        call(self.base, goal="Support")
        self.assertEqual(call(self.base)["groups"]["goal"]["Sales"]["approved"], 1)
        self.assertEqual(call(self.base)["analytics"]["published"], 0)

    def test_feedback_and_undo(self):
        x = self.add()
        y = self.review(x, "skip")
        self.assertEqual(call(self.base + "/learning")["samples"], 0)
        z = self.review(y, "undo")
        self.assertEqual(z["stage"], "New")
        x = self.review(z, "save", draft="Try a proof.")
        marked = self.review(x, "irrelevant")
        self.assertEqual(call(self.base + "/learning")["samples"], 1)
        restored = self.review(marked, "undo")
        self.assertEqual(restored["stage"], "Draft")
        self.assertEqual(call(self.base + "/learning")["samples"], 0)
        with self.assertRaises(ValueError):
            self.review(marked, "undo")

    def test_learning_reorders_and_guides_only_this_brand(self):
        for j in range(3):
            x = self.add(f"Paper advice {j}")
            self.review(x, "irrelevant")
            y = self.add(f"Proof {j}")
            call(
                self.base + "/learning",
                action="feedback",
                item=y["id"],
                reason="Too long",
                revision=y["revision"],
            )
        x = self.add()
        rows = call(self.base)["items"]
        self.assertLess(next(i for i in rows if i["id"] == x["id"])["adjustment"], 0)
        self.assertFalse(call(self.other + "/learning")["weights"])
        with patch.object(
            ai, "generate", return_value=["Try a proof.", "Look at paper in daylight."]
        ) as mock:
            call(self.base + "/items/" + x["id"] + "/generate", mode="Support")
            self.assertIn(
                "two short sentences", ai._context(*mock.call_args.args)[0]["content"]
            )
            call(self.base + "/learning", action="pause")
            self.assertEqual(call(self.base)["items"][0]["adjustment"], 0)
            call(self.base + "/items/" + x["id"] + "/generate", mode="Helpful")
            self.assertEqual(mock.call_args.args[1]["guidance"], "")
            self.assertEqual(mock.call_args.args[2], [])

    def test_worker_respects_unknown_dates_exclusions_and_goal(self):
        with core.database() as db:
            discovery.setup(db)
            db.execute("INSERT INTO draft_rules VALUES(?,2)", (self.a["id"],))
            for n, unknown in [(1, True), (2, False)]:
                core.add(
                    db,
                    self.a,
                    {"platform": "YouTube", "text": f"Paper issue {n}?"},
                    int(time.time()) - n * 3 * 86400,
                    unknown_time=unknown,
                )
        self.add("How to fix a sensitive paper issue?", "YouTube")
        self.add("How to fix a paper issue?", "Stack Overflow")
        self.add("How to fix a paper issue?", "X")
        with patch.object(ai, "generate", return_value=["One", "Two"]) as mock:
            discovery.prepare()
            mock.assert_not_called()
            self.add("My paper order is broken. Help!", "YouTube")
            discovery.prepare()
            self.assertEqual(mock.call_args.args[1]["goal"], "Support")
            self.assertEqual(call("today")["items"][0]["stage"], "Draft")
            self.assertEqual(call(self.base)["analytics"]["approved"], 0)

    def test_planner_does_not_send_social_text_or_inflate_topics(self):
        for j in range(3):
            self.add(
                f"Can you recommend a proof? private snippet {j}",
                author="Private Author",
            )
        ideas = call(self.base + "/plan")["ideas"]
        self.assertEqual(ideas[0]["topic"], "proof")
        self.assertEqual(ideas[0]["questions"], 3)
        self.assertNotIn("private snippet", str(ideas))
        with patch.object(
            ai, "generate", return_value=["Try a proof.", "Check the color."]
        ) as mock:
            row = call(
                self.base + "/plan",
                action="draft",
                platform="LinkedIn",
                account="LinkedIn A",
                **ideas[0],
            )
            self.assertEqual(row["stage"], "Draft")
            ctx = ai._context(*mock.call_args.args)
            self.assertNotIn("private snippet", str(ctx))
            self.assertIn("standalone social posts", str(ctx))
            with self.assertRaisesRegex(ValueError, "already"):
                call(self.base + "/plan", action="draft", platform="X", **ideas[0])
            self.assertEqual(mock.call_count, 1)
        self.assertNotIn(
            row["date"], [v["date"] for v in call(self.base + "/plan")["ideas"]]
        )
        self.assertEqual(call(self.base)["daily"]["count"], 3)
        self.assertEqual(call(self.base)["analytics"]["opportunities"], 3)
        self.review(row, "approve", draft="A printed proof can help.")
        self.assertEqual(call(self.base)["learning"]["examples"], 0)
        self.assertEqual(call(self.base + "/learning")["samples"], 0)

    def test_plan_input_and_concurrent_changes(self):
        args = {
            "action": "draft",
            "brief": "Test proof",
            "date": dt.date.today().isoformat(),
            "platform": "X",
        }
        for update in (
            {"account": "X @two"},
            {"date": "2000-01-01"},
            {"brief": "sensitive question"},
            {"platform": "Hacker News"},
        ):
            with self.assertRaises(ValueError):
                call(self.base + "/plan", **(args | update))

        def change(*_, **kwargs):
            call(self.base, description="Updated")
            return ["One", "Two"]

        with (
            patch.object(ai, "generate", side_effect=change),
            self.assertRaisesRegex(ValueError, "changed"),
        ):
            call(self.base + "/plan", **args)
        self.assertEqual(call("today")["items"], [])

    def test_public_author_requires_consent_and_filters_reposts(self):
        url = self.base + "/listening"
        form = {
            "action": "add",
            "platform": "Bluesky author",
            "query": "@sample.bsky.social",
        }
        with patch.object(listening, "HTTPSConnection") as https:
            with self.assertRaises(ValueError):
                call(url, **form)
            for value in ["https://example.com", "x/y", "127.0.0.1", "sample.test?q=1"]:
                with self.assertRaises(ValueError):
                    call(url, **(form | {"query": value, "authorized": True}))
            item = call(url, **form, authorized=True)["watches"][0]
            https.assert_not_called()
            did = "did:plc:abc"
            post = {
                "uri": f"at://{did}/app.bsky.feed.post/3lzo2h6yu4n26",
                "author": {"handle": "sample.bsky.social", "did": did},
                "record": {
                    "$type": "app.bsky.feed.post",
                    "text": "Can you recommend paper?",
                    "createdAt": dt.datetime.now(dt.UTC).isoformat(),
                },
            }
            feed = [
                {"post": post},
                {"post": post, "reason": "reposted"},
                {"post": post | {"labels": [{}]}},
                {"post": post | {"author": {"handle": "other.test", "did": did}}},
            ]
            res = https.return_value.getresponse.return_value
            res.status = 200
            res.read.return_value = json.dumps({"feed": feed}).encode()
            self.assertEqual(len(listening.search(listening.AUTHOR, item["query"])), 1)
            call(url, action="run", id=item["id"])
            https.assert_called_with("public.api.bsky.app", timeout=12)
            self.assertNotIn("private A", str(https.mock_calls))
            row = call("today")["items"][0]
            self.assertEqual(
                (row["platform"], row["author"]), ("Bluesky", "@sample.bsky.social")
            )
            self.assertEqual(call(url + "/health")["used"], 1)
            self.assertEqual(call(self.other + "/listening/health")["used"], 0)
            res.status = 429
            with self.assertRaisesRegex(listening.SourceError, "429"):
                listening.search(listening.AUTHOR, item["query"])
