"""Postiz contract fixtures. Replaces all Postiz transport before setting a fake key."""

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import core
import postiz


class Postiz(unittest.TestCase):
    def setUp(self):
        folder = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(core, "ROOT", Path(folder)))
        self.http = self.enterContext(patch.object(postiz, "HTTPConnection"))
        self.enterContext(
            patch.dict(
                os.environ, {"REPLY_POSTIZ_KEY": "fixture", "REPLY_POSTIZ_DRAFTS": "1"}
            )
        )
        self.conn = self.http.return_value
        self.response = self.conn.getresponse.return_value
        self.response.status = 200
        core.setup()
        with core.database() as db:
            self.brand = core.save_brand(
                db,
                {
                    "name": "Fixture",
                    "accounts": "X @example",
                    "knowledge": "Private FAQ",
                },
            )
            self.other = core.save_brand(
                db, {"name": "Another", "accounts": "X @example"}
            )
            self.item = core.add(
                db,
                self.brand,
                {"text": "private question", "platform": "X", "account": "X @example"},
            )
            core.edit(
                db,
                self.brand,
                self.item["id"],
                {
                    "stage": "Approved",
                    "draft": "Only this copy",
                    "notes": "private notes",
                },
            )
        self.path = "/api/postiz/" + self.brand["id"]
        self.target = self.path + "/" + self.item["id"]
        self.channels = [
            {
                "id": "abc",
                "identifier": "x",
                "name": "Example",
                "disabled": False,
                "profile": "secret",
            },
            {"id": "other", "identifier": "x", "name": "Other", "disabled": True},
            {
                "id": "unsupported",
                "identifier": "youtube",
                "name": "Media",
                "disabled": False,
            },
        ]
        self.channel = {
            "id": "abc",
            "provider": "x",
            "name": "Example",
            "account": "X @example",
        }
        self.body = {
            "draft": "Only this copy",
            "channel": self.channel,
            "confirm": "save-draft",
        }
        self.reply = [{"postId": "post-1", "integration": "abc"}]
        self.response.read.return_value = json.dumps(self.channels).encode()

    def map(self):
        self.assertEqual(
            postiz.api("POST", self.path + "/map", self.channel), [self.channel]
        )
        self.assertEqual(
            postiz.api("GET", self.target, {}),
            {"status": "ready", "channel": self.channel},
        )

    def calls(self):
        return [c for c in self.conn.request.call_args_list if c.args[0] == "POST"]

    def test_explicit_gate(self):
        for key in ["REPLY_POSTIZ_DRAFTS", "REPLY_POSTIZ_KEY"]:
            with patch.dict(os.environ, {key: ""}):
                self.assertEqual(
                    postiz.api("GET", self.target, {}), {"status": "disabled"}
                )
                with self.assertRaises(ValueError):
                    postiz.api("POST", self.target, self.body)
                with self.assertRaises(ValueError):
                    postiz.api("GET", self.path + "/channels", {})
        self.http.assert_not_called()

    def test_channels_and_links(self):
        self.assertEqual(
            postiz.api("GET", self.path + "/channels", {}),
            [{"id": "abc", "provider": "x", "name": "Example"}],
        )
        self.map()
        other = "/api/postiz/" + self.other["id"]
        self.assertEqual(postiz.api("GET", other, {}), [])
        with self.assertRaises(ValueError):
            postiz.api("POST", other + "/map", self.channel)
        with self.assertRaises(ValueError):
            postiz.api("POST", other + "/" + self.item["id"], self.body)
        self.assertEqual(postiz.api("POST", self.path + "/unmap", self.channel), [])
        with self.assertRaises(ValueError):
            postiz.api("POST", self.target, self.body)
        self.assertEqual(self.calls(), [])

    def test_strict_payload_and_no_replay(self):
        self.map()
        self.response.read.side_effect = [
            json.dumps(d).encode() for d in [self.channels, self.reply]
        ]
        saved = postiz.api("POST", self.target, self.body)
        self.assertEqual(saved["status"], "saved")
        self.assertEqual(saved["post"], "post-1")
        self.assertEqual(postiz.api("GET", self.target, {}), saved)
        self.assertEqual(postiz.api("POST", self.target, self.body), saved)
        self.assertEqual(len(self.calls()), 1)
        self.http.assert_called_with("127.0.0.1", 4007, timeout=8)
        method, path, payload, headers = self.calls()[0].args
        self.assertEqual((method, path), ("POST", "/api/public/v1/posts"))
        self.assertEqual(
            headers, {"Authorization": "fixture", "Content-Type": "application/json"}
        )
        body = json.loads(payload)
        self.assertTrue(body.pop("date").endswith("Z"))
        self.assertEqual(
            body,
            {
                "type": "draft",
                "shortLink": False,
                "tags": [],
                "posts": [
                    {
                        "integration": {"id": "abc"},
                        "value": [{"content": "Only this copy", "image": []}],
                        "settings": {"__type": "x", "who_can_reply_post": "everyone"},
                    }
                ],
            },
        )
        with core.database() as db:
            self.assertEqual(
                core.read(db, self.brand["id"], self.item["id"])["stage"], "Approved"
            )

    def test_stale_preview_and_unapproved(self):
        self.map()
        for change in (
            {"confirm": False},
            {"draft": "Other"},
            {"channel": {}},
            {"type": "now"},
        ):
            with self.assertRaises(ValueError):
                postiz.api("POST", self.target, self.body | change)
        with core.database() as db:
            core.edit(db, self.brand, self.item["id"], {"stage": "Draft"})
        with self.assertRaises(ValueError):
            postiz.api("POST", self.target, self.body)
        self.assertEqual(self.calls(), [])

    def test_unavailable_channel(self):
        self.map()
        self.response.read.return_value = b"[]"
        with self.assertRaises(ValueError):
            postiz.api("POST", self.target, self.body)
        self.assertEqual(self.calls(), [])

    def test_uncertain_timeout(self):
        self.map()
        self.response.read.side_effect = [
            json.dumps(self.channels).encode(),
            TimeoutError(),
        ]
        with self.assertRaisesRegex(RuntimeError, "unconfirmed"):
            postiz.api("POST", self.target, self.body)
        self.assertEqual(
            postiz.api("POST", self.target, self.body)["status"], "unconfirmed"
        )
        self.assertEqual(len(self.calls()), 1)

    def test_wrong_receipt(self):
        self.map()
        self.response.read.side_effect = [
            json.dumps(self.channels).encode(),
            b'[{"postId":"bad","integration":"other"}]',
        ]
        with self.assertRaisesRegex(RuntimeError, "unconfirmed"):
            postiz.api("POST", self.target, self.body)
        self.assertEqual(postiz.api("GET", self.target, {})["status"], "unconfirmed")
        self.assertEqual(len(self.calls()), 1)

    def test_redirect_refused(self):
        self.response.status = 302
        with self.assertRaises(RuntimeError):
            postiz.api("GET", self.path + "/channels", {})
        self.http.assert_called_once()
        self.assertEqual(self.calls(), [])

    def test_in_flight_repeat_is_suppressed(self):
        self.map()

        def during_post(limit):
            if self.calls():
                other_tab = postiz.api("POST", self.target, self.body)
                self.assertEqual(other_tab["status"], "unconfirmed")
                return json.dumps(self.reply).encode()
            return json.dumps(self.channels).encode()

        self.response.read.side_effect = during_post
        self.assertEqual(postiz.api("POST", self.target, self.body)["status"], "saved")
        self.assertEqual(len(self.calls()), 1)

    def test_recheck_on_account_removal(self):
        self.map()

        def remove_account(limit):
            with core.database() as db:
                core.save_brand(db, {"accounts": ""}, self.brand["id"])
            return json.dumps(self.channels).encode()

        self.response.read.side_effect = remove_account
        with self.assertRaises(ValueError):
            postiz.api("POST", self.target, self.body)
        self.assertEqual(self.calls(), [])
