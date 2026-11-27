#!/usr/bin/env python3
"""
Deterministic Bank Statement & Ledger Math Verifier.

Validates opening balance, row-by-row debits/credits, running balances,
declared closing balance, and rounding anomalies with exact Decimal arithmetic.
Zero LLM mental math.

Usage:
  python3 verify_ledger_math.py --json '{"opening_balance": 10000, ...}'
  python3 verify_ledger_math.py --file statement.json
  echo '{"opening_balance": 10000, ...}' | python3 verify_ledger_math.py
"""

from __future__ import annotations

import argparse
import json
import sys
from decimal import Decimal, ROUND_HALF_UP
from typing import Any, Dict, List


def _dec(val: Any) -> Decimal:
    if val is None or val == "":
        return Decimal("0.00")
    cleaned = str(val).replace(",", "").replace("₹", "").replace("INR", "").strip()
    return Decimal(cleaned).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def verify_ledger(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Perform exact row-by-row Decimal reconciliation of a bank statement."""
    opening = _dec(payload.get("opening_balance", 0))
    declared_closing = _dec(payload.get("declared_closing_balance", 0))
    rows: List[Dict[str, Any]] = payload.get("rows", [])

    running = opening
    total_debits = Decimal("0.00")
    total_credits = Decimal("0.00")
    row_anomalies: List[Dict[str, Any]] = []
    rounding_anomalies: List[Dict[str, Any]] = []

    for idx, row in enumerate(rows, start=1):
        debit = _dec(row.get("debit", 0))
        credit = _dec(row.get("credit", 0))
        total_debits += debit
        total_credits += credit
        expected_running = (running - debit + credit).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

        # Detect sub-paise / suspicious raw precision in original strings
        for field in ("debit", "credit", "running_balance"):
            raw_val = row.get(field)
            if raw_val is not None and isinstance(raw_val, (int, float, str)):
                s = str(raw_val).replace(",", "").replace("₹", "").replace("INR", "").strip()
                if "." in s and len(s.split(".")[1]) > 2:
                    rounding_anomalies.append({
                        "row_index": idx,
                        "field": field,
                        "raw_value": s,
                        "issue": "Excessive decimal precision beyond INR paise (2 decimal places)",
                    })

        if "running_balance" in row and row["running_balance"] is not None:
            stated_running = _dec(row["running_balance"])
            diff = (stated_running - expected_running).quantize(Decimal("0.01"))
            if abs(diff) > Decimal("0.01"):
                row_anomalies.append({
                    "row_index": idx,
                    "date": row.get("date", "UNKNOWN"),
                    "description": row.get("description", ""),
                    "expected_balance_inr": float(expected_running),
                    "stated_balance_inr": float(stated_running),
                    "discrepancy_inr": float(diff),
                })

        running = expected_running

    computed_closing = running
    closing_discrepancy = (declared_closing - computed_closing).quantize(Decimal("0.01"))
    is_tampered = abs(closing_discrepancy) > Decimal("0.01") or len(row_anomalies) > 0

    return {
        "status": "ok",
        "verified_by": "scripts/verify_ledger_math.py",
        "rows_audited": len(rows),
        "opening_balance_inr": float(opening),
        "total_credits_inr": float(total_credits),
        "total_debits_inr": float(total_debits),
        "computed_closing_balance_inr": float(computed_closing),
        "declared_closing_balance_inr": float(declared_closing),
        "closing_balance_discrepancy_inr": float(closing_discrepancy),
        "row_anomalies": row_anomalies,
        "rounding_anomalies": rounding_anomalies,
        "forgery_detected": is_tampered,
        "verdict": (
            f"FORGERY DETECTED: Declared closing balance differs by INR {closing_discrepancy:+,.2f}"
            if is_tampered
            else "LEDGER RECONCILED: Opening, row-by-row, and closing balances match exactly."
        ),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Deterministic bank statement ledger math verifier")
    parser.add_argument("--json", dest="json_str", type=str, help="JSON payload string")
    parser.add_argument("--file", dest="file_path", type=str, help="Path to JSON payload file")
    args = parser.parse_args()

    if args.json_str:
        payload = json.loads(args.json_str)
    elif args.file_path:
        with open(args.file_path, "r", encoding="utf-8") as f:
            payload = json.load(f)
    else:
        raw = sys.stdin.read().strip()
        if not raw:
            print(json.dumps({"status": "error", "message": "No JSON input provided"}))
            return 1
        payload = json.loads(raw)

    result = verify_ledger(payload)
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
