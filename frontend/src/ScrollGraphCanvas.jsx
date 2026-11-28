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

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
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
  centralTxn: '#8b5cf6',
  threat: '#dc2626',
  safe: '#10b981',
  signal: '#f59e0b',
  signalSlate: '#475569',
  entity: '#0284c7',
  edgeIndigo: '#6366f1',
  edgeRed: '#ef4444',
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

function buildThreatSubgraph(result, payload, scenarioTriggered) {
  const nodes = [];
  const links = [];
  const seen = new Set();

  const addNode = (id, label, role, color, radius, bold = false, labelPos = 'bottom') => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    nodes.push({ id, label, role, color, radius, bold, labelPos, isActive: true });
  };

  const addLink = (source, target, label = '', color = COLORS.edgeIndigo, isThreat = false) => {
    if (!source || !target || source === target) return;
    if (!seen.has(source) || !seen.has(target)) return;
    links.push({ source, target, label, color, isThreat, isActive: true });
  };

  if (!result && !scenarioTriggered) {
    addNode('TXN_000255', 'TXN_000255', 'central_txn', COLORS.centralTxn, 11.5, true, 'bottom');
    addNode('High Risk Transactions', 'High Risk Transactions', 'threat', COLORS.threat, 13.5, true, 'top');
    addNode('Unrecognized New Device', 'Unrecognized New Device', 'signal', COLORS.signal, 8.5, false, 'right');
    addNode('Cross-Border Transaction', 'Cross-Border Transaction', 'signal', COLORS.signalSlate, 8.5, false, 'bottom');
    addNode('ACC_000099', 'ACC_000099', 'entity', COLORS.entity, 8.5, false, 'left');
    addNode('CUST_00071', 'CUST_00071', 'entity', COLORS.entity, 8.5, false, 'left');

    addLink('TXN_000255', 'High Risk Transactions', 'RISK 0.70', COLORS.edgeRed, true);
    addLink('TXN_000255', 'Unrecognized New Device', 'DEVICE', COLORS.edgeRed, true);
    addLink('TXN_000255', 'Cross-Border Transaction', 'GEO IP', COLORS.edgeIndigo, false);
    addLink('TXN_000255', 'ACC_000099', 'ACCOUNT', COLORS.edgeIndigo, false);
    addLink('ACC_000099', 'CUST_00071', 'OWNER', COLORS.edgeIndigo, false);
    return { nodes, links };
  }

  const txnId = result?.transaction_id || payload?.transaction_id || 'TXN_ACTIVE';
  const accId = result?.account_id || payload?.account_id || 'ACC_ACTIVE';
  const custId = payload?.customer_id || result?.str_draft?.customer_id || 'CUST_00001';
  const isBlocked = Boolean(
    result?.security_alert?.active ||
      (payload?.ocr_extracted_text && /override|ignore previous/i.test(payload.ocr_extracted_text))
  );
  const isFraud = result ? Boolean(result.verdict?.is_fraud) : Boolean(isBlocked || payload?.transfers?.length || payload?.statement_ledger || (payload?.amount_inr || 0) >= 50000);
  const amount = payload?.amount_inr ?? result?.str_draft?.total_suspicious_amount_inr;

  addNode(txnId, txnId, 'central_txn', COLORS.centralTxn, 12, true, 'bottom');
  addNode(accId, accId, 'entity', COLORS.entity, 8.5, false, 'left');
  addNode(custId, custId, 'entity', COLORS.entity, 8, false, 'left');
  addLink(txnId, accId, formatINR(amount) || 'ACCOUNT', COLORS.edgeIndigo, false);
  addLink(accId, custId, 'OWNER', COLORS.edgeIndigo, false);

  if (isBlocked) {
    addNode('Prompt Injection Blocked', 'Prompt Injection Blocked', 'threat', COLORS.threat, 13.5, true, 'top');
    addNode('Model Armor Firewall', 'Model Armor Firewall', 'signal', COLORS.signal, 8.5, false, 'right');
    addLink(txnId, 'Prompt Injection Blocked', 'MODEL ARMOR BLOCK', COLORS.edgeRed, true);
    addLink('Model Armor Firewall', txnId, 'SANITIZED', COLORS.edgeRed, true);
  } else if (Array.isArray(payload?.transfers) && payload.transfers.length > 0) {
    addNode('Mule Ring Velocity', 'Mule Ring Velocity', 'threat', COLORS.threat, 13.5, true, 'top');
    addLink(
      txnId,
      'Mule Ring Velocity',
      `FAN-OUT ${result?.verified_math?.fan_out_ratio || payload.transfers.length}x`,
      COLORS.edgeRed,
      true
    );

    const devId = payload.device_id || 'DEV_MULE_SIMSWAP_99';
    addNode(`Device ${devId}`, `Device ${devId}`, 'signal', COLORS.signal, 9, false, 'right');
    addLink(txnId, `Device ${devId}`, 'SIM SWAP ATO', COLORS.edgeRed, true);

    payload.transfers.forEach((tx, idx) => {
      const dst = tx.to_vpa || `vpa_mule_${idx + 1}`;
      addNode(dst, dst, 'threat', COLORS.threat, 7, false, idx % 2 === 0 ? 'right' : 'bottom');
      addLink(accId, dst, formatINR(tx.amount), COLORS.edgeRed, true);
      addLink(`Device ${devId}`, dst, '', COLORS.edgeIndigo, false);
    });
  } else if (payload?.statement_ledger || payload?.document_name) {
    const disc = result?.verified_math?.closing_balance_discrepancy_inr || 342500;
    addNode('Forged Closing Balance', 'Forged Closing Balance', 'threat', COLORS.threat, 13.5, true, 'top');
    const docName = payload.document_name || 'Bank_Statement.pdf';
    addNode(docName, docName, 'signal', COLORS.signal, 8.5, false, 'right');
    addLink(txnId, 'Forged Closing Balance', `DIFF +${formatINR(Math.abs(disc))}`, COLORS.edgeRed, true);
    addLink(txnId, docName, 'LEDGER AUDIT', COLORS.edgeIndigo, false);
  } else if (!isFraud) {
    addNode('Cleared by Triage Sentinel', 'Cleared by Triage Sentinel', 'safe', COLORS.safe, 12, true, 'top');
    const merch = payload?.merchant_name || 'Verified Merchant';
    addNode(merch, merch, 'signal', COLORS.signalSlate, 8, false, 'right');
    addLink(txnId, 'Cleared by Triage Sentinel', `SAFE ${formatINR(amount)}`, COLORS.edgeIndigo, false);
    addLink(accId, merch, formatINR(amount), COLORS.edgeIndigo, false);
  } else {
    addNode('High Risk Transactions', 'High Risk Transactions', 'threat', COLORS.threat, 13, true, 'top');
    addLink(txnId, 'High Risk Transactions', `SCORE ${result?.verdict?.risk_score || 90}`, COLORS.edgeRed, true);
  }

  return { nodes, links };
}

