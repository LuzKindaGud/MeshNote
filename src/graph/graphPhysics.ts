import type { Core, EventObject, NodeSingular } from 'cytoscape';

export interface PhysicsNodeState {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Pinned node (e.g. currently grabbed/dragged or just dropped anchor) */
  pinned?: boolean;
  /** Hop distance from grabbed node (0 = grabbed, 1 = direct neighbor, 2 = 2-hop neighbor) */
  hop?: 0 | 1 | 2;
}

export interface PhysicsEdgeConstraint {
  source: string;
  target: string;
  restLength: number;
}

export interface StepSpringPhysicsParams {
  nodes: PhysicsNodeState[];
  edges: PhysicsEdgeConstraint[];
  /** Elapsed time in seconds (internally clamped for numerical stability). Defaults to 1/60s. */
  dt?: number;
  /** Soft Hooke spring stiffness for 1-hop edge constraints. */
  springStiffness?: number;
  /** Coupling factor applied to edges not directly attached to a pinned node. */
  secondaryEdgeFactor?: number;
  /** Attenuated acceleration factor for 2-hop nodes (0..1). */
  twoHopAttenuation?: number;
  /** Velocity damping factor per 60fps tick (0..1). */
  damping?: number;
  /** Distance threshold below which nearby nodes gently repel each other (px). */
  repulsionDistance?: number;
  /** Maximum gentle linear repulsion force at zero separation. */
  repulsionStrength?: number;
  /** Maximum velocity magnitude (px per 60fps tick). */
  maxVelocity?: number;
  /** Maximum position displacement applied in a single step (px). */
  maxStepDisplacement?: number;
}

export interface StepSpringPhysicsResult {
  nodes: PhysicsNodeState[];
  maxVelocity: number;
  maxDisplacement: number;
}

export interface AttachGraphDragPhysicsOptions {
  reducedMotion?: boolean;
  headless?: boolean;
  /** Called when a node starts being grabbed/dragged. */
  onGrabFocus?: (nodeId: string) => void;
  /** Called when a grabbed node is released. */
  onReleaseFocus?: () => void;
  /** Maximum duration (ms) to run the damped settle loop after release. Defaults to 650ms. */
  settleDurationMs?: number;
  /** Early-stop velocity threshold (px/tick) during settle. Defaults to 0.08px. */
  sleepVelocityThreshold?: number;
}

const DEFAULT_DT = 1 / 60;
const MIN_DT = 0.001;
const MAX_DT = 0.05;
const DEFAULT_SPRING_STIFFNESS = 0.085;
const DEFAULT_SECONDARY_EDGE_FACTOR = 0.55;
const DEFAULT_TWO_HOP_ATTENUATION = 0.42;
const DEFAULT_DAMPING = 0.78;
const DEFAULT_REPULSION_DISTANCE = 62;
const DEFAULT_REPULSION_STRENGTH = 0.75;
const DEFAULT_MAX_VELOCITY = 16;
const DEFAULT_MAX_STEP_DISPLACEMENT = 14;
const DEFAULT_SETTLE_DURATION_MS = 650;
const DEFAULT_SLEEP_VELOCITY_THRESHOLD = 0.08;
const MIN_REST_LENGTH = 36;
const MAX_REST_LENGTH = 240;
const FALLBACK_REST_LENGTH = 88;
const MAX_ONE_HOP_NODES = 48;
const MAX_TOTAL_NODES = 96;

/**
 * Pure, deterministic single-step spring-force integration for elastic graph drag physics.
 * Does not mutate input node objects.
 */
