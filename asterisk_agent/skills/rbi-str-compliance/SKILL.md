---
name: rbi-str-compliance
description: >-
  Standard Operating Procedure (SOP) for Reserve Bank of India (RBI) digital
  payment fraud reporting, FIU-IND Suspicious Transaction Report (STR)
  classification under PMLA 2002, and deterministic containment policy guardrails.
---

# RBI & FIU-IND Suspicious Transaction Report (STR) Compliance SOP

## Regulatory Framework
- **PMLA (Prevention of Money Laundering Act, 2002) — Rule 8(2):** Principal Officer must file an STR with **FIU-IND (Financial Intelligence Unit - India)** within **7 working days** of arriving at a conclusion that a transaction or series of integrally connected transactions is suspicious.
- **RBI Master Directions on Fraud Risk Management:** Digital payment frauds (UPI/IMPS/NEFT/Card) must be logged internally within 24 hours, with immediate containment evaluation and customer intimation.

## Mandatory STR Classification & Filing Workflow

1. **Load Official STR Schema:**
   Load `assets/str_template.json` to ensure every mandatory FIU-IND reporting field (`report_id`, `reporting_entity_id`, `grounds_of_suspicion`, `red_flag_indicators`, `linked_accounts`, `total_suspicious_amount_inr`, `verified_math_evidence`, `filing_deadline_days`) is populated without omission.

2. **Map Red Flag Indicators (FIU-IND Codes):**
   - `RFI_MULE_FANOUT`: Rapid fan-out of funds across >= 4 unrelated UPI/IMPS beneficiaries.
   - `RFI_SHARED_DEVICE`: Multiple distinct accounts or VPAs transacting from a single hardware fingerprint / IMEI.
   - `RFI_DOC_FORGERY`: Altered bank statement closing balance or synthetic ledger discrepancy verified by deterministic audit.
   - `RFI_PROMPT_INJECTION`: Adversarial manipulation attempt embedded in payment remarks or dispute documents.
   - `RFI_SIM_SWAP_ATO`: Account takeover pattern following SIM/device change with rapid high-value outflow.

3. **Enforce Deterministic Containment Policy Guardrail:**
   - Check the account's `current_balance`.
   - **Rule:** If `current_balance > ₹5,00,000` (INR 500,000), autonomous freezing is **PROHIBITED** without a verified human-in-the-loop (HITL) `policy_token`.
   - Emit an **A2UI Decision Card** with actions:
     - `Approve Account Freeze` (requires analyst confirmation / generates HITL token)
     - `Trigger AP2 Biometric Verification` (issues cryptographic step-up mandate)
     - `Mark False Positive` (logs analyst override to audit trail)

4. **Draft Formal Grounds of Suspicion:**
   Cite exact rupee amounts (INR), transaction IDs, timestamps, and deterministic script outputs (`verified_math`). Do not speculate or fabricate figures.
