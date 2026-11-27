import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
} from 'd3-force';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function easeOutCubic(t) {
  const c = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - c, 3);
}

function formatINR(val) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '';
  return `₹${Number(val).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

const COLORS = {
  centralTxn: '#8b5cf6', // Glowing purple — Central Flagged Transaction
  threat: '#dc2626',     // Large crimson red — Primary Threat / Risk Vector
  safe: '#10b981',       // Emerald — Routine cleared / Verified
  signal: '#f59e0b',     // Amber — Behavioral / Device / Geo Signal
  signalSlate: '#334155',// Dark slate — Secondary behavioral node
  entity: '#0284c7',     // Cyan/blue — Linked Account & Customer entities
  edgeIndigo: '#6366f1', // Indigo active edge
  edgeRed: '#ef4444',    // Crimson active edge
};

function buildBackgroundConstellation() {
  const rand = mulberry32(4207);
  const nodes = [];
  const links = [];

  // 144 realistic dimmed background banking nodes
  for (let i = 0; i < 64; i++) {
    const id = `TXN_${String(21 + i * 15).padStart(6, '0')}`;
    nodes.push({ id, label: id, role: 'bg_txn', isActive: false, radius: 3.1 });
  }
  for (let i = 0; i < 44; i++) {
    const id = `ACC_${String(10 + i * 4).padStart(6, '0')}`;
    nodes.push({ id, label: id, role: 'bg_acc', isActive: false, radius: 3.6 });
  }
  for (let i = 0; i < 36; i++) {
    const id = `CUST_${String(11 + i * 2).padStart(5, '0')}`;
    nodes.push({ id, label: id, role: 'bg_cust', isActive: false, radius: 3.3 });
  }

  // Sparse realistic mesh edges between background TXNs -> ACCs -> CUSTs
  for (let i = 0; i < 64; i++) {
    const accIdx = 64 + Math.floor(rand() * 44);
    links.push({ source: nodes[i].id, target: nodes[accIdx].id, isActive: false, label: '' });
    if (rand() > 0.55) {
      const peerTxn = Math.floor(rand() * 64);
      if (peerTxn !== i) {
        links.push({ source: nodes[i].id, target: nodes[peerTxn].id, isActive: false, label: '' });
      }
    }
  }
  for (let i = 0; i < 44; i++) {
    const custIdx = 108 + Math.floor(rand() * 36);
    links.push({ source: nodes[64 + i].id, target: nodes[custIdx].id, isActive: false, label: '' });
  }

  return { nodes, links };
}

function buildThreatSubgraph(result, payload) {
  const nodes = [];
  const links = [];
  const seen = new Set();

  const addNode = (id, label, role, color, radius, bold = false) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    nodes.push({ id, label, role, color, radius, bold, isActive: true });
  };

  const addLink = (source, target, label = '', color = COLORS.edgeIndigo, isThreat = false) => {
    if (!source || !target || source === target) return;
    if (!seen.has(source) || !seen.has(target)) return;
    links.push({ source, target, label, color, isThreat, isActive: true });
  };

  if (!result) {
    // Default idle spotlight preview (inspired by TXN_0000255)
    addNode('TXN_000255', 'TXN_000255', 'central_txn', COLORS.centralTxn, 11, true);
    addNode('High Risk Transactions', 'High Risk Transactions', 'threat', COLORS.threat, 13, true);
    addNode('ACC_000099', 'ACC_000099', 'entity', COLORS.entity, 8.5, false);
    addNode('CUST_00071', 'CUST_00071', 'entity', COLORS.entity, 8.5, false);
    addNode('Unrecognized New Device', 'Unrecognized New Device', 'signal', COLORS.signal, 8, false);
    addNode('Cross-Border Transaction', 'Cross-Border Transaction', 'signal', COLORS.signalSlate, 8, false);

    addLink('TXN_000255', 'High Risk Transactions', 'RISK 0.70', COLORS.edgeRed, true);
    addLink('TXN_000255', 'ACC_000099', 'ACCOUNT', COLORS.edgeIndigo, false);
    addLink('ACC_000099', 'CUST_00071', 'OWNER', COLORS.edgeIndigo, false);
    addLink('TXN_000255', 'Unrecognized New Device', 'DEVICE', COLORS.edgeRed, true);
    addLink('TXN_000255', 'Cross-Border Transaction', 'GEO IP', COLORS.edgeIndigo, false);
    return { nodes, links };
  }

  const txnId = result.transaction_id || payload?.transaction_id || 'TXN_ACTIVE';
  const accId = result.account_id || payload?.account_id || 'ACC_ACTIVE';
  const custId = payload?.customer_id || result.str_draft?.customer_id || 'CUST_00001';
  const isFraud = Boolean(result.verdict?.is_fraud);
  const isBlocked = Boolean(result.security_alert?.active);
  const amount = payload?.amount_inr ?? result.str_draft?.total_suspicious_amount_inr;

  // 1. Central Flagged Transaction Node (Glowing Purple)
  addNode(txnId, txnId, 'central_txn', COLORS.centralTxn, 12, true);

  // 2. Linked Account & Customer Entities (Cyan/Blue)
  addNode(accId, accId, 'entity', COLORS.entity, 9, false);
  addNode(custId, custId, 'entity', COLORS.entity, 8.5, false);
  addLink(txnId, accId, formatINR(amount) || 'ACCOUNT', COLORS.edgeIndigo, false);
  addLink(accId, custId, 'CUSTOMER', COLORS.edgeIndigo, false);

  // 3. Primary Threat / Risk Vector Node (Large Crimson Red)
  if (isBlocked) {
    addNode('Prompt Injection Blocked', 'Prompt Injection Blocked', 'threat', COLORS.threat, 14, true);
    addNode('Model Armor Firewall', 'Model Armor Firewall', 'signal', COLORS.signal, 9, false);
    addLink(txnId, 'Prompt Injection Blocked', 'BLOCKED BY MODEL ARMOR', COLORS.edgeRed, true);
    addLink('Model Armor Firewall', txnId, 'SANITIZED', COLORS.edgeRed, true);
  } else if (Array.isArray(payload?.transfers) && payload.transfers.length > 0) {
    addNode('Mule Ring Velocity', 'Mule Ring Velocity', 'threat', COLORS.threat, 14, true);
    addLink(
      txnId,
      'Mule Ring Velocity',
      `FAN-OUT ${result.verified_math?.fan_out_ratio || 6}x`,
      COLORS.edgeRed,
      true
    );

    const devId = payload.device_id || 'DEV_MULE_SIMSWAP_99';
    addNode(`Shared Device ${devId}`, `Shared Device ${devId}`, 'signal', COLORS.signal, 9.5, false);
    addLink(txnId, `Shared Device ${devId}`, 'SIM SWAP ATO', COLORS.edgeRed, true);

    payload.transfers.forEach((tx, idx) => {
      const dst = tx.to_vpa || `vpa_mule_${idx + 1}`;
      addNode(dst, dst, 'threat', COLORS.threat, 7.5, false);
      addLink(accId, dst, formatINR(tx.amount), COLORS.edgeRed, true);
      addLink(`Shared Device ${devId}`, dst, '', COLORS.edgeIndigo, false);
    });
  } else if (payload?.statement_ledger || payload?.document_name) {
    const disc = result.verified_math?.closing_balance_discrepancy_inr || 0;
    addNode('Forged Closing Balance', 'Forged Closing Balance', 'threat', COLORS.threat, 14, true);
    addNode(payload.document_name || 'Bank_Statement.pdf', payload.document_name || 'Bank_Statement.pdf', 'signal', COLORS.signal, 9, false);
    addLink(txnId, 'Forged Closing Balance', `DIFF +${formatINR(Math.abs(disc))}`, COLORS.edgeRed, true);
    addLink(txnId, payload.document_name || 'Bank_Statement.pdf', 'LEDGER AUDIT', COLORS.edgeIndigo, false);
  } else if (!isFraud) {
    addNode('Cleared by Triage Sentinel', 'Cleared by Triage Sentinel', 'safe', COLORS.safe, 12, true);
    addNode(payload?.merchant_name || 'Verified Merchant', payload?.merchant_name || 'Verified Merchant', 'signal', COLORS.signalSlate, 8, false);
    addLink(txnId, 'Cleared by Triage Sentinel', `SAFE ${formatINR(amount)}`, COLORS.edgeIndigo, false);
    addLink(accId, payload?.merchant_name || 'Verified Merchant', formatINR(amount), COLORS.edgeIndigo, false);
  } else {
    addNode('High Risk Transactions', 'High Risk Transactions', 'threat', COLORS.threat, 13, true);
    addLink(txnId, 'High Risk Transactions', `SCORE ${result.verdict?.risk_score || 90}`, COLORS.edgeRed, true);
  }

  // 4. Add Active ADK Agent / Skill Signal Nodes from trace
  const trace = Array.isArray(result.trace) ? result.trace : [];
  trace.forEach((step) => {
    if (step.stage === 'SKILL' && step.detail?.skill) {
      const sk = step.detail.skill;
      addNode(sk, sk, 'signal', COLORS.signalSlate, 8, false);
      addLink(txnId, sk, 'SKILL.md', COLORS.edgeIndigo, false);
    }
  });

  return { nodes, links };
}

export default function ScrollGraphCanvas({ result, payload }) {
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const [size, setSize] = useState({ width: 720, height: 390 });
  const [focusGraph, setFocusGraph] = useState(true);
  const [lightTheme, setLightTheme] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState(null);

  const hoverNodeRef = useRef(null);
  const selectedNodeRef = useRef(null);
  const morphRef = useRef(1.0);
  const targetMorphRef = useRef(1.0);
  const nodesRef = useRef([]);
  const linksRef = useRef([]);

  useEffect(() => {
    selectedNodeRef.current = selectedNodeId;
  }, [selectedNodeId]);

  // Reset node lock when scenario changes and ensure graph snaps into focus
  useEffect(() => {
    setSelectedNodeId(null);
    if (result) {
      setFocusGraph(true);
    }
  }, [result]);

  const bgConstellation = useMemo(() => buildBackgroundConstellation(), []);
  const threatSubgraph = useMemo(() => buildThreatSubgraph(result, payload), [result, payload]);

  // Responsive container sizing
  useEffect(() => {
    if (!containerRef.current) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        if (w > 120) {
          setSize({ width: w, height: 390 });
        }
      }
    });
    ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, []);

  // Build deterministic d3-force layout whenever subgraph or canvas size changes
  useEffect(() => {
    const rand = mulberry32(9913);
    const { width, height } = size;
    const cx = width / 2;
    const cy = height / 2;

    const mergedNodes = [
      ...bgConstellation.nodes.map((n) => ({
        ...n,
        dx: rand() * width,
        dy: rand() * height,
        phase: rand() * Math.PI * 2,
        speed: 0.4 + rand() * 0.8,
        x: cx + (rand() - 0.5) * width * 0.88,
        y: cy + (rand() - 0.5) * height * 0.82,
      })),
      ...threatSubgraph.nodes.map((n, idx) => {
        const angle = (idx / Math.max(1, threatSubgraph.nodes.length)) * Math.PI * 2;
        const dist = n.role === 'central_txn' ? 0 : 88;
        return {
          ...n,
          dx: rand() * width,
          dy: rand() * height,
          phase: rand() * Math.PI * 2,
          speed: 0.6 + rand() * 0.6,
          x: cx + Math.cos(angle) * dist,
          y: cy + Math.sin(angle) * dist,
          fx: n.role === 'central_txn' ? cx : undefined,
          fy: n.role === 'central_txn' ? cy : undefined,
        };
      }),
    ];

    const nodeById = new Map(mergedNodes.map((n) => [n.id, n]));
    const mergedLinks = [
      ...bgConstellation.links.map((l) => ({ ...l })),
      ...threatSubgraph.links.map((l) => ({ ...l })),
    ].filter((l) => nodeById.has(l.source) && nodeById.has(l.target));

    const sim = forceSimulation(mergedNodes)
      .force(
        'link',
        forceLink(mergedLinks)
          .id((d) => d.id)
          .distance((l) => (l.isActive ? 105 : 46))
          .strength((l) => (l.isActive ? 0.9 : 0.18))
      )
      .force('charge', forceManyBody().strength((d) => (d.isActive ? -280 : -24)))
      .force('center', forceCenter(cx, cy))
      .force('x', forceX(cx).strength((d) => (d.isActive ? 0.08 : 0.04)))
      .force('y', forceY(cy).strength((d) => (d.isActive ? 0.12 : 0.05)))
      .force('collide', forceCollide().radius((d) => (d.isActive ? d.radius + 22 : d.radius + 6)))
      .stop();

    for (let i = 0; i < 160; i++) {
      sim.tick();
    }

    // Clamp settled graph positions inside viewport padding
    const padX = 56;
    const padY = 40;
    mergedNodes.forEach((n) => {
      n.gx = Math.max(padX, Math.min(width - padX, n.x));
      n.gy = Math.max(padY, Math.min(height - padY, n.y));
    });

    nodesRef.current = mergedNodes;
    linksRef.current = mergedLinks;

    return () => {
      sim.stop();
    };
  }, [bgConstellation, threatSubgraph, size]);

  // Scroll listener -> updates targetMorphRef smoothly
  useEffect(() => {
    const updateTarget = () => {
      if (focusGraph) {
        targetMorphRef.current = 1.0;
        return;
      }
      const scrollThreshold = Math.max(window.innerHeight * 0.85, 450);
      const raw = Math.min(1, Math.max(0, window.scrollY / scrollThreshold));
      targetMorphRef.current = raw;
    };

    updateTarget();
    window.addEventListener('scroll', updateTarget, { passive: true });
    return () => window.removeEventListener('scroll', updateTarget);
  }, [focusGraph]);

  // 60fps HTML5 Canvas Render Loop + Pointer Interaction
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size.width * dpr;
    canvas.height = size.height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    let rafId = 0;

    const getNeighbors = (targetId) => {
      const set = new Set([targetId]);
      for (const l of linksRef.current) {
        const s = typeof l.source === 'object' ? l.source.id : l.source;
        const t = typeof l.target === 'object' ? l.target.id : l.target;
        if (s === targetId) set.add(t);
        if (t === targetId) set.add(s);
      }
      return set;
    };

    const render = (now) => {
      const tSec = now * 0.001;
      // Smooth lerp toward scroll / focus target
      morphRef.current += (targetMorphRef.current - morphRef.current) * 0.09;
      const eased = easeOutCubic(morphRef.current);

      const bgFill = lightTheme ? '#f8fafc' : '#0b1120';
      const bgNodeColor = lightTheme ? '#94a3b8' : '#64748b';
      const bgLineColor = lightTheme ? 'rgba(100, 116, 139, 0.14)' : 'rgba(148, 163, 184, 0.14)';
      const labelTextColor = lightTheme ? '#0f172a' : '#e2e8f0';
      const pillBgColor = lightTheme ? 'rgba(248, 250, 252, 0.88)' : 'rgba(11, 17, 32, 0.85)';

      ctx.clearRect(0, 0, size.width, size.height);
      ctx.fillStyle = bgFill;
      ctx.fillRect(0, 0, size.width, size.height);

      const nodes = nodesRef.current;
      const links = linksRef.current;

      // Interpolate current positions between ambient dust and structured force graph
      for (const n of nodes) {
        const driftX = Math.sin(tSec * n.speed + n.phase) * 14 * (1 - eased);
        const driftY = Math.cos(tSec * n.speed * 0.85 + n.phase) * 10 * (1 - eased);
        n.cx = n.dx + driftX + (n.gx - (n.dx + driftX)) * eased;
        n.cy = n.dy + driftY + (n.gy - (n.dy + driftY)) * eased;
      }

      const focusId = selectedNodeRef.current || hoverNodeRef.current;
      const focusNeighbors = focusId ? getNeighbors(focusId) : null;

      // 1. Background Mesh Edges (low opacity 0.12 - 0.18)
      if (eased > 0.08) {
        ctx.save();
        ctx.strokeStyle = bgLineColor;
        ctx.lineWidth = 0.8;
        ctx.globalAlpha = eased * (focusNeighbors ? 0.35 : 1.0);
        ctx.beginPath();
        for (const l of links) {
          if (l.isActive) continue;
          ctx.moveTo(l.source.cx, l.source.cy);
          ctx.lineTo(l.target.cx, l.target.cy);
        }
        ctx.stroke();
        ctx.restore();
      }

      // 2. Background Constellation Nodes (dimmed 0.12 - 0.18 opacity)
      for (const n of nodes) {
        if (n.isActive) continue;
        const isNeighbor = focusNeighbors && focusNeighbors.has(n.id);
        const alpha = isNeighbor ? 0.85 : focusNeighbors ? 0.07 : 0.15 + (1 - eased) * 0.25;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = isNeighbor ? COLORS.entity : bgNodeColor;
        ctx.beginPath();
        ctx.arc(n.cx, n.cy, isNeighbor ? 4.8 : n.radius * (0.75 + 0.25 * eased), 0, Math.PI * 2);
        ctx.fill();
        if (isNeighbor) {
          ctx.font = '500 10px -apple-system, BlinkMacSystemFont, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillStyle = labelTextColor;
          ctx.fillText(n.label, n.cx, n.cy + 7);
        }
        ctx.restore();
      }

      // 3. Active Threat Subgraph Edges + Animated Directional Pulse Particles
      for (let i = 0; i < links.length; i++) {
        const l = links[i];
        if (!l.isActive) continue;
        const s = l.source;
        const t = l.target;
        const inFocus = !focusNeighbors || (focusNeighbors.has(s.id) && focusNeighbors.has(t.id));
        const edgeAlpha = (inFocus ? 0.92 : 0.14) * Math.max(0.15, eased);

        ctx.save();
        ctx.globalAlpha = edgeAlpha;
        ctx.strokeStyle = l.color || COLORS.edgeIndigo;
        ctx.lineWidth = l.isThreat ? 2.1 : 1.5;
        ctx.beginPath();
        ctx.moveTo(s.cx, s.cy);
        ctx.lineTo(t.cx, t.cy);
        ctx.stroke();

        // Directional animated pulse particles along active edges
        if (eased > 0.35 && inFocus) {
          for (let p = 0; p < 2; p++) {
            const prog = (tSec * 0.42 + i * 0.19 + p * 0.5) % 1;
            const px = s.cx + (t.cx - s.cx) * prog;
            const py = s.cy + (t.cy - s.cy) * prog;
            ctx.fillStyle = l.isThreat ? '#fca5a5' : '#7dd3fc';
            ctx.shadowColor = l.color;
            ctx.shadowBlur = 8;
            ctx.beginPath();
            ctx.arc(px, py, 2.5, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.shadowBlur = 0;
        }

        // Edge label pill
        if (l.label && eased > 0.55 && inFocus) {
          const mx = (s.cx + t.cx) / 2;
          const my = (s.cy + t.cy) / 2;
          ctx.font = '600 9.5px -apple-system, BlinkMacSystemFont, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          const tw = ctx.measureText(l.label).width;
          ctx.fillStyle = pillBgColor;
          ctx.fillRect(mx - tw / 2 - 4, my - 7, tw + 8, 14);
          ctx.fillStyle = l.isThreat ? (lightTheme ? '#b91c1c' : '#fca5a5') : labelTextColor;
          ctx.fillText(l.label, mx, my);
        }
        ctx.restore();
      }

      // 4. Active Threat Spotlight Nodes (full 1.0 opacity with glow & labels)
      for (const n of nodes) {
        if (!n.isActive) continue;
        const inFocus = !focusNeighbors || focusNeighbors.has(n.id);
        const isPrimaryFocus = focusId === n.id;
        const pulse =
          n.role === 'threat' || n.role === 'central_txn'
            ? 1 + 0.14 * Math.sin(tSec * 3.8 + n.phase)
            : 1;
        const r = n.radius * pulse * (0.6 + 0.4 * eased);

        ctx.save();
        ctx.globalAlpha = inFocus ? 1.0 : 0.16;

        // Outer halo for threat / central transaction nodes
        if ((n.role === 'threat' || n.role === 'central_txn' || isPrimaryFocus) && inFocus) {
          ctx.beginPath();
          ctx.arc(n.cx, n.cy, r + 5.5, 0, Math.PI * 2);
          ctx.fillStyle =
            n.role === 'central_txn'
              ? 'rgba(139, 92, 246, 0.24)'
              : n.role === 'threat'
              ? 'rgba(220, 38, 38, 0.22)'
              : 'rgba(56, 189, 248, 0.22)';
          ctx.fill();
        }

        ctx.shadowColor = n.color;
        ctx.shadowBlur = inFocus ? (n.role === 'central_txn' ? 18 : 12) : 0;
        ctx.fillStyle = n.color;
        ctx.beginPath();
        ctx.arc(n.cx, n.cy, r, 0, Math.PI * 2);
        ctx.fill();

        ctx.shadowBlur = 0;
        ctx.lineWidth = isPrimaryFocus ? 2.2 : 1.2;
        ctx.strokeStyle = isPrimaryFocus ? '#ffffff' : bgFill;
        ctx.stroke();

        // Crisp Obsidian-style label directly underneath node
        if (eased > 0.35) {
          ctx.font = `${n.bold || isPrimaryFocus ? '700 11.5px' : '500 10.5px'} -apple-system, BlinkMacSystemFont, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillStyle = labelTextColor;
          ctx.fillText(n.label, n.cx, n.cy + r + 5);
        }
        ctx.restore();
      }

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);

    const findNodeAt = (clientX, clientY) => {
      const rect = canvas.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      // Check active nodes first
      for (let pass = 0; pass < 2; pass++) {
        for (const n of nodesRef.current) {
          if (pass === 0 && !n.isActive) continue;
          if (pass === 1 && n.isActive) continue;
          const hitR = Math.max(12, n.radius + 6);
          const dx = x - n.cx;
          const dy = y - n.cy;
          if (dx * dx + dy * dy <= hitR * hitR) return n;
        }
      }
      return null;
    };

    const handleMove = (e) => {
      const hit = findNodeAt(e.clientX, e.clientY);
      hoverNodeRef.current = hit ? hit.id : null;
      canvas.style.cursor = hit ? 'pointer' : 'default';
    };

    const handleLeave = () => {
      hoverNodeRef.current = null;
      canvas.style.cursor = 'default';
    };

    const handleClick = (e) => {
      const hit = findNodeAt(e.clientX, e.clientY);
      if (hit) {
        setSelectedNodeId((prev) => (prev === hit.id ? null : hit.id));
      } else {
        setSelectedNodeId(null);
      }
    };

    canvas.addEventListener('mousemove', handleMove);
    canvas.addEventListener('mouseleave', handleLeave);
    canvas.addEventListener('click', handleClick);

    return () => {
      cancelAnimationFrame(rafId);
      canvas.removeEventListener('mousemove', handleMove);
      canvas.removeEventListener('mouseleave', handleLeave);
      canvas.removeEventListener('click', handleClick);
    };
  }, [size, lightTheme]);

  return (
    <div className={`graph-panel ${lightTheme ? 'light' : ''}`}>
      <div className="graph-header">
        <div>
          <h3 className="graph-title">
            Ambient Dust → Obsidian Threat Spotlight Graph
          </h3>
          <div className="graph-legend">
            <span><i style={{ background: COLORS.centralTxn }} /> Flagged Txn</span>
            <span><i style={{ background: COLORS.threat }} /> Risk Vector / Mule</span>
            <span><i style={{ background: COLORS.signal }} /> Device / Signal</span>
            <span><i style={{ background: COLORS.entity }} /> Account / Customer</span>
            <span><i style={{ background: '#64748b', opacity: 0.45 }} /> 144 Context Nodes</span>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {selectedNodeId && (
            <button
              type="button"
              className="btn btn-secondary"
              style={{ padding: '5px 10px', fontSize: 11 }}
              onClick={() => setSelectedNodeId(null)}
            >
              Clear Focus ({selectedNodeId})
            </button>
          )}
          <button
            type="button"
            className="btn btn-secondary"
            style={{
              padding: '5px 10px',
              fontSize: 11,
              borderColor: focusGraph ? '#38bdf8' : undefined,
              color: focusGraph ? '#7dd3fc' : undefined,
            }}
            onClick={() => setFocusGraph((v) => !v)}
          >
            {focusGraph ? 'Focus Graph: ON' : 'Scroll Morph: ON'}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ padding: '5px 10px', fontSize: 11 }}
            onClick={() => setLightTheme((v) => !v)}
          >
            {lightTheme ? 'Dark Canvas' : 'Light Canvas'}
          </button>
        </div>
      </div>

      <div className="graph-canvas-wrap" ref={containerRef} style={{ height: 390 }}>
        <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block' }} />
      </div>
    </div>
  );
}