export function stepSpringPhysics({
  nodes,
  edges,
  dt = DEFAULT_DT,
  springStiffness = DEFAULT_SPRING_STIFFNESS,
  secondaryEdgeFactor = DEFAULT_SECONDARY_EDGE_FACTOR,
  twoHopAttenuation = DEFAULT_TWO_HOP_ATTENUATION,
  damping = DEFAULT_DAMPING,
  repulsionDistance = DEFAULT_REPULSION_DISTANCE,
  repulsionStrength = DEFAULT_REPULSION_STRENGTH,
  maxVelocity = DEFAULT_MAX_VELOCITY,
  maxStepDisplacement = DEFAULT_MAX_STEP_DISPLACEMENT,
}: StepSpringPhysicsParams): StepSpringPhysicsResult {
  const count = nodes.length;
  if (count === 0) {
    return { nodes: [], maxVelocity: 0, maxDisplacement: 0 };
  }

  const safeDt = Math.min(Math.max(Number.isFinite(dt) ? dt : DEFAULT_DT, MIN_DT), MAX_DT);
  const tick = safeDt * 60;
  const dampFactor = Math.pow(damping, tick);

  const fx = new Float64Array(count);
  const fy = new Float64Array(count);
  const indexById = new Map<string, number>();

  for (let i = 0; i < count; i += 1) {
    indexById.set(nodes[i].id, i);
  }

  // Soft Hooke spring forces along neighborhood edges
  for (let i = 0; i < edges.length; i += 1) {
    const edge = edges[i];
    const sourceIdx = indexById.get(edge.source);
    const targetIdx = indexById.get(edge.target);
    if (sourceIdx === undefined || targetIdx === undefined || sourceIdx === targetIdx) {
      continue;
    }

    const u = nodes[sourceIdx];
    const v = nodes[targetIdx];
    let dx = v.x - u.x;
    let dy = v.y - u.y;
    let dist = Math.hypot(dx, dy);

    if (dist < 1e-4) {
      // Deterministic tiny direction avoids NaN when two nodes overlap exactly
      const angle = ((i + 1) * 2.399963229728653) % (Math.PI * 2);
      dx = Math.cos(angle);
      dy = Math.sin(angle);
      dist = 1;
    }

    const stretch = dist - edge.restLength;
    const isDirectPinnedEdge = Boolean(u.pinned || v.pinned);
    const edgeFactor = isDirectPinnedEdge ? 1 : secondaryEdgeFactor;
    const forceMag = springStiffness * edgeFactor * stretch;
    const nx = dx / dist;
    const ny = dy / dist;

    fx[sourceIdx] += nx * forceMag;
    fy[sourceIdx] += ny * forceMag;
    fx[targetIdx] -= nx * forceMag;
    fy[targetIdx] -= ny * forceMag;
  }

  // Gentle linear repulsion between nearby/overlapping nodes (bounded, never explodes)
  if (repulsionDistance > 0 && repulsionStrength > 0) {
    for (let i = 0; i < count; i += 1) {
      const a = nodes[i];
      for (let j = i + 1; j < count; j += 1) {
        const b = nodes[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let dist = Math.hypot(dx, dy);

        if (dist >= repulsionDistance) {
          continue;
        }

        if (dist < 1e-4) {
          const angle = ((i * 7 + j * 13 + 1) * 2.399963229728653) % (Math.PI * 2);
          dx = Math.cos(angle);
          dy = Math.sin(angle);
          dist = 1;
        }

        const overlap = (repulsionDistance - dist) / repulsionDistance;
        const repel = repulsionStrength * overlap;
        const nx = dx / dist;
        const ny = dy / dist;

        fx[i] -= nx * repel;
        fy[i] -= ny * repel;
        fx[j] += nx * repel;
        fy[j] += ny * repel;
      }
    }
  }

  const nextNodes: PhysicsNodeState[] = new Array(count);
  let peakVelocity = 0;
  let peakDisplacement = 0;

  for (let i = 0; i < count; i += 1) {
    const node = nodes[i];
    if (node.pinned) {
      nextNodes[i] = {
        ...node,
        vx: 0,
        vy: 0,
      };
      continue;
    }

    const attenuation = node.hop === 2 ? twoHopAttenuation : 1;
    let vx = (node.vx + fx[i] * tick * attenuation) * dampFactor;
    let vy = (node.vy + fy[i] * tick * attenuation) * dampFactor;

    const speed = Math.hypot(vx, vy);
    if (speed > maxVelocity && speed > 0) {
      const scale = maxVelocity / speed;
      vx *= scale;
      vy *= scale;
    }

    let stepX = vx * tick;
    let stepY = vy * tick;
    const stepMag = Math.hypot(stepX, stepY);
    if (stepMag > maxStepDisplacement && stepMag > 0) {
      const scale = maxStepDisplacement / stepMag;
      stepX *= scale;
      stepY *= scale;
    }

    const nextX = node.x + stepX;
    const nextY = node.y + stepY;
    const clampedSpeed = Math.hypot(vx, vy);
    const clampedDisp = Math.hypot(stepX, stepY);

    if (clampedSpeed > peakVelocity) {
      peakVelocity = clampedSpeed;
    }
    if (clampedDisp > peakDisplacement) {
      peakDisplacement = clampedDisp;
    }

    nextNodes[i] = {
      ...node,
      x: Number.isFinite(nextX) ? nextX : node.x,
      y: Number.isFinite(nextY) ? nextY : node.y,
      vx: Number.isFinite(vx) ? vx : 0,
      vy: Number.isFinite(vy) ? vy : 0,
    };
  }

  return {
    nodes: nextNodes,
    maxVelocity: peakVelocity,
    maxDisplacement: peakDisplacement,
  };
}

/**
 * Attaches smooth live spring-force hold/drag physics to a Cytoscape instance.
 * Returns a cleanup function that cancels any running rAF loop and removes listeners.
 */
export function attachGraphDragPhysics(
  cy: Core,
  options: AttachGraphDragPhysicsOptions = {}
): () => void {
  const {
    reducedMotion = false,
    headless = false,
    onGrabFocus,
    onReleaseFocus,
    settleDurationMs = DEFAULT_SETTLE_DURATION_MS,
    sleepVelocityThreshold = DEFAULT_SLEEP_VELOCITY_THRESHOLD,
  } = options;

  if (
    headless ||
    reducedMotion ||
    cy.destroyed() ||
    typeof requestAnimationFrame !== 'function' ||
    typeof cancelAnimationFrame !== 'function'
  ) {
    return () => {};
  }

  let rafId: number | null = null;
  let lastFrameTime: number | null = null;
  let settleStartTime: number | null = null;
  let pendingSettle = false;
  let isDestroyed = false;
  let activeGrabbedId: string | null = null;
  let isDragging = false;
  let neighborhoodNodes: PhysicsNodeState[] = [];
  let neighborhoodEdges: PhysicsEdgeConstraint[] = [];
  const nodeIndexById = new Map<string, number>();

  const stopLoop = () => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    lastFrameTime = null;
    settleStartTime = null;
    pendingSettle = false;
  };

  const resetState = () => {
    if (activeGrabbedId !== null && !cy.destroyed()) {
      const prev = cy.getElementById(activeGrabbedId);
      if (prev.length > 0) {
        prev.removeClass('grabbed');
      }
    }
    activeGrabbedId = null;
    isDragging = false;
    neighborhoodNodes = [];
    neighborhoodEdges = [];
    nodeIndexById.clear();
  };

  const captureNeighborhood = (grabbedNode: NodeSingular) => {
    const grabbedId = grabbedNode.id();
    const nodes: PhysicsNodeState[] = [];
    nodeIndexById.clear();

    const addNode = (node: NodeSingular, hop: 0 | 1 | 2) => {
      const id = node.id();
      if (nodeIndexById.has(id)) {
        return;
      }
      const pos = node.position();
      nodeIndexById.set(id, nodes.length);
      nodes.push({
        id,
        x: pos.x,
        y: pos.y,
        vx: 0,
        vy: 0,
        pinned: hop === 0,
        hop,
      });
    };

    addNode(grabbedNode, 0);

    const hop1 = grabbedNode.neighborhood('node').not(grabbedNode);
    const hop1Limit = Math.min(hop1.length, MAX_ONE_HOP_NODES);
    for (let i = 0; i < hop1Limit; i += 1) {
      addNode(hop1[i], 1);
    }

    for (let i = 0; i < hop1Limit && nodes.length < MAX_TOTAL_NODES; i += 1) {
      const neighbor = hop1[i];
      const hop2Candidates = neighbor.neighborhood('node');
      for (let j = 0; j < hop2Candidates.length && nodes.length < MAX_TOTAL_NODES; j += 1) {
        const candidate = hop2Candidates[j];
        if (!nodeIndexById.has(candidate.id())) {
          addNode(candidate, 2);
        }
      }
    }

    const edges: PhysicsEdgeConstraint[] = [];
    const seenEdgeIds = new Set<string>();
    const allEdges = cy.edges();
    for (let i = 0; i < allEdges.length; i += 1) {
      const edge = allEdges[i];
      const edgeId = edge.id();
      if (seenEdgeIds.has(edgeId)) {
        continue;
      }
      const sourceId = edge.source().id();
      const targetId = edge.target().id();
      const sourceIdx = nodeIndexById.get(sourceId);
      const targetIdx = nodeIndexById.get(targetId);
      if (sourceIdx === undefined || targetIdx === undefined || sourceIdx === targetIdx) {
        continue;
      }
      seenEdgeIds.add(edgeId);
      const u = nodes[sourceIdx];
      const v = nodes[targetIdx];
      const rawLength = Math.hypot(v.x - u.x, v.y - u.y);
      const restLength =
        rawLength > 1e-2
          ? Math.min(MAX_REST_LENGTH, Math.max(MIN_REST_LENGTH, rawLength))
          : FALLBACK_REST_LENGTH;
      edges.push({ source: sourceId, target: targetId, restLength });
    }

    activeGrabbedId = grabbedId;
    neighborhoodNodes = nodes;
    neighborhoodEdges = edges;
  };

  const syncPinnedNodePosition = () => {
    if (!activeGrabbedId || cy.destroyed()) {
      return;
    }
    const idx = nodeIndexById.get(activeGrabbedId);
    if (idx === undefined) {
      return;
    }
    const liveNode = cy.getElementById(activeGrabbedId);
    if (liveNode.length === 0) {
      return;
    }
    const pos = liveNode.position();
    neighborhoodNodes[idx] = {
      ...neighborhoodNodes[idx],
      x: pos.x,
      y: pos.y,
      vx: 0,
      vy: 0,
      pinned: true,
    };
  };

  const stepFrame = (timestamp: number) => {
    rafId = null;
    if (isDestroyed || cy.destroyed() || neighborhoodNodes.length === 0) {
      stopLoop();
      resetState();
      return;
    }

    const dt =
      lastFrameTime === null ? DEFAULT_DT : Math.min(MAX_DT, Math.max(MIN_DT, (timestamp - lastFrameTime) / 1000));
    lastFrameTime = timestamp;

    syncPinnedNodePosition();

    const result = stepSpringPhysics({
      nodes: neighborhoodNodes,
      edges: neighborhoodEdges,
      dt,
    });
    neighborhoodNodes = result.nodes;

    cy.batch(() => {
      for (let i = 0; i < neighborhoodNodes.length; i += 1) {
        const state = neighborhoodNodes[i];
        if (state.pinned) {
          continue;
        }
        const cyNode = cy.getElementById(state.id);
        if (cyNode.length === 0) {
          continue;
        }
        const current = cyNode.position();
        if (Math.abs(current.x - state.x) + Math.abs(current.y - state.y) > 0.01) {
          cyNode.position({ x: state.x, y: state.y });
        }
      }
    });

    if (!isDragging && pendingSettle) {
      if (settleStartTime === null) {
        settleStartTime = timestamp;
      }
      const elapsed = timestamp - settleStartTime;
      if (elapsed >= settleDurationMs || (elapsed > 60 && result.maxVelocity < sleepVelocityThreshold)) {
        stopLoop();
        resetState();
        return;
      }
    }

    rafId = requestAnimationFrame(stepFrame);
  };

  const startLoop = () => {
    if (rafId === null && !isDestroyed) {
      lastFrameTime = null;
      rafId = requestAnimationFrame(stepFrame);
    }
  };

  const handleGrab = (event: EventObject) => {
    if (isDestroyed || cy.destroyed()) {
      return;
    }
    const target = event.target as NodeSingular;
    if (!target || typeof target.isNode !== 'function' || !target.isNode()) {
      return;
    }

    stopLoop();
    if (activeGrabbedId !== null && activeGrabbedId !== target.id()) {
      const prev = cy.getElementById(activeGrabbedId);
      if (prev.length > 0) {
        prev.removeClass('grabbed');
      }
    }

    target.addClass('grabbed');
    onGrabFocus?.(target.id());
    captureNeighborhood(target);
    isDragging = true;
    pendingSettle = false;
    settleStartTime = null;
    startLoop();
  };

  const handleDrag = (event: EventObject) => {
    if (isDestroyed || cy.destroyed() || !isDragging) {
      return;
    }
    const target = event.target as NodeSingular;
    if (!target || target.id() !== activeGrabbedId) {
      return;
    }
    syncPinnedNodePosition();
    startLoop();
  };

  const handleFree = (event: EventObject) => {
    if (isDestroyed || cy.destroyed()) {
      return;
    }
    const target = event.target as NodeSingular;
    if (target && typeof target.removeClass === 'function') {
      target.removeClass('grabbed');
    }
    if (!target || target.id() !== activeGrabbedId) {
      return;
    }
    syncPinnedNodePosition();
    isDragging = false;
    pendingSettle = true;
    settleStartTime = null;
    onReleaseFocus?.();
    startLoop();
  };

  const cleanup = () => {
    if (isDestroyed) {
      return;
    }
    isDestroyed = true;
    stopLoop();
    if (!cy.destroyed()) {
      cy.off('grab', 'node', handleGrab);
      cy.off('drag', 'node', handleDrag);
      cy.off('free', 'node', handleFree);
      cy.off('destroy', cleanup);
      if (activeGrabbedId !== null) {
        const prev = cy.getElementById(activeGrabbedId);
        if (prev.length > 0) {
          prev.removeClass('grabbed');
        }
      }
    }
    activeGrabbedId = null;
    isDragging = false;
    neighborhoodNodes = [];
    neighborhoodEdges = [];
    nodeIndexById.clear();
  };

  cy.on('grab', 'node', handleGrab);
  cy.on('drag', 'node', handleDrag);
  cy.on('free', 'node', handleFree);
  cy.on('destroy', cleanup);

  return cleanup;
}
