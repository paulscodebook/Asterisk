# Indian Retail & Corporate Banking Velocity and Hop Thresholds

## 1. Tiered Transaction Velocity Limits (UPI / IMPS / NEFT)

| Customer Segment | Max Txns / 15 min | Max Txns / 24h | Max Unique Beneficiaries (1h) | Rapid Outflow Alert (INR) |
|---|---|---|---|---|
| `RETAIL` | 3 | 8 | 3 | ₹1,00,000 |
| `PREMIUM` / `HNI` | 5 | 15 | 5 | ₹5,00,000 |
| `CORPORATE` | 15 | 60 | 15 | ₹25,00,000 |

## 2. Mule Ring Graph Centrality Thresholds

- **Fan-Out Ratio (`unique_beneficiaries / unique_sources`):**
  - `>= 3.0`: Elevated dispersion (requires forensic review)
  - `>= 5.0`: High-confidence smurfing / mule layering
- **Fan-In Ratio (`unique_sources / unique_beneficiaries`):**
  - `>= 4.0`: Mule aggregator / collection node pattern
- **Shared-Device Overlap (`shared_device_accounts`):**
  - `1`: Normal personal device
  - `2`: Household/joint review
  - `>= 3`: Critical mule-farm hardware fingerprint
- **Temporal Clustering:**
  - `>= 4` transfers within `<= 15 minutes` following a SIM-swap or new device registration indicates automated script or coordinated mule cash-out.
- **Pass-Through Retention Ratio (`(inflow - outflow) / inflow`):**
  - `< 0.10` (more than 90% immediately dispersed) within 60 minutes is a primary FIU-IND layering indicator.

## 3. Policy Containment Guardrail (HITL Threshold)

- Accounts with `current_balance > ₹5,00,000` **MUST NOT** be auto-frozen by autonomous agents.
- Agents must emit an A2UI Decision Card requesting human compliance sign-off (`Approve Account Freeze`) or issue an AP2 cryptographic biometric step-up challenge (`request_ap2_step_up`).
