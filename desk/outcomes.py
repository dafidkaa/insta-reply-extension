"""Preview and reconcile UTM-tagged lifetime totals for a single brand."""

import csv
import hashlib
import io
import json
import re
import time
from decimal import Decimal

import core

MONEY = {"api_cost", "ai_cost", "revenue"}
MAX_ROWS = 2000


def parse(raw):
    if not isinstance(raw, str) or not raw or len(raw) > 500000:
        raise ValueError("Provide a CSV of up to 500,000 characters.")
    reader = csv.reader(io.StringIO(raw.lstrip("\ufeff"), newline=""), strict=True)
    records = {}
    try:
        headers = [field.strip().lower() for field in next(reader, [])]
        if (
            "utm_content" not in headers
            or len(headers) < 2
            or len(set(headers)) != len(headers)
            or set(headers) - {"utm_content", *core.METRICS}
        ):
            raise ValueError(
                "Use utm_content and at least one supported metric. "
                "Check for duplicate or unexpected columns."
            )
        seen = set()
        for row in reader:
            if not row:
                continue
            line = reader.line_num
            if len(seen) >= MAX_ROWS:
                raise ValueError(f"Limit each import to {MAX_ROWS} rows.")
            if len(row) != len(headers):
                raise ValueError(f"Check the number of fields on line {line}.")
            values = dict(zip(headers, (v.strip() for v in row), strict=True))
            item = values.pop("utm_content")
            if not re.fullmatch("[0-9a-f]{32}", item) or item in seen:
                raise ValueError(
                    f"Missing, invalid or duplicate utm_content on line {line}."
                )
            seen.add(item)
            updates = {}
            for key, value in values.items():
                if not value:
                    continue
                if value.lower() == "manual":
                    updates[key] = None
                    continue
                pattern = (
                    r"[0-9]{1,10}(?:\.[0-9]{1,4})?" if key in MONEY else r"[0-9]{1,12}"
                )
                if not re.fullmatch(pattern, value):
                    raise ValueError(
                        f"Check {key} on line {line}. Use nonnegative totals."
                    )
                updates[key] = float(value) if key in MONEY else int(value)
            if updates:
                records[item] = (line, updates)
    except csv.Error as exc:
        raise ValueError(f"Malformed CSV near line {reader.line_num}.") from exc
    if not records:
        raise ValueError("Enter at least one metric value.")
    return records


def plan(db, brand, records):
    changes = []
    summary = {}
    for key, (line, values) in records.items():
        try:
            item = core.read(db, brand, key)
        except ValueError as exc:
            raise ValueError(
                f"Unknown utm_content for this brand on line {line}."
            ) from exc
        imported = item.get("imported", {})
        fields = {}
        for metric, value in values.items():
            prior = imported.get(metric)
            if value == prior:
                continue
            before = item[metric] if prior is None else prior
            after = item[metric] if value is None else value
            totals = summary.setdefault(metric, [Decimal(0), Decimal(0)])
            totals[0] += Decimal(str(before))
            totals[1] += Decimal(str(after))
            fields[metric] = {
                "before": before,
                "after": after,
                "manual_before": prior is None,
                "manual_after": value is None,
            }
        if fields:
            changes.append({"id": key, "line": line, "fields": fields})
    return changes, {k: list(map(float, v)) for k, v in summary.items()}


def commit(db, brand, changes):
    now = int(time.time())
    for change in changes:
        item = core.read(db, brand, change["id"])
        item["revision"] = item.get("revision", 0) + 1
        imported = item.setdefault("imported", {})
        when = item.setdefault("imported_at", {})
        for k, field in change["fields"].items():
            if field["manual_after"]:
                imported.pop(k, None)
                when.pop(k, None)
            else:
                imported[k] = field["after"]
                when[k] = now
        db.execute(
            "UPDATE items SET data=? WHERE brand=? AND id=?",
            (json.dumps(item), brand, item["id"]),
        )
        core.event(db, item, "CSV import")


def route(method, path, body):
    match = re.fullmatch(r"/api/brands/([a-f0-9]{32})/outcomes", path)
    if method != "POST" or not match or set(body) - {"csv", "confirm"}:
        raise ValueError("Unknown outcomes action")
    brand = match.group(1)
    records = parse(body.get("csv"))
    apply = "confirm" in body
    with core.database() as db:
        db.execute("BEGIN IMMEDIATE" if apply else "BEGIN")
        profile = core.read(db, brand)
        changes, summary = plan(db, brand, records)
        # Bind the preview to both requested fields and their effective prior values.
        # Authentication is enforced by the dashboard before this route is called.
        context = [brand, profile["name"], records, changes]
        token = hashlib.sha256(json.dumps(context, sort_keys=True).encode()).hexdigest()
        if apply:
            if changes and body["confirm"] != token:
                raise ValueError(
                    "Preview has changed. Check the updated totals before applying."
                )
            commit(db, brand, changes)
            return {"updated": len(changes)}
        return {
            "rows": len(records),
            "changes": changes,
            "summary": summary,
            "token": token,
        }