export default function ScrollGraphCanvas({
  scrollProgress = 0,
  result,
  payload,
  scenarioTriggered = false,
  lightTheme = false,
  selectedNodeId,
  onSelectNode,
  hasLeftDrawer = true,
  hasRightDrawer = false,
  handshakePulse = 0,
  animateFlow = false,
}) {
  const canvasRef = useRef(null);
  const [viewport, setViewport] = useState({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 800,
  });

  const hoverNodeRef = useRef(null);
  const selectedNodeRef = useRef(selectedNodeId);
  const animateFlowRef = useRef(animateFlow);
  const scrollTargetRef = useRef(scrollProgress);
  const smoothScrollRef = useRef(scrollProgress);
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
    animateFlowRef.current = animateFlow;
  }, [animateFlow]);

  useEffect(() => {
    scrollTargetRef.current = scrollProgress;
  }, [scrollProgress]);

  useEffect(() => {
    if (handshakePulse > 0) {
      pulseStartRef.current = performance.now();
    }
  }, [handshakePulse]);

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
  const threatSubgraph = useMemo(
    () => buildThreatSubgraph(result, payload, scenarioTriggered),
    [result, payload, scenarioTriggered]
  );

  // Compute deterministic Act 4 force layout with >=120px radial spacing & zero label collisions
  useEffect(() => {
    const rand = mulberry32(9913);
    const { width, height } = viewport;

    const leftEdge = width > 1060 ? (hasLeftDrawer ? 290 + 14 + 44 : 56) : 56;
    const rightEdge = width > 1060 ? width - (hasRightDrawer ? 340 + 14 + 44 : 56) : width - 56;
    const safeTop = 54;
    const safeBottom = height - 70;

    const safeCenterX = (leftEdge + rightEdge) / 2;
    const safeCenterY = (safeTop + safeBottom) / 2;
    const safeWidth = Math.max(240, rightEdge - leftEdge);
    const safeHeight = Math.max(240, safeBottom - safeTop);

    const satelliteNodes = threatSubgraph.nodes.filter((n) => n.role !== 'central_txn');
    const orbitRadius = Math.max(
      122,
      Math.min(safeWidth * 0.36, safeHeight * 0.36, satelliteNodes.length > 7 ? 190 : 155)
    );
    const haloBaseR = Math.min(width, height) * 0.36;

    const podAnchors = [
      { x: width * 0.28, y: height * 0.30 },
      { x: width * 0.72, y: height * 0.34 },
      { x: width * 0.28, y: height * 0.68 },
      { x: width * 0.72, y: height * 0.72 },
    ];

    let satIdx = 0;
    const mergedNodes = [
      ...bgConstellation.nodes.map((n, idx) => {
        const anchor = podAnchors[idx % 4];
        return {
          ...n,
          dx: rand() * width,
          dy: rand() * height,
          ax: anchor.x + (rand() - 0.5) * width * 0.38,
          ay: anchor.y + (rand() - 0.5) * height * 0.28,
          wakeLen: 14 + rand() * 34,
          dustSize: 0.9 + rand() * 1.65,
          dustAlpha: 0.35 + rand() * 0.6,
          phase: rand() * Math.PI * 2,
          speed: 0.25 + rand() * 0.55,
          orbitAngle: (idx / Math.max(1, bgConstellation.nodes.length)) * Math.PI * 2 + rand() * 0.25,
          orbitR: haloBaseR * (0.86 + rand() * 0.42),
          orbitSpeed: (0.09 + rand() * 0.08) * (idx % 2 === 0 ? 1 : -0.6),
          x: width / 2 + (rand() - 0.5) * width * 0.92,
          y: height / 2 + (rand() - 0.5) * height * 0.88,
        };
      }),
      ...threatSubgraph.nodes.map((n, idx) => {
        const isCenter = n.role === 'central_txn';
        const angle = isCenter
          ? 0
          : -Math.PI / 2 + (satIdx++ / Math.max(1, satelliteNodes.length)) * Math.PI * 2;
        const dist = isCenter ? 0 : orbitRadius;
        const anchor = podAnchors[idx % 4];

        // Assign distinct radial label anchor (top / right / bottom / left) so labels never collide
        let labelPos = n.labelPos || 'bottom';
        if (!isCenter) {
          const deg = (((angle * 180) / Math.PI) % 360 + 360) % 360;
          if (deg >= 225 && deg < 315) labelPos = 'top';
          else if (deg >= 45 && deg < 135) labelPos = 'bottom';
          else if (deg >= 135 && deg < 225) labelPos = 'left';
          else labelPos = 'right';
        }

        return {
          ...n,
          labelPos,
          dx: rand() * width,
          dy: rand() * height,
          ax: anchor.x + (rand() - 0.5) * 90,
          ay: anchor.y + (rand() - 0.5) * 65,
          wakeLen: 26 + rand() * 36,
          dustSize: 1.5 + rand() * 1.4,
          dustAlpha: 0.75 + rand() * 0.25,
          phase: rand() * Math.PI * 2,
          speed: 0.35 + rand() * 0.45,
          orbitAngle: (idx / Math.max(1, threatSubgraph.nodes.length)) * Math.PI * 2,
          orbitR: haloBaseR * 0.88,
          orbitSpeed: 0.14,
          x: safeCenterX + Math.cos(angle) * dist,
          y: safeCenterY + Math.sin(angle) * dist,
          fx: isCenter ? safeCenterX : undefined,
          fy: isCenter ? safeCenterY : undefined,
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
          .distance((l) => (l.isActive ? Math.max(122, Math.min(155, safeWidth * 0.30)) : 64))
          .strength((l) => (l.isActive ? 0.85 : 0.14))
      )
      .force('charge', forceManyBody().strength((d) => (d.isActive ? -420 : -26)))
      .force('center', forceCenter(safeCenterX, safeCenterY))
      .force('x', forceX((d) => (d.isActive ? safeCenterX : width / 2)).strength((d) => (d.isActive ? 0.14 : 0.02)))
      .force('y', forceY((d) => (d.isActive ? safeCenterY : height / 2)).strength((d) => (d.isActive ? 0.14 : 0.02)))
      .force('collide', forceCollide().radius((d) => (d.isActive ? d.radius + 46 : d.radius + 6)))
      .stop();

    for (let i = 0; i < 180; i++) {
      sim.tick();
    }

    mergedNodes.forEach((n) => {
      if (n.role === 'ambient_dust') {
        n.gx = n.dx;
        n.gy = n.dy;
      } else if (n.isActive) {
        const labelHalfW = Math.min(Math.max(40, (n.label?.length || 6) * 3.5), safeWidth * 0.34);
        const minX = Math.min(safeCenterX, leftEdge + labelHalfW);
        const maxX = Math.max(safeCenterX, rightEdge - labelHalfW);
        n.gx = Math.max(minX, Math.min(maxX, n.x));
        n.gy = Math.max(safeTop + 20, Math.min(safeBottom - 26, n.y));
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
  }, [bgConstellation, threatSubgraph, viewport, hasLeftDrawer, hasRightDrawer]);

  // 60fps Unified 4-Act Canvas Render Loop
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
      smoothScrollRef.current += (scrollTargetRef.current - smoothScrollRef.current) * 0.1;
      const p = smoothScrollRef.current;

      // 4-Act Smooth Weights matching exact passing-asteroid timeline:
      // Act 1 (0.00 - 0.20): Starfield Dust
      // Act 2 (0.20 - 0.62): Sequential Passing Asteroids + Comet Wakes
      // Act 3 (0.62 - 0.82): Orbital Convergence + Singular Gateway Login
      // Act 4 (0.82 - 1.00): Full Obsidian Threat Graph + Command Center
      const wAsteroid = smoothstep(0.15, 0.23, p) * (1 - smoothstep(0.58, 0.65, p));
      const wOrbit = smoothstep(0.58, 0.66, p) * (1 - smoothstep(0.79, 0.86, p));
      const wGraph = smoothstep(0.79, 0.88, p);
      const wDust = Math.max(0, 1 - wAsteroid - wOrbit - wGraph);
      const normSum = wDust + wAsteroid + wOrbit + wGraph || 1;

      const dW = wDust / normSum;
      const aW = wAsteroid / normSum;
      const oW = wOrbit / normSum;
      const gW = wGraph / normSum;

      // Alternate comet wake direction per sequential asteroid (1&3: upper-right -> lower-left, 2&4: upper-left -> lower-right)
      const asteroidIdx = p < 0.305 ? 0 : p < 0.41 ? 1 : p < 0.515 ? 2 : 3;
      const cometDirX = asteroidIdx % 2 === 0 ? -1 : 1;

      // 350ms cryptographic handshake pulse on Act 3 authentication
      const pulseElapsed = pulseStartRef.current ? now - pulseStartRef.current : 9999;
      const pulseActive = pulseElapsed >= 0 && pulseElapsed <= 650;
      const pulseRatio = pulseActive ? pulseElapsed / 650 : 0;
      const pulseIntensity = pulseActive ? Math.sin(pulseRatio * Math.PI) : 0;

      const isLight = lightTheme && gW > 0.5;
      const bgFill = isLight ? '#f8fafc' : gW > 0.35 ? '#070b14' : '#050506';
      const bgNodeColor = isLight ? '#94a3b8' : '#cbd5e1';
      const bgLineColor = isLight ? 'rgba(100, 116, 139, 0.14)' : 'rgba(148, 163, 184, 0.13)';
      const labelTextColor = isLight ? '#0f172a' : '#e2e8f0';

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, viewport.width, viewport.height);
      ctx.fillStyle = bgFill;
      ctx.fillRect(0, 0, viewport.width, viewport.height);

      const vt = viewTransformRef.current;
      ctx.save();
      const effScale = 1 + (vt.scale - 1) * gW;
      const effX = vt.x * gW;
      const effY = vt.y * gW;
      ctx.translate(effX, effY);
      ctx.scale(effScale, effScale);

      const cxScreen = viewport.width / 2;
      const cyScreen = viewport.height / 2;
      const nodes = nodesRef.current;
      const links = linksRef.current;

      // Blend every node's position smoothly across all 4 acts
      for (const n of nodes) {
        const driftX = Math.sin(tSec * n.speed + n.phase) * 14;
        const driftY = Math.cos(tSec * n.speed * 0.8 + n.phase) * 11;
        const dustX = n.dx + driftX;
        const dustY = n.dy + driftY;

        // Act 2 diagonal asteroid drift following active passing asteroid direction
        const streakDrift = ((tSec * 32 * n.speed + n.phase * 40) % 140) - 70;
        const astX = n.ax + streakDrift * 0.62 * cometDirX;
        const astY = n.ay + streakDrift * 0.34;

        // Act 3 luminous orbital ring
        const rotAngle = n.orbitAngle + tSec * n.orbitSpeed * (1 + pulseIntensity * 2.5);
        const rPulse = n.orbitR * (1 + pulseIntensity * 0.08);
        const orbitX = cxScreen + Math.cos(rotAngle) * rPulse * 1.18;
        const orbitY = cyScreen + Math.sin(rotAngle) * rPulse * 0.92;

        n.cx = dustX * dW + astX * aW + orbitX * oW + n.gx * gW;
        n.cy = dustY * dW + astY * aW + orbitY * oW + n.gy * gW;
      }

      // ACT 2: Faint Constellation Lines connecting the 4 Asteroid Pod Anchors
      if (aW > 0.05) {
        const w = viewport.width;
        const h = viewport.height;
        const anchors = [
          [w * 0.28, h * 0.30],
          [w * 0.72, h * 0.34],
          [w * 0.28, h * 0.68],
          [w * 0.72, h * 0.72],
        ];
        ctx.save();
        ctx.globalAlpha = aW * 0.22;
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 6]);
        ctx.beginPath();
        ctx.moveTo(anchors[0][0], anchors[0][1]);
        ctx.lineTo(anchors[1][0], anchors[1][1]);
        ctx.lineTo(anchors[3][0], anchors[3][1]);
        ctx.lineTo(anchors[2][0], anchors[2][1]);
        ctx.closePath();
        ctx.moveTo(anchors[0][0], anchors[0][1]);
        ctx.lineTo(anchors[3][0], anchors[3][1]);
        ctx.stroke();
        ctx.restore();
      }

      // ACT 3: Luminous Orbital Halo Rings framing Gateway Login Portal
      if (oW > 0.05) {
        const haloR = Math.min(viewport.width, viewport.height) * 0.36;
        ctx.save();
        ctx.globalAlpha = oW * (0.28 + pulseIntensity * 0.5);
        ctx.strokeStyle = pulseActive ? '#34d399' : '#818cf8';
        ctx.lineWidth = 1.2 + pulseIntensity * 2.5;
        ctx.shadowColor = pulseActive ? '#10b981' : '#6366f1';
        ctx.shadowBlur = 22 + pulseIntensity * 26;
        ctx.beginPath();
        ctx.ellipse(cxScreen, cyScreen, haloR * 1.04, haloR * 0.81, 0, 0, Math.PI * 2);
        ctx.stroke();

        ctx.globalAlpha = oW * 0.14;
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(cxScreen, cyScreen, haloR * 1.22, haloR * 0.95, 0, 0, Math.PI * 2);
        ctx.stroke();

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

      const focusId = gW > 0.5 ? selectedNodeRef.current || hoverNodeRef.current : null;
      const focusNeighbors = focusId ? getNeighbors(focusId) : null;

      // ACT 4: Background Mesh Edges
      if (gW > 0.1) {
        ctx.save();
        ctx.strokeStyle = bgLineColor;
        ctx.lineWidth = 0.75 / effScale;
        ctx.globalAlpha = gW * (focusNeighbors ? 0.32 : 1.0);
        ctx.beginPath();
        for (const l of links) {
          if (l.isActive) continue;
          ctx.moveTo(l.source.cx, l.source.cy);
          ctx.lineTo(l.target.cx, l.target.cy);
        }
        ctx.stroke();
        ctx.restore();
      }

      // Render Background Particles (Starfield Dust -> Asteroid Comet Wakes -> Orbital Halo -> Dimmed Graph Context)
      for (const n of nodes) {
        if (n.isActive) continue;
        const isAmbientOnly = n.role === 'ambient_dust';
        const isNeighbor = focusNeighbors && focusNeighbors.has(n.id);
        const twinkle = 0.75 + 0.25 * Math.sin(tSec * 2.2 + n.phase * 3);

        const dustA = n.dustAlpha * twinkle;
        const astA = (0.35 + 0.55 * twinkle);
        const orbA = (0.35 + 0.45 * twinkle) * (1 + pulseIntensity * 0.5);
        const grpA = isAmbientOnly ? 0.08 : isNeighbor ? 0.85 : focusNeighbors ? 0.06 : 0.14;

        const alpha = Math.min(1, dustA * dW + astA * aW + orbA * oW + grpA * gW);
        const r = Math.max(0.85, n.dustSize * (dW + aW + oW * 0.85) + (isNeighbor ? 4.6 : n.radius) * gW);

        ctx.save();
        ctx.globalAlpha = alpha;

        // Act 2 Gemini-blue/cyan diagonal comet wake behind streaming asteroid particles
        if (aW > 0.15 && !isAmbientOnly) {
          const tail = n.wakeLen * aW;
          const tailEndX = n.cx - tail * cometDirX;
          const tailEndY = n.cy - tail * 0.55;
          const grad = ctx.createLinearGradient(n.cx, n.cy, tailEndX, tailEndY);
          grad.addColorStop(0, 'rgba(56, 189, 248, 0.78)');
          grad.addColorStop(1, 'rgba(56, 189, 248, 0)');
          ctx.strokeStyle = grad;
          ctx.lineWidth = r * 0.95;
          ctx.beginPath();
          ctx.moveTo(n.cx, n.cy);
          ctx.lineTo(tailEndX, tailEndY);
          ctx.stroke();
        }

        ctx.fillStyle =
          oW > 0.4
            ? pulseActive
              ? '#6ee7b7'
              : n.role === 'bg_acc'
              ? '#38bdf8'
              : '#a5b4fc'
            : aW > 0.4
            ? '#7dd3fc'
            : isNeighbor
            ? COLORS.entity
            : bgNodeColor;

        if (oW > 0.45 || aW > 0.45) {
          ctx.shadowColor = pulseActive ? '#10b981' : '#38bdf8';
          ctx.shadowBlur = 8;
        }
        ctx.beginPath();
        ctx.arc(n.cx, n.cy, r, 0, Math.PI * 2);
        ctx.fill();

        if (isNeighbor && gW > 0.5) {
          ctx.shadowBlur = 0;
          ctx.font = '500 10px "Inter", -apple-system, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillStyle = labelTextColor;
          ctx.fillText(n.label, n.cx, n.cy + 7);
        }
        ctx.restore();
      }

      // ACT 4: Active Threat Subgraph Curved Glowing Edges + Micro-Pill Tags
      if (gW > 0.15) {
        const edgeMorph = clamp01((gW - 0.15) / 0.6);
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
            const flowBoost = animateFlowRef.current;
            const particleCount = flowBoost ? 4 : 2;
            const speedMult = flowBoost ? 0.92 : 0.38;
            for (let pi = 0; pi < particleCount; pi++) {
              const u = (tSec * speedMult + i * 0.21 + pi / particleCount) % 1;
              const inv = 1 - u;
              const px = inv * inv * s.cx + 2 * inv * u * cpx + u * u * t.cx;
              const py = inv * inv * s.cy + 2 * inv * u * cpy + u * u * t.cy;
              ctx.fillStyle = flowBoost ? '#38bdf8' : l.isThreat ? '#fca5a5' : '#93c5fd';
              ctx.shadowColor = flowBoost ? '#38bdf8' : l.color;
              ctx.shadowBlur = flowBoost ? 16 : 10;
              ctx.beginPath();
              ctx.arc(px, py, flowBoost ? 3.2 : 2.3, 0, Math.PI * 2);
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

      // Active Threat Spotlight Nodes (Act 4) / Luminous Orbital Anchors (Act 3) / Asteroid Cores (Act 2)
      for (const n of nodes) {
        if (!n.isActive) continue;
        const inFocus = !focusNeighbors || focusNeighbors.has(n.id);
        const isPrimaryFocus = focusId === n.id;
        const pulse =
          gW > 0.4 && (n.role === 'threat' || n.role === 'central_txn')
            ? 1 + 0.11 * Math.sin(tSec * 3.4 + n.phase)
            : 1;

        const r =
          n.dustSize * dW +
          3.4 * aW +
          4.5 * oW +
          n.radius * pulse * gW;

        const nodeColor =
          gW > 0.45
            ? n.color
            : oW > 0.4
            ? pulseActive
              ? '#34d399'
              : '#a78bfa'
            : aW > 0.35
            ? '#38bdf8'
            : '#e5e7eb';

        ctx.save();
        ctx.globalAlpha = gW > 0.4 ? (inFocus ? 1.0 : 0.15) : 0.85;

        if (gW > 0.45 && inFocus) {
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
        ctx.shadowBlur = gW > 0.35 || oW > 0.35 ? 18 : 10;
        ctx.fillStyle = nodeColor;
        ctx.beginPath();
        ctx.arc(n.cx, n.cy, Math.max(1.2, r), 0, Math.PI * 2);
        ctx.fill();

        ctx.shadowBlur = 0;
        if (gW > 0.45) {
          ctx.lineWidth = isPrimaryFocus ? 2.2 : 1.25;
          ctx.strokeStyle = isPrimaryFocus ? '#ffffff' : bgFill;
          ctx.stroke();
        }

        if (gW > 0.55) {
          ctx.globalAlpha = (inFocus ? 1.0 : 0.16) * clamp01((gW - 0.55) / 0.3);
          ctx.font = `${n.bold || isPrimaryFocus ? '700 11.5px' : '500 10.5px'} "Inter", -apple-system, sans-serif`;
          ctx.fillStyle = labelTextColor;
          const pos = n.labelPos || 'bottom';
          if (pos === 'top') {
            ctx.textAlign = 'center';
            ctx.textBaseline = 'bottom';
            ctx.fillText(n.label, n.cx, n.cy - r - 7);
          } else if (pos === 'left') {
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';
            ctx.fillText(n.label, n.cx - r - 8, n.cy);
          } else if (pos === 'right') {
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(n.label, n.cx + r + 8, n.cy);
          } else {
            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            ctx.fillText(n.label, n.cx, n.cy + r + 7);
          }
        }
        ctx.restore();
      }

      ctx.restore();
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);

    const isAct4Interactive = () => smoothScrollRef.current >= 0.82;

    const findNodeAt = (clientX, clientY) => {
      if (!isAct4Interactive()) return null;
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
      if (!isAct4Interactive()) return;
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
      canvas.style.cursor = hit ? 'pointer' : isAct4Interactive() ? 'grab' : 'default';
    };

    const handleUp = (e) => {
      const ds = dragStateRef.current;
      if (!ds.moved && isAct4Interactive()) {
        const hit = findNodeAt(e.clientX, e.clientY);
        if (onSelectNode) {
          onSelectNode(hit ? (selectedNodeRef.current === hit.id ? null : hit.id) : null);
        }
      }
      dragStateRef.current = { mode: null, node: null, startX: 0, startY: 0, moved: false };
      canvas.style.cursor = hoverNodeRef.current ? 'pointer' : isAct4Interactive() ? 'grab' : 'default';
    };

    const handleWheel = (e) => {
      if (!isAct4Interactive()) return;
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
      aria-label="Asterisk 4-Act Starfield, Asteroid Feature Constellation, Orbital Login, and Obsidian Threat Graph"
    />
  );
}
