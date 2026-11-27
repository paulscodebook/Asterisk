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

function drawRoundedRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

const COLORS = {
  centralTxn: '#8b5cf6', // Glowing purple — Central Flagged Transaction
  threat: '#dc2626',     // Large crimson red — Primary Threat / Risk Vector
  safe: '#10b981',       // Emerald — Routine cleared / Verified
  signal: '#f59e0b',     // Amber — Behavioral / Device / Geo Signal
  signalSlate: '#475569',// Slate — Secondary behavioral node
  entity: '#0284c7',     // Cyan/blue — Linked Account & Customer entities
  edgeIndigo: '#6366f1', // Indigo active edge
  edgeRed: '#ef4444',    // Crimson active edge
};

function buildBackgroundConstellation() {
  const rand = mulberry32(4207);
  const nodes = [];
  const links = [];

  for (let i = 0; i < 64; i++) {
    const id = `TXN_${String(21 + i * 15).padStart(6, '0')}`;
    nodes.push({ id, label: id, role: 'bg_txn', isActive: false, radius: 2.8 });
  }
  for (let i = 0; i < 44; i++) {
    const id = `ACC_${String(10 + i * 4).padStart(6, '0')}`;
    nodes.push({ id, label: id, role: 'bg_acc', isActive: false, radius: 3.3 });
  }
  for (let i = 0; i < 36; i++) {
    const id = `CUST_${String(11 + i * 2).padStart(5, '0')}`;
    nodes.push({ id, label: id, role: 'bg_cust', isActive: false, radius: 3.0 });
  }
  for (let i = 0; i < 70; i++) {
    const id = `DUST_${i}`;
    nodes.push({ id, label: '', role: 'ambient_dust', isActive: false, radius: 1.5 });
  }

  for (let i = 0; i < 64; i++) {
    const accIdx = 64 + Math.floor(rand() * 44);
    links.push({ source: nodes[i].id, target: nodes[accIdx].id, isActive: false, label: '' });
    if (rand() > 0.58) {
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
    addNode('TXN_000255', 'TXN_000255', 'central_txn', COLORS.centralTxn, 11.5, true);
    addNode('High Risk Transactions', 'High Risk Transactions', 'threat', COLORS.threat, 13.5, true);
    addNode('ACC_000099', 'ACC_000099', 'entity', COLORS.entity, 8.5, false);
    addNode('CUST_00071', 'CUST_00071', 'entity', COLORS.entity, 8.5, false);
    addNode('Unrecognized New Device', 'Unrecognized New Device', 'signal', COLORS.signal, 8.5, false);
    addNode('Cross-Border Transaction', 'Cross-Border Transaction', 'signal', COLORS.signalSlate, 8.5, false);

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

  addNode(txnId, txnId, 'central_txn', COLORS.centralTxn, 12, true);
  addNode(accId, accId, 'entity', COLORS.entity, 8.5, false);
  addNode(custId, custId, 'entity', COLORS.entity, 8, false);
  addLink(txnId, accId, formatINR(amount) || 'ACCOUNT', COLORS.edgeIndigo, false);
  addLink(accId, custId, 'OWNER', COLORS.edgeIndigo, false);

  if (isBlocked) {
    addNode('Prompt Injection Blocked', 'Prompt Injection Blocked', 'threat', COLORS.threat, 13.5, true);
    addNode('Model Armor Firewall', 'Model Armor Firewall', 'signal', COLORS.signal, 8.5, false);
    addLink(txnId, 'Prompt Injection Blocked', 'MODEL ARMOR BLOCK', COLORS.edgeRed, true);
    addLink('Model Armor Firewall', txnId, 'SANITIZED', COLORS.edgeRed, true);
  } else if (Array.isArray(payload?.transfers) && payload.transfers.length > 0) {
    addNode('Mule Ring Velocity', 'Mule Ring Velocity', 'threat', COLORS.threat, 13.5, true);
    addLink(
      txnId,
      'Mule Ring Velocity',
      `FAN-OUT ${result.verified_math?.fan_out_ratio || 6}x`,
      COLORS.edgeRed,
      true
    );

    const devId = payload.device_id || 'DEV_MULE_SIMSWAP_99';
    addNode(`Device ${devId}`, `Device ${devId}`, 'signal', COLORS.signal, 9, false);
    addLink(txnId, `Device ${devId}`, 'SIM SWAP ATO', COLORS.edgeRed, true);

    payload.transfers.forEach((tx, idx) => {
      const dst = tx.to_vpa || `vpa_mule_${idx + 1}`;
      addNode(dst, dst, 'threat', COLORS.threat, 7, false);
      addLink(accId, dst, formatINR(tx.amount), COLORS.edgeRed, true);
      addLink(`Device ${devId}`, dst, '', COLORS.edgeIndigo, false);
    });
  } else if (payload?.statement_ledger || payload?.document_name) {
    const disc = result.verified_math?.closing_balance_discrepancy_inr || 0;
    addNode('Forged Closing Balance', 'Forged Closing Balance', 'threat', COLORS.threat, 13.5, true);
    const docName = payload.document_name || 'Bank_Statement.pdf';
    addNode(docName, docName, 'signal', COLORS.signal, 8.5, false);
    addLink(txnId, 'Forged Closing Balance', `DIFF +${formatINR(Math.abs(disc))}`, COLORS.edgeRed, true);
    addLink(txnId, docName, 'LEDGER AUDIT', COLORS.edgeIndigo, false);
  } else if (!isFraud) {
    addNode('Cleared by Triage Sentinel', 'Cleared by Triage Sentinel', 'safe', COLORS.safe, 12, true);
    const merch = payload?.merchant_name || 'Verified Merchant';
    addNode(merch, merch, 'signal', COLORS.signalSlate, 8, false);
    addLink(txnId, 'Cleared by Triage Sentinel', `SAFE ${formatINR(amount)}`, COLORS.edgeIndigo, false);
    addLink(accId, merch, formatINR(amount), COLORS.edgeIndigo, false);
  } else {
    addNode('High Risk Transactions', 'High Risk Transactions', 'threat', COLORS.threat, 13, true);
    addLink(txnId, 'High Risk Transactions', `SCORE ${result.verdict?.risk_score || 90}`, COLORS.edgeRed, true);
  }

  return { nodes, links };
}

export default function ScrollGraphCanvas({
  scrollProgress = 0,
  result,
  payload,
  lightTheme = false,
  selectedNodeId,
  onSelectNode,
  hasRightDrawer = false,
  handshakePulse = 0,
}) {
  const canvasRef = useRef(null);
  const [viewport, setViewport] = useState({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 800,
  });

  const hoverNodeRef = useRef(null);
  const selectedNodeRef = useRef(selectedNodeId);

  // Continuous 3-Act morph state:
  // graphMorph: 0.0 (Act 1 Dust) -> 1.0 (Act 2 Obsidian Threat Graph)
  // orbitMorph: 0.0 (Act 2 Graph) -> 1.0 (Act 3 Luminous Orbital Halo around Login Portal)
  const graphMorphRef = useRef(0);
  const targetGraphMorphRef = useRef(0);
  const orbitMorphRef = useRef(0);
  const targetOrbitMorphRef = useRef(0);
  const pulseStartRef = useRef(0);

  const nodesRef = useRef([]);
  const linksRef = useRef([]);

  const viewTransformRef = useRef({ x: 0, y: 0, scale: 1 });
  const dragStateRef = useRef({
    mode: null,
    node: null,
    startX: 0,
    startY: 0,
    moved: false,
    origPanX: 0,
    origPanY: 0,
  });

  useEffect(() => {
    selectedNodeRef.current = selectedNodeId;
  }, [selectedNodeId]);

  useEffect(() => {
    if (handshakePulse > 0) {
      pulseStartRef.current = performance.now();
    }
  }, [handshakePulse]);

  // Continuous 3-Act scroll mapping:
  // Act 1 (0.00 - 0.32): Dust -> Graph
  // Act 2 (0.32 - 0.72): Threat Graph + Sidebars
  // Act 3 (0.72 - 1.00): Orbital Convergence + Login Portal
  useEffect(() => {
    const gTarget = Math.min(1, Math.max(0, scrollProgress / 0.32));
    const oTarget = Math.min(1, Math.max(0, (scrollProgress - 0.72) / 0.24));
    targetGraphMorphRef.current = gTarget;
    targetOrbitMorphRef.current = oTarget;
  }, [scrollProgress]);

  useEffect(() => {
    const handleResize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    viewTransformRef.current = { x: 0, y: 0, scale: 1 };
  }, [result]);

  const bgConstellation = useMemo(() => buildBackgroundConstellation(), []);
  const threatSubgraph = useMemo(() => buildThreatSubgraph(result, payload), [result, payload]);

  // Compute deterministic d3-force layout + Act 3 orbital halo parameters
  useEffect(() => {
    const rand = mulberry32(9913);
    const { width, height } = viewport;

    const leftEdge = width > 1060 ? 320 + 14 + 48 : 56;
    const rightEdge = width > 1060 ? width - ((hasRightDrawer ? 360 : 80) + 14 + 48) : width - 56;
    const safeTop = 96;
    const safeBottom = height - 72;

    const safeCenterX = (leftEdge + rightEdge) / 2;
    const safeCenterY = (safeTop + safeBottom) / 2;
    const safeWidth = Math.max(220, rightEdge - leftEdge);
    const safeHeight = Math.max(220, safeBottom - safeTop);

    const activeCount = threatSubgraph.nodes.length;
    const orbitRadius = Math.min(safeWidth * 0.34, safeHeight * 0.34, activeCount > 8 ? 175 : 140);

    // Act 3 luminous orbital halo radii framing the centered Login Card
    const haloBaseR = Math.min(width, height) * 0.36;

    const mergedNodes = [
      ...bgConstellation.nodes.map((n, idx) => ({
        ...n,
        dx: rand() * width,
        dy: rand() * height,
        dustSize: 0.9 + rand() * 1.65,
        dustAlpha: 0.35 + rand() * 0.6,
        phase: rand() * Math.PI * 2,
        speed: 0.25 + rand() * 0.55,
        orbitAngle: (idx / Math.max(1, bgConstellation.nodes.length)) * Math.PI * 2 + rand() * 0.25,
        orbitR: haloBaseR * (0.86 + rand() * 0.42),
        orbitSpeed: (0.09 + rand() * 0.08) * (idx % 2 === 0 ? 1 : -0.6),
        x: width / 2 + (rand() - 0.5) * width * 0.92,
        y: height / 2 + (rand() - 0.5) * height * 0.88,
      })),
      ...threatSubgraph.nodes.map((n, idx) => {
        const angle = -Math.PI / 2 + (idx / Math.max(1, activeCount)) * Math.PI * 2;
        const dist = n.role === 'central_txn' ? 0 : orbitRadius;
        return {
          ...n,
          dx: rand() * width,
          dy: rand() * height,
          dustSize: 1.5 + rand() * 1.4,
          dustAlpha: 0.75 + rand() * 0.25,
          phase: rand() * Math.PI * 2,
          speed: 0.35 + rand() * 0.45,
          orbitAngle: (idx / Math.max(1, activeCount)) * Math.PI * 2,
          orbitR: haloBaseR * 0.88,
          orbitSpeed: 0.14,
          x: safeCenterX + Math.cos(angle) * dist,
          y: safeCenterY + Math.sin(angle) * dist,
          fx: n.role === 'central_txn' ? safeCenterX : undefined,
          fy: n.role === 'central_txn' ? safeCenterY : undefined,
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
          .distance((l) => (l.isActive ? Math.min(118, safeWidth * 0.28) : 64))
          .strength((l) => (l.isActive ? 0.92 : 0.14))
      )
      .force('charge', forceManyBody().strength((d) => (d.isActive ? -290 : -26)))
      .force('center', forceCenter(safeCenterX, safeCenterY))
      .force('x', forceX((d) => (d.isActive ? safeCenterX : width / 2)).strength((d) => (d.isActive ? 0.18 : 0.02)))
      .force('y', forceY((d) => (d.isActive ? safeCenterY : height / 2)).strength((d) => (d.isActive ? 0.18 : 0.02)))
      .force('collide', forceCollide().radius((d) => (d.isActive ? d.radius + 28 : d.radius + 6)))
      .stop();

    for (let i = 0; i < 180; i++) {
      sim.tick();
    }

    mergedNodes.forEach((n) => {
      if (n.role === 'ambient_dust') {
        n.gx = n.dx;
        n.gy = n.dy;
      } else if (n.isActive) {
        const labelHalfW = Math.min(Math.max(36, (n.label?.length || 6) * 3.4), safeWidth * 0.35);
        const minX = Math.min(safeCenterX, leftEdge + labelHalfW);
        const maxX = Math.max(safeCenterX, rightEdge - labelHalfW);
        n.gx = Math.max(minX, Math.min(maxX, n.x));
        n.gy = Math.max(safeTop + 14, Math.min(safeBottom - 26, n.y));
      } else {
        n.gx = Math.max(24, Math.min(width - 24, n.x));
        n.gy = Math.max(24, Math.min(height - 24, n.y));
      }
    });

    nodesRef.current = mergedNodes;
    linksRef.current = mergedLinks;

    return () => {
      sim.stop();
    };
  }, [bgConstellation, threatSubgraph, viewport, hasRightDrawer]);

  // 60fps Unified 3-Act Canvas Render Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = viewport.width * dpr;
    canvas.height = viewport.height * dpr;

    let rafId = 0;

    const screenToWorld = (sx, sy) => {
      const vt = viewTransformRef.current;
      return {
        x: (sx - vt.x) / vt.scale,
        y: (sy - vt.y) / vt.scale,
      };
    };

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
      graphMorphRef.current += (targetGraphMorphRef.current - graphMorphRef.current) * 0.1;
      orbitMorphRef.current += (targetOrbitMorphRef.current - orbitMorphRef.current) * 0.085;

      const gEased = easeOutCubic(graphMorphRef.current);
      const oEased = easeOutCubic(orbitMorphRef.current);
      const graphVisibility = gEased * (1 - oEased);

      // 350ms cryptographic handshake pulse on Act 3 authentication
      const pulseElapsed = pulseStartRef.current ? now - pulseStartRef.current : 9999;
      const pulseActive = pulseElapsed >= 0 && pulseElapsed <= 650;
      const pulseRatio = pulseActive ? pulseElapsed / 650 : 0;
      const pulseIntensity = pulseActive ? Math.sin(pulseRatio * Math.PI) : 0;

      const isLight = lightTheme && gEased > 0.45 && oEased < 0.5;
      const bgFill = isLight ? '#f8fafc' : gEased > 0.2 ? '#070b14' : '#050506';
      const bgNodeColor = isLight ? '#94a3b8' : '#cbd5e1';
      const bgLineColor = isLight ? 'rgba(100, 116, 139, 0.14)' : 'rgba(148, 163, 184, 0.13)';
      const labelTextColor = isLight ? '#0f172a' : '#e2e8f0';

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, viewport.width, viewport.height);
      ctx.fillStyle = bgFill;
      ctx.fillRect(0, 0, viewport.width, viewport.height);

      const vt = viewTransformRef.current;
      ctx.save();
      // Smoothly reset pan/zoom toward identity as Act 3 orbital halo forms
      const effScale = 1 + (vt.scale - 1) * (1 - oEased);
      const effX = vt.x * (1 - oEased);
      const effY = vt.y * (1 - oEased);
      ctx.translate(effX, effY);
      ctx.scale(effScale, effScale);

      const cxScreen = viewport.width / 2;
      const cyScreen = viewport.height / 2;
      const nodes = nodesRef.current;
      const links = linksRef.current;

      // Interpolate every node across Act 1 (Dust) -> Act 2 (Graph) -> Act 3 (Orbital Halo)
      for (const n of nodes) {
        const driftScale = n.role === 'ambient_dust' ? 10 : 16 * (1 - gEased);
        const driftX = Math.sin(tSec * n.speed + n.phase) * driftScale;
        const driftY = Math.cos(tSec * n.speed * 0.8 + n.phase) * driftScale * 0.8;
        const dustX = n.dx + driftX;
        const dustY = n.dy + driftY;

        const graphX = dustX + (n.gx - dustX) * gEased;
        const graphY = dustY + (n.gy - dustY) * gEased;

        // Act 3 slow-rotating luminous orbital ring
        const rotAngle = n.orbitAngle + tSec * n.orbitSpeed * (1 + pulseIntensity * 2.5);
        const rPulse = n.orbitR * (1 + pulseIntensity * 0.08);
        const orbitX = cxScreen + Math.cos(rotAngle) * rPulse * 1.18;
        const orbitY = cyScreen + Math.sin(rotAngle) * rPulse * 0.92;

        n.cx = graphX + (orbitX - graphX) * oEased;
        n.cy = graphY + (orbitY - graphY) * oEased;
      }

      // Act 3 Luminous Orbital Halo Rings (behind Login Portal)
      if (oEased > 0.05) {
        const haloR = Math.min(viewport.width, viewport.height) * 0.36;
        ctx.save();
        ctx.globalAlpha = oEased * (0.28 + pulseIntensity * 0.5);
        ctx.strokeStyle = pulseActive ? '#34d399' : '#818cf8';
        ctx.lineWidth = 1.2 + pulseIntensity * 2.5;
        ctx.shadowColor = pulseActive ? '#10b981' : '#6366f1';
        ctx.shadowBlur = 22 + pulseIntensity * 26;
        ctx.beginPath();
        ctx.ellipse(cxScreen, cyScreen, haloR * 1.04, haloR * 0.81, 0, 0, Math.PI * 2);
        ctx.stroke();

        ctx.globalAlpha = oEased * 0.14;
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(cxScreen, cyScreen, haloR * 1.22, haloR * 0.95, 0, 0, Math.PI * 2);
        ctx.stroke();

        // Expanding cryptographic handshake shockwave ring
        if (pulseActive) {
          const waveR = haloR * (0.85 + pulseRatio * 0.65);
          ctx.globalAlpha = (1 - pulseRatio) * 0.65;
          ctx.strokeStyle = '#34d399';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.ellipse(cxScreen, cyScreen, waveR * 1.12, waveR * 0.88, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }

      const focusId = graphVisibility > 0.45 ? selectedNodeRef.current || hoverNodeRef.current : null;
      const focusNeighbors = focusId ? getNeighbors(focusId) : null;

      // 1. Background Mesh Edges (fade out cleanly during Act 3 orbital convergence)
      if (graphVisibility > 0.08) {
        ctx.save();
        ctx.strokeStyle = bgLineColor;
        ctx.lineWidth = 0.75 / effScale;
        ctx.globalAlpha = Math.min(1, (graphVisibility - 0.08) / 0.5) * (focusNeighbors ? 0.32 : 1.0);
        ctx.beginPath();
        for (const l of links) {
          if (l.isActive) continue;
          ctx.moveTo(l.source.cx, l.source.cy);
          ctx.lineTo(l.target.cx, l.target.cy);
        }
        ctx.stroke();
        ctx.restore();
      }

      // 2. Ambient Dust + Context Constellation + Orbital Halo Particles
      for (const n of nodes) {
        if (n.isActive) continue;
        const isAmbientOnly = n.role === 'ambient_dust';
        const isNeighbor = focusNeighbors && focusNeighbors.has(n.id);
        const twinkle = 0.75 + 0.25 * Math.sin(tSec * 2.2 + n.phase * 3);

        const dustStateAlpha = n.dustAlpha * twinkle;
        const graphStateAlpha = isAmbientOnly
          ? 0.08
          : isNeighbor
          ? 0.85
          : focusNeighbors
          ? 0.06
          : 0.14;
        const orbitStateAlpha = (0.35 + 0.45 * twinkle) * (1 + pulseIntensity * 0.5);

        const act12Alpha = dustStateAlpha + (graphStateAlpha - dustStateAlpha) * gEased;
        const alpha = Math.min(1, act12Alpha + (orbitStateAlpha - act12Alpha) * oEased);
        const r =
          (n.dustSize + ((isNeighbor ? 4.6 : n.radius) - n.dustSize) * gEased) *
          (1 - oEased * 0.28);

        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle =
          oEased > 0.4
            ? pulseActive
              ? '#6ee7b7'
              : n.role === 'bg_acc'
              ? '#38bdf8'
              : '#a5b4fc'
            : isNeighbor
            ? COLORS.entity
            : bgNodeColor;
        if (oEased > 0.5) {
          ctx.shadowColor = pulseActive ? '#10b981' : '#818cf8';
          ctx.shadowBlur = 8;
        }
        ctx.beginPath();
        ctx.arc(n.cx, n.cy, Math.max(0.9, r), 0, Math.PI * 2);
        ctx.fill();

        if (isNeighbor && graphVisibility > 0.5) {
          ctx.shadowBlur = 0;
          ctx.font = '500 10px "Inter", -apple-system, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillStyle = labelTextColor;
          ctx.fillText(n.label, n.cx, n.cy + 7);
        }
        ctx.restore();
      }

      // 3. Active Threat Subgraph Curved Glowing Edges + Sleek Micro-Pill Tags (Act 2)
      if (graphVisibility > 0.12) {
        const edgeMorph = Math.min(1, (graphVisibility - 0.12) / 0.55);
        for (let i = 0; i < links.length; i++) {
          const l = links[i];
          if (!l.isActive) continue;
          const s = l.source;
          const t = l.target;
          const inFocus = !focusNeighbors || (focusNeighbors.has(s.id) && focusNeighbors.has(t.id));

          const dx = t.cx - s.cx;
          const dy = t.cy - s.cy;
          const len = Math.hypot(dx, dy) || 1;
          const curveOffset = (i % 2 === 0 ? 1 : -1) * Math.min(18, len * 0.1);
          const cpx = (s.cx + t.cx) / 2 - (dy / len) * curveOffset;
          const cpy = (s.cy + t.cy) / 2 + (dx / len) * curveOffset;

          ctx.save();
          ctx.globalAlpha = (inFocus ? 0.82 : 0.12) * edgeMorph;
          ctx.strokeStyle = l.color || COLORS.edgeIndigo;
          ctx.lineWidth = (l.isThreat ? 1.8 : 1.35) / Math.sqrt(effScale);
          ctx.shadowColor = l.color;
          ctx.shadowBlur = inFocus ? 8 : 0;
          ctx.beginPath();
          ctx.moveTo(s.cx, s.cy);
          ctx.quadraticCurveTo(cpx, cpy, t.cx, t.cy);
          ctx.stroke();
          ctx.shadowBlur = 0;

          if (edgeMorph > 0.5 && inFocus) {
            for (let p = 0; p < 2; p++) {
              const u = (tSec * 0.38 + i * 0.21 + p * 0.5) % 1;
              const inv = 1 - u;
              const px = inv * inv * s.cx + 2 * inv * u * cpx + u * u * t.cx;
              const py = inv * inv * s.cy + 2 * inv * u * cpy + u * u * t.cy;
              ctx.fillStyle = l.isThreat ? '#fca5a5' : '#93c5fd';
              ctx.shadowColor = l.color;
              ctx.shadowBlur = 10;
              ctx.beginPath();
              ctx.arc(px, py, 2.3, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.shadowBlur = 0;
          }

          if (l.label && edgeMorph > 0.65 && inFocus) {
            const mx = 0.25 * s.cx + 0.5 * cpx + 0.25 * t.cx;
            const my = 0.25 * s.cy + 0.5 * cpy + 0.25 * t.cy;
            ctx.font = '600 9.5px "JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
            const tw = ctx.measureText(l.label).width;
            const pw = tw + 12;
            const ph = 16;

            drawRoundedRect(ctx, mx - pw / 2, my - ph / 2, pw, ph, 8);
            ctx.fillStyle = isLight ? 'rgba(248, 250, 252, 0.92)' : 'rgba(15, 23, 42, 0.85)';
            ctx.fill();
            ctx.lineWidth = 1;
            ctx.strokeStyle = l.isThreat
              ? 'rgba(239, 68, 68, 0.38)'
              : 'rgba(148, 163, 184, 0.24)';
            ctx.stroke();

            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = isLight ? '#334155' : '#cbd5e1';
            ctx.fillText(l.label, mx, my + 0.5);
          }
          ctx.restore();
        }
      }

      // 4. Active Threat Spotlight Nodes (Act 2) -> Luminous Orbital Anchors (Act 3)
      for (const n of nodes) {
        if (!n.isActive) continue;
        const inFocus = !focusNeighbors || focusNeighbors.has(n.id);
        const isPrimaryFocus = focusId === n.id;
        const pulse =
          gEased > 0.4 && (n.role === 'threat' || n.role === 'central_txn')
            ? 1 + 0.11 * Math.sin(tSec * 3.4 + n.phase)
            : 1;

        const graphR = (n.dustSize + (n.radius - n.dustSize) * gEased) * pulse;
        const r = graphR + (4.5 - graphR) * oEased;
        const nodeColor =
          oEased > 0.5
            ? pulseActive
              ? '#34d399'
              : '#a78bfa'
            : gEased < 0.25
            ? '#e5e7eb'
            : n.color;

        ctx.save();
        ctx.globalAlpha = oEased > 0.4 ? 0.85 : inFocus ? 0.65 + 0.35 * gEased : 0.15;

        if (gEased > 0.45 && inFocus) {
          const haloR = r + (n.role === 'central_txn' || n.role === 'threat' ? 12 : 7);
          const grad = ctx.createRadialGradient(n.cx, n.cy, r * 0.4, n.cx, n.cy, haloR);
          grad.addColorStop(0, nodeColor + '44');
          grad.addColorStop(1, nodeColor + '00');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(n.cx, n.cy, haloR, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.shadowColor = nodeColor;
        ctx.shadowBlur = gEased > 0.35 && inFocus ? 18 : 0;
        ctx.fillStyle = nodeColor;
        ctx.beginPath();
        ctx.arc(n.cx, n.cy, r, 0, Math.PI * 2);
        ctx.fill();

        ctx.shadowBlur = 0;
        if (graphVisibility > 0.4) {
          ctx.lineWidth = isPrimaryFocus ? 2.2 : 1.25;
          ctx.strokeStyle = isPrimaryFocus ? '#ffffff' : bgFill;
          ctx.stroke();
        }

        if (graphVisibility > 0.55) {
          ctx.globalAlpha = (inFocus ? 1.0 : 0.16) * Math.min(1, (graphVisibility - 0.55) / 0.3);
          ctx.font = `${n.bold || isPrimaryFocus ? '700 11.5px' : '500 10.5px'} "Inter", -apple-system, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillStyle = labelTextColor;
          ctx.fillText(n.label, n.cx, n.cy + r + 6);
        }
        ctx.restore();
      }

      ctx.restore();
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);

    const isAct2Interactive = () => graphMorphRef.current >= 0.5 && orbitMorphRef.current < 0.45;

    const findNodeAt = (clientX, clientY) => {
      if (!isAct2Interactive()) return null;
      const rect = canvas.getBoundingClientRect();
      const pt = screenToWorld(clientX - rect.left, clientY - rect.top);
      for (let pass = 0; pass < 2; pass++) {
        for (const n of nodesRef.current) {
          if (n.role === 'ambient_dust') continue;
          if (pass === 0 && !n.isActive) continue;
          if (pass === 1 && n.isActive) continue;
          const hitR = Math.max(13, n.radius + 7);
          const dx = pt.x - n.cx;
          const dy = pt.y - n.cy;
          if (dx * dx + dy * dy <= hitR * hitR) return n;
        }
      }
      return null;
    };

    const handleDown = (e) => {
      if (!isAct2Interactive()) return;
      const hit = findNodeAt(e.clientX, e.clientY);
      if (hit) {
        dragStateRef.current = {
          mode: 'node',
          node: hit,
          startX: e.clientX,
          startY: e.clientY,
          moved: false,
        };
        canvas.style.cursor = 'grabbing';
      } else {
        dragStateRef.current = {
          mode: 'pan',
          node: null,
          startX: e.clientX,
          startY: e.clientY,
          moved: false,
          origPanX: viewTransformRef.current.x,
          origPanY: viewTransformRef.current.y,
        };
        canvas.style.cursor = 'grabbing';
      }
    };

    const handleMove = (e) => {
      const ds = dragStateRef.current;
      if (ds.mode === 'node' && ds.node) {
        const dx = e.clientX - ds.startX;
        const dy = e.clientY - ds.startY;
        if (Math.hypot(dx, dy) > 3) ds.moved = true;
        const rect = canvas.getBoundingClientRect();
        const pt = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
        ds.node.gx = pt.x;
        ds.node.gy = pt.y;
        return;
      }
      if (ds.mode === 'pan') {
        const dx = e.clientX - ds.startX;
        const dy = e.clientY - ds.startY;
        if (Math.hypot(dx, dy) > 3) ds.moved = true;
        viewTransformRef.current.x = ds.origPanX + dx;
        viewTransformRef.current.y = ds.origPanY + dy;
        return;
      }
      const hit = findNodeAt(e.clientX, e.clientY);
      hoverNodeRef.current = hit ? hit.id : null;
      canvas.style.cursor = hit ? 'pointer' : isAct2Interactive() ? 'grab' : 'default';
    };

    const handleUp = (e) => {
      const ds = dragStateRef.current;
      if (!ds.moved && isAct2Interactive()) {
        const hit = findNodeAt(e.clientX, e.clientY);
        if (onSelectNode) {
          onSelectNode(hit ? (selectedNodeRef.current === hit.id ? null : hit.id) : null);
        }
      }
      dragStateRef.current = { mode: null, node: null, startX: 0, startY: 0, moved: false };
      canvas.style.cursor = hoverNodeRef.current ? 'pointer' : isAct2Interactive() ? 'grab' : 'default';
    };

    const handleWheel = (e) => {
      if (!isAct2Interactive()) return;
      if (!e.ctrlKey && !e.metaKey && !e.shiftKey) return;
      e.preventDefault();
      const vt = viewTransformRef.current;
      const factor = e.deltaY < 0 ? 1.09 : 0.92;
      const nextScale = Math.max(0.65, Math.min(2.2, vt.scale * factor));
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      vt.x = mx - ((mx - vt.x) * nextScale) / vt.scale;
      vt.y = my - ((my - vt.y) * nextScale) / vt.scale;
      vt.scale = nextScale;
    };

    const handleLeave = () => {
      hoverNodeRef.current = null;
      dragStateRef.current = { mode: null, node: null, startX: 0, startY: 0, moved: false };
      canvas.style.cursor = 'default';
    };

    canvas.addEventListener('mousedown', handleDown);
    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    canvas.addEventListener('wheel', handleWheel, { passive: false });
    canvas.addEventListener('mouseleave', handleLeave);

    return () => {
      cancelAnimationFrame(rafId);
      canvas.removeEventListener('mousedown', handleDown);
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
      canvas.removeEventListener('wheel', handleWheel);
      canvas.removeEventListener('mouseleave', handleLeave);
    };
  }, [viewport, lightTheme, onSelectNode]);

  return (
    <canvas
      ref={canvasRef}
      className="unified-stage-canvas"
      aria-label="Asterisk 3-Act Ambient Dust, Threat Spotlight Graph, and Orbital Login Portal"
    />
  );
}
