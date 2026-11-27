import React, { useEffect, useMemo, useRef, useState } from 'react';
import ForceGraph2D from 'react-force-graph-2d';

const NODE_COLORS = {
  source: '#38bdf8',   // Victim / Source Account (Cyan)
  device: '#f59e0b',   // Shared Device / IP Fingerprint (Amber)
  mule: '#ef4444',     // Mule Beneficiary / High-Risk Target (Pulsing Red)
  agent: '#a855f7',    // Active ADK Agents (Purple)
  skill: '#10b981',    // Active Skills & Model Armor (Emerald)
};

function formatINR(val) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '';
  return `₹${Number(val).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

function buildGraphData(result, payload) {
  if (!result) return { nodes: [], links: [] };

  const nodeMap = new Map();
  const links = [];

  const addNode = (id, label, kind, size = 7) => {
    if (!id || nodeMap.has(id)) return;
    nodeMap.set(id, {
      id,
      label,
      kind,
      color: NODE_COLORS[kind] || '#94a3b8',
      val: size,
    });
  };

  const addLink = (source, target, label = '', color = 'rgba(148, 163, 184, 0.35)') => {
    if (!source || !target || source === target) return;
    if (!nodeMap.has(source) || !nodeMap.has(target)) return;
    links.push({ source, target, label, color });
  };

  const accId = result.account_id || payload?.account_id || 'ACC_UNKNOWN';
  const txnId = result.transaction_id || payload?.transaction_id || 'TXN';
  const amount = payload?.amount_inr ?? result.str_draft?.total_suspicious_amount_inr;

  // 1. Source / Victim Account (Cyan)
  addNode(accId, `${accId} (Source)`, 'source', 10);

  // 2. Shared Device / Channel Fingerprint (Amber)
  const deviceId = payload?.device_id;
  if (deviceId) {
    addNode(deviceId, deviceId, 'device', 8);
    addLink(accId, deviceId, payload?.sim_swap_detected ? 'SIM SWAP' : 'DEVICE', 'rgba(245, 158, 11, 0.55)');
  }

  // 3. Scenario B: Mule Ring Transfers (Pulsing Red beneficiaries)
  const transfers = Array.isArray(payload?.transfers) ? payload.transfers : [];
  if (transfers.length > 0) {
    transfers.forEach((tx, idx) => {
      const dst = tx.to_vpa || tx.to_account || `mule_${idx + 1}`;
      addNode(dst, dst, 'mule', 8);
      addLink(accId, dst, formatINR(tx.amount), 'rgba(239, 68, 68, 0.65)');
      if (tx.device_id) {
        addNode(tx.device_id, tx.device_id, 'device', 8);
        addLink(tx.device_id, dst, 'SHARED ID', 'rgba(245, 158, 11, 0.4)');
      }
    });
  } else if (payload?.merchant_vpa || payload?.merchant_name) {
    // Scenario A or D: Merchant / Dispute Counterparty
    const merchId = payload.merchant_vpa || payload.merchant_name;
    const isBlocked = Boolean(result.security_alert?.active);
    addNode(merchId, merchId, isBlocked ? 'mule' : 'skill', 7);
    addLink(
      accId,
      merchId,
      isBlocked ? 'BLOCKED BY MODEL ARMOR' : formatINR(amount),
      isBlocked ? 'rgba(239, 68, 68, 0.75)' : 'rgba(16, 185, 129, 0.55)'
    );
  } else if (payload?.document_name) {
    // Scenario C: Forged Bank Statement PDF
    const docId = payload.document_name;
    const disc = result.verified_math?.closing_balance_discrepancy_inr;
    addNode(docId, docId, result.verified_math?.forgery_detected ? 'mule' : 'skill', 8);
    addLink(
      accId,
      docId,
      disc ? `DIFF +${formatINR(Math.abs(disc))}` : 'STATEMENT AUDIT',
      'rgba(239, 68, 68, 0.7)'
    );
  }

  // 4. Extract Active ADK Agents, Skills, and Model Armor from Live Trace
  const trace = Array.isArray(result.trace) ? result.trace : [];
  let prevAgentId = null;

  trace.forEach((step) => {
    const actor = step.actor || '';
    if (step.stage === 'GUARDRAIL') {
      const maId = 'Model Armor';
      addNode(maId, 'Model Armor', 'skill', 9);
      addLink(
        maId,
        accId,
        step.status === 'blocked' ? 'BLOCKED BY MODEL ARMOR' : 'SANITIZED',
        step.status === 'blocked' ? 'rgba(239, 68, 68, 0.85)' : 'rgba(16, 185, 129, 0.5)'
      );
      prevAgentId = maId;
    } else if (step.stage === 'AGENT') {
      const agentName = actor.split(' ')[0];
      addNode(agentName, agentName, 'agent', 9);
      if (prevAgentId) {
        addLink(prevAgentId, agentName, step.status === 'escalated' ? 'ESCALATE' : 'HANDOFF', 'rgba(168, 85, 247, 0.55)');
      } else {
        addLink(agentName, accId, step.status.toUpperCase(), 'rgba(168, 85, 247, 0.55)');
      }
      if (agentName === 'triage_sentinel' && step.status === 'cleared') {
        addLink(agentName, accId, `CLEARED ${formatINR(amount)}`, 'rgba(16, 185, 129, 0.65)');
      }
      prevAgentId = agentName;
    } else if (step.stage === 'SKILL') {
      const skillName = step.detail?.skill || (step.action.includes('rbi-str-compliance') ? 'rbi-str-compliance' : 'domain-skill');
      addNode(skillName, skillName, 'skill', 8);
      if (prevAgentId) {
        addLink(prevAgentId, skillName, 'SKILL.md', 'rgba(16, 185, 129, 0.6)');
      }
      addLink(skillName, accId, 'SOP AUDIT', 'rgba(16, 185, 129, 0.35)');
    } else if (step.stage === 'SCRIPT') {
      const scriptLabel = step.action.includes('graph_centrality')
        ? 'graph_centrality.py'
        : 'verify_ledger_math.py';
      addNode(scriptLabel, scriptLabel, 'skill', 8);
      if (prevAgentId) {
        addLink(prevAgentId, scriptLabel, 'VERIFIED MATH', 'rgba(16, 185, 129, 0.7)');
      }
      addLink(scriptLabel, accId, txnId, 'rgba(56, 189, 248, 0.4)');
    }
  });

  return { nodes: Array.from(nodeMap.values()), links };
}

export default function MuleGraphView({ result, payload }) {
  const containerRef = useRef(null);
  const fgRef = useRef(null);
  const [width, setWidth] = useState(640);

  const graphData = useMemo(() => buildGraphData(result, payload), [result, payload]);

  useEffect(() => {
    if (!containerRef.current) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        if (w > 100) setWidth(w);
      }
    });
    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!fgRef.current || graphData.nodes.length === 0) return;
    const timer = setTimeout(() => {
      try {
        fgRef.current.zoomToFit(450, 48);
      } catch {
        // ignore if canvas not mounted
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [graphData]);

  return (
    <div className="graph-panel">
      <div className="graph-header">
        <div>
          <h3 className="graph-title">Obsidian-Style Fraud &amp; Agent Network Graph</h3>
          <div className="graph-legend">
            <span><i style={{ background: NODE_COLORS.source }} /> Source Account</span>
            <span><i style={{ background: NODE_COLORS.device }} /> Device / Fingerprint</span>
            <span><i style={{ background: NODE_COLORS.mule }} /> Mule / Threat</span>
            <span><i style={{ background: NODE_COLORS.agent }} /> ADK Agent</span>
            <span><i style={{ background: NODE_COLORS.skill }} /> Skill / Model Armor</span>
          </div>
        </div>
        <button
          className="btn btn-secondary"
          style={{ padding: '5px 10px', fontSize: 11 }}
          onClick={() => fgRef.current?.zoomToFit(400, 48)}
        >
          Fit Graph
        </button>
      </div>

      <div className="graph-canvas-wrap" ref={containerRef}>
        <ForceGraph2D
          ref={fgRef}
          width={width}
          height={340}
          graphData={graphData}
          backgroundColor="#0b1120"
          cooldownTicks={90}
          linkColor={(l) => l.color || 'rgba(148, 163, 184, 0.35)'}
          linkWidth={1.6}
          linkDirectionalParticles={3}
          linkDirectionalParticleSpeed={0.006}
          linkDirectionalParticleWidth={2.5}
          linkDirectionalParticleColor={(l) =>
            l.label?.includes('BLOCKED') || l.label?.startsWith('₹') ? '#f87171' : '#38bdf8'
          }
          linkCanvasObjectMode={() => 'after'}
          linkCanvasObject={(link, ctx, globalScale) => {
            if (!link.label) return;
            const start = link.source;
            const end = link.target;
            if (typeof start !== 'object' || typeof end !== 'object') return;
            const midX = (start.x + end.x) / 2;
            const midY = (start.y + end.y) / 2;
            const fontSize = Math.max(8, 10 / globalScale);
            ctx.save();
            ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            const textW = ctx.measureText(link.label).width;
            ctx.fillStyle = 'rgba(11, 17, 32, 0.82)';
            ctx.fillRect(midX - textW / 2 - 3, midY - fontSize / 2 - 1.5, textW + 6, fontSize + 3);
            ctx.fillStyle = link.label.includes('BLOCKED') ? '#fca5a5' : '#cbd5e1';
            ctx.fillText(link.label, midX, midY);
            ctx.restore();
          }}
          nodeCanvasObject={(node, ctx, globalScale) => {
            const baseR = node.val ? Math.sqrt(node.val) * 2.2 : 5.5;
            const isMule = node.kind === 'mule';
            const pulse = isMule ? 1 + 0.22 * Math.sin(Date.now() / 240) : 1;
            const r = baseR * pulse;

            ctx.save();
            // Subtle Obsidian glow ring
            if (isMule) {
              ctx.beginPath();
              ctx.arc(node.x, node.y, r + 4, 0, 2 * Math.PI, false);
              ctx.fillStyle = 'rgba(239, 68, 68, 0.20)';
              ctx.fill();
            }

            ctx.shadowColor = node.color;
            ctx.shadowBlur = isMule ? 16 : 10;
            ctx.beginPath();
            ctx.arc(node.x, node.y, r, 0, 2 * Math.PI, false);
            ctx.fillStyle = node.color;
            ctx.fill();

            ctx.shadowBlur = 0;
            ctx.lineWidth = 1.2 / globalScale;
            ctx.strokeStyle = '#0b1120';
            ctx.stroke();

            // Crisp Obsidian-style label directly below node
            const fontSize = Math.max(9, 11 / globalScale);
            ctx.font = `500 ${fontSize}px -apple-system, BlinkMacSystemFont, sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            ctx.fillStyle = '#e2e8f0';
            ctx.fillText(node.label || node.id, node.x, node.y + r + 3);
            ctx.restore();
          }}
          nodePointerAreaPaint={(node, color, ctx) => {
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(node.x, node.y, 10, 0, 2 * Math.PI, false);
            ctx.fill();
          }}
        />
      </div>
    </div>
  );
}
