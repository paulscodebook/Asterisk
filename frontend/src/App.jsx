import React, { useEffect, useRef, useState } from 'react';
import ScrollGraphCanvas from './ScrollGraphCanvas.jsx';
import TitaniumHero from './TitaniumHero.jsx';

const API_BASE = '';

export default function App() {
  const consoleRef = useRef(null);
  const [health, setHealth] = useState(null);
  const [scenarios, setScenarios] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [payloadText, setPayloadText] = useState('');
  const [activePayload, setActivePayload] = useState(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [actionFeedback, setActionFeedback] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    fetch(`${API_BASE}/api/health`)
      .then((r) => r.json())
      .then(setHealth)
      .catch(() => setHealth({ status: 'offline' }));

    fetch(`${API_BASE}/api/scenarios`)
      .then((r) => r.json())
      .then((d) => setScenarios(d.scenarios || []))
      .catch(() => {});
  }, []);

  async function runScenario(scenario) {
    setSelectedId(scenario.id);
    setPayloadText(JSON.stringify(scenario.payload, null, 2));
    setActivePayload(scenario.payload);
    setActionFeedback(null);
    setError(null);
    setLoading(true);
    try {
      const resp = await fetch(`${API_BASE}/api/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenario_id: scenario.id, payload: scenario.payload }),
      });
      const data = await resp.json();
      setResult(data);
    } catch (e) {
      setError(`Backend request failed: ${e.message}`);
    } finally {
      setLoading(false);
    }
  }

  async function runCustomPayload() {
    setActionFeedback(null);
    setError(null);
    setLoading(true);
    try {
      const parsed = JSON.parse(payloadText);
      setActivePayload(parsed);
      const resp = await fetch(`${API_BASE}/api/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload: parsed }),
      });
      const data = await resp.json();
      setResult(data);
    } catch (e) {
      setError(`Invalid JSON or request error: ${e.message}`);
    } finally {
      setLoading(false);
    }
  }

  async function triggerAction(actionId) {
    if (!result) return;
    setActionFeedback(null);
    try {
      const resp = await fetch(`${API_BASE}/api/actions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action_id: actionId,
          account_id: result.account_id,
          transaction_id: result.transaction_id,
          amount_inr: result.str_draft?.total_suspicious_amount_inr || 0,
        }),
      });
      const data = await resp.json();
      setActionFeedback(data);
    } catch (e) {
      setError(`Action failed: ${e.message}`);
    }
  }

  const card = result?.a2ui_card;

  function scrollToConsole() {
    consoleRef.current?.scrollIntoView({ behavior: 'smooth' });
  }

  return (
    <>
      <TitaniumHero onEnterConsole={scrollToConsole} />
      <div className="app-shell" ref={consoleRef}>
        <header className="topbar">
        <div className="brand">
          <div className="brand-mark">*</div>
          <div>
            <h1>Asterisk — Autonomous Banking Fraud &amp; Compliance</h1>
            <p>Google ADK Multi-Agent Stack • Gemini 3.1 Pro + Flash • SkillToolset • Core Banking MCP • Model Armor</p>
          </div>
        </div>
        <div className="status-pills">
          <span className={`pill ${health?.status === 'ok' ? 'online' : ''}`}>
            <span className="dot" />
            {health?.status === 'ok' ? `ADK Online (${health.root_agent})` : 'Connecting...'}
          </span>
          <a
            className="pill link"
            href="/.well-known/agent-card.json"
            target="_blank"
            rel="noreferrer"
          >
            A2A Agent Card ↗
          </a>
        </div>
      </header>

      <main className="split-grid">
        {/* LEFT PANEL: RED TEAM / SIMULATOR */}
        <section className="panel">
          <div className="panel-header">
            <span className="panel-title red">Red Team • Live Attack &amp; Txn Simulator</span>
            <span className="pill">4 Scenarios</span>
          </div>

          <div className="scenario-list">
            {scenarios.map((sc) => (
              <button
                key={sc.id}
                className={`scenario-btn ${selectedId === sc.id ? 'active' : ''}`}
                onClick={() => runScenario(sc)}
                disabled={loading}
              >
                <div className="scenario-top">
                  <span className="scenario-code">{sc.code} • {sc.tag}</span>
                  <span className={`badge ${sc.severity}`}>{sc.severity}</span>
                </div>
                <div className="scenario-name">{sc.title}</div>
                <div className="scenario-sub">{sc.subtitle}</div>
              </button>
            ))}
          </div>

          <div className="payload-box">
            <label htmlFor="payload-editor">Live Payload Inspector (Editable JSON)</label>
            <textarea
              id="payload-editor"
              className="payload-editor"
              value={payloadText}
              onChange={(e) => setPayloadText(e.target.value)}
              placeholder="Click a scenario above or paste custom banking transaction JSON..."
            />
            <button
              className="btn btn-primary"
              onClick={runCustomPayload}
              disabled={loading || !payloadText.trim()}
            >
              {loading ? 'Running ADK Pipeline...' : 'Execute Custom Payload'}
            </button>
          </div>
        </section>

        {/* RIGHT PANEL: BLUE TEAM / ANALYST COMMAND CENTER */}
        <section className="panel">
          <div className="panel-header">
            <span className="panel-title blue">Blue Team • Analyst Command Center</span>
            {result && (
              <span className="pill">
                Latency: {result.latency_ms} ms • {result.transaction_id}
              </span>
            )}
          </div>

          {error && (
            <div className="alert-banner">
              <h3>Execution Error</h3>
              <p>{error}</p>
            </div>
          )}

          {/* Always-live Ambient Dust -> Obsidian Threat Spotlight Graph */}
          <ScrollGraphCanvas result={result} payload={activePayload} />

          {!result && !loading && (
            <div className="empty-state">
              <div>
                <h2 style={{ marginBottom: 8, color: '#e6edf7' }}>Select a Red Team Scenario to Begin</h2>
                <p>
                  Trigger Scenarios A–D on the left to illuminate the live threat subgraph,
                  observe Model Armor blocking, ADK multi-agent delegation, deterministic Python
                  skill verification, and interactive A2UI compliance containment.
                </p>
              </div>
            </div>
          )}

          {result && (
            <>
              {/* Model Armor Security Alert Banner */}
              {result.security_alert?.active && (
                <div className="alert-banner" role="alert">
                  <h3>MODEL ARMOR SECURITY ALERT — PROMPT INJECTION BLOCKED</h3>
                  <p>{result.security_alert.message}</p>
                  <p>
                    <strong>Matched Rules:</strong> {result.security_alert.matched_rules.join(', ')}
                  </p>
                </div>
              )}

              {/* Interactive A2UI Risk Decision Card */}
              {card && (
                <div className="a2ui-card">
                  <div className="a2ui-header">
                    <div>
                      <span className={`badge ${card.severity}`}>{card.severity} • A2UI DECISION CARD</span>
                      <h2 style={{ fontSize: 17, marginTop: 6 }}>{card.title}</h2>
                      <p style={{ fontSize: 12.5, color: '#8ea1be', marginTop: 2 }}>{card.subtitle}</p>
                    </div>
                    <div className="score-chip">
                      <div
                        className="num"
                        style={{
                          color:
                            card.risk_score >= 80
                              ? '#f87171'
                              : card.risk_score >= 40
                              ? '#fbbf24'
                              : '#4ade80',
                        }}
                      >
                        {card.risk_score}
                      </div>
                      <div className="lbl">Risk / 100</div>
                    </div>
                  </div>

                  <p style={{ fontSize: 13 }}>{result.verdict?.justification}</p>

                  {card.verified_math_badge && (
                    <div className="verified-math">
                      <div className="verified-math-title">
                        VERIFIED MATH ({card.verified_math_badge.script})
                      </div>
                      <div>{card.verified_math_badge.headline}</div>
                    </div>
                  )}

                  {card.hitl_policy_note && (
                    <div className="hitl-note">{card.hitl_policy_note}</div>
                  )}

                  <div className="action-row">
                    {(card.actions || []).map((act) => (
                      <button
                        key={act.id}
                        className={`btn btn-${act.style || 'secondary'}`}
                        onClick={() => triggerAction(act.id)}
                      >
                        {act.label}
                      </button>
                    ))}
                  </div>

                  {actionFeedback && (
                    <div className="action-feedback">
                      {JSON.stringify(actionFeedback, null, 2)}
                    </div>
                  )}
                </div>
              )}

              {/* Live Observability Trace */}
              <div>
                <h3 style={{ fontSize: 13, marginBottom: 8, color: '#7dd3fc', textTransform: 'uppercase' }}>
                  Live Observability Trace ({result.trace?.length || 0} Steps)
                </h3>
                <div className="trace-list">
                  {(result.trace || []).map((step) => (
                    <div key={step.step} className={`trace-item stage-${step.stage}`}>
                      <div className="trace-meta">
                        <span>
                          <strong>[{step.stage}]</strong> {step.actor}
                        </span>
                        <span>{step.elapsed_ms} ms • {step.status.toUpperCase()}</span>
                      </div>
                      <div>{step.action}</div>
                    </div>
                  ))}
                </div>
              </div>

              {/* FIU-IND STR Draft Preview */}
              {result.str_draft && (
                <div>
                  <h3 style={{ fontSize: 13, marginBottom: 8, color: '#fcd34d', textTransform: 'uppercase' }}>
                    Draft FIU-IND Suspicious Transaction Report ({result.str_draft.report_id})
                  </h3>
                  <pre className="code-block">
                    {JSON.stringify(result.str_draft, null, 2)}
                  </pre>
                </div>
              )}
            </>
          )}
        </section>
      </main>
      </div>
    </>
  );
}
