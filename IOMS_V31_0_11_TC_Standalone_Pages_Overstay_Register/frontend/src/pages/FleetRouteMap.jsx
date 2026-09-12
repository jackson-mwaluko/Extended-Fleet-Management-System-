/** Compact hub-and-spoke map — Tanzania hub → East/Central Africa */

const HUB = {
  id: 'hub',
  x: 90,
  y: 86,
  label: 'TANZANIA',
  sublabel: 'DAR ES SALAAM',
  code: 'TZ',
};

const NODES = [
  { id: 'nairobi', x: 92, y: 12, label: 'NAIROBI', code: 'KE' },
  { id: 'kampala', x: 74, y: 10, label: 'KAMPALA', code: 'UG' },
  { id: 'bujumbura', x: 8, y: 14, label: 'BUJUMBURA', code: 'BI' },
  { id: 'kigali', x: 6, y: 36, label: 'KIGALI', code: 'RW' },
  { id: 'lilongwe', x: 10, y: 50, label: 'LILONGWE', code: 'MW', truck: true },
  { id: 'lubumbashi', x: 5, y: 62, label: 'LUBUMBASHI', code: 'DRC' },
  { id: 'lusaka', x: 7, y: 78, label: 'LUSAKA', code: 'ZM' },
];

/** Fixed edge positions — kept away from centre login form */
const LABEL_ANCHORS = {
  nairobi: { lx: 96, ly: 4.5, anchor: 'end' },
  kampala: { lx: 72, ly: 3, anchor: 'middle' },
  bujumbura: { lx: 1.5, ly: 7, anchor: 'start' },
  kigali: { lx: 1.5, ly: 26, anchor: 'start' },
  lilongwe: { lx: 1.5, ly: 40, anchor: 'start' },
  lubumbashi: { lx: 1.5, ly: 54, anchor: 'start' },
  lusaka: { lx: 1.5, ly: 68, anchor: 'start' },
  hub: { lx: 98, ly: 96, anchor: 'end' },
};

function extendLine(x1, y1, x2, y2, padStart = 4, padEnd = 6) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  return {
    x1: x1 - ux * padStart,
    y1: y1 - uy * padStart,
    x2: x2 + ux * padEnd,
    y2: y2 + uy * padEnd,
  };
}

function labelBox(node, isHub = false) {
  const { id, label, code, sublabel } = node;
  const anchorCfg = LABEL_ANCHORS[isHub ? 'hub' : id];
  const line = isHub ? label : `${label} · ${code}`;
  const pillW = Math.max(13, line.length * 0.82 + 3.8);
  const pillH = isHub && sublabel ? 5.4 : 3.8;
  const { lx, ly, anchor } = anchorCfg;

  let x;
  if (anchor === 'start') x = lx;
  else if (anchor === 'end') x = lx - pillW;
  else x = lx - pillW / 2;

  return {
    x,
    y: ly,
    w: pillW,
    h: pillH,
    tx: anchor === 'start' ? lx + pillW / 2 : anchor === 'end' ? lx - pillW / 2 : lx,
    ty: isHub && sublabel ? ly + 2.1 : ly + 2.5,
    anchor: 'middle',
    line,
    subline: isHub ? sublabel : null,
    nodeX: node.x,
    nodeY: node.y,
  };
}

function SemiTruckIcon({ className = '', transform = 'translate(-2.3, -1.1) scale(0.8)' }) {
  return (
    <g className={`fleet-route-map__semi ${className}`.trim()} transform={transform}>
      <rect x="0" y="1.05" width="5.2" height="1.55" rx="0.18" className="fleet-route-map__semi-trailer" />
      <rect x="0.35" y="1.25" width="4.5" height="0.42" rx="0.1" className="fleet-route-map__semi-container" />
      <path d="M5.2 1.15 L6.35 1.15 L6.65 1.55 L6.65 2.35 L5.2 2.35 Z" className="fleet-route-map__semi-cab" />
      <path d="M5.65 1.28 L6.38 1.28 L6.48 1.62 L5.65 1.62 Z" className="fleet-route-map__semi-glass" />
      <circle cx="1.15" cy="2.95" r="0.38" className="fleet-route-map__semi-wheel" />
      <circle cx="3.85" cy="2.95" r="0.38" className="fleet-route-map__semi-wheel" />
      <circle cx="5.95" cy="2.95" r="0.38" className="fleet-route-map__semi-wheel" />
    </g>
  );
}

function RouteTruck({ path, dur, begin = 0 }) {
  return (
    <g className="fleet-route-map__road-truck">
      <g>
        <animateMotion dur={dur} begin={`${begin}s`} repeatCount="indefinite" path={path} rotate="auto" calcMode="linear" />
        <SemiTruckIcon className="fleet-route-map__road-truck-icon" />
      </g>
    </g>
  );
}

function CityLabel({ node, isHub = false, isActive = false }) {
  const box = labelBox(node, isHub);
  const linkX = box.anchor === 'middle' ? box.x + box.w / 2 : box.tx;
  const linkY = box.y + box.h / 2;

  return (
    <g
      className={`fleet-route-map__label-wrap${isActive ? ' fleet-route-map__label-wrap--active' : ''}${isHub ? ' fleet-route-map__label-wrap--hub' : ''}`}
    >
      <line
        x1={linkX}
        y1={linkY}
        x2={box.nodeX}
        y2={box.nodeY}
        className="fleet-route-map__label-link"
      />
      <rect x={box.x - 0.35} y={box.y - 0.35} width={box.w + 0.7} height={box.h + 0.7} rx="1.1" className="fleet-route-map__label-shadow" />
      <rect x={box.x} y={box.y} width={box.w} height={box.h} rx="1" className="fleet-route-map__label-pill" />
      <text x={box.tx} y={box.ty} textAnchor="middle" className="fleet-route-map__label">
        <tspan x={box.tx} dy="0" className="fleet-route-map__label-city">{box.line}</tspan>
        {box.subline && (
          <tspan x={box.tx} dy="2.1" className="fleet-route-map__label-sub">{box.subline}</tspan>
        )}
      </text>
    </g>
  );
}

export default function FleetRouteMap({
  className = '',
  variant = 'dark',
  interactive = false,
  activeNode = null,
  onNodeEnter = null,
  onNodeLeave = null,
  uid = 'default',
}) {
  const isLight = variant === 'light' || variant === 'bg';
  const gridId = `routeGrid-${uid}`;
  const hubGlowId = `hubGlow-${uid}`;

  return (
    <svg
      className={`fleet-route-map fleet-route-map--${variant} ${className}`.trim()}
      viewBox="0 0 100 100"
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
    >
      <defs>
        <pattern id={gridId} width="8" height="8" patternUnits="userSpaceOnUse">
          <path d="M 8 0 L 0 0 0 8" fill="none" stroke={isLight ? 'rgba(14, 165, 233, 0.1)' : 'rgba(56, 189, 248, 0.08)'} strokeWidth="0.12" />
        </pattern>
        <linearGradient id={hubGlowId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="rgba(249, 115, 22, 0.45)" />
          <stop offset="100%" stopColor="rgba(249, 115, 22, 0)" />
        </linearGradient>
      </defs>

      <rect width="100" height="100" fill={`url(#${gridId})`} />

      {NODES.map((node, i) => {
        const seg = extendLine(HUB.x, HUB.y, node.x, node.y, 5, 7);
        const truckPath = `M ${HUB.x} ${HUB.y} L ${node.x} ${node.y}`;
        return (
          <g key={node.id} className="fleet-route-map__route">
            <line x1={seg.x1} y1={seg.y1} x2={seg.x2} y2={seg.y2} className="fleet-route-map__road-base" />
            <line x1={seg.x1} y1={seg.y1} x2={seg.x2} y2={seg.y2} className="fleet-route-map__line" style={{ animationDelay: `${i * 0.35}s` }} />
            <RouteTruck path={truckPath} dur={`${5.5 + i * 0.4}s`} begin={i * 0.9} />
          </g>
        );
      })}

      {NODES.map((node) => (
        <g
          key={`node-${node.id}`}
          className={`fleet-route-map__node${node.truck ? ' fleet-route-map__node--truck' : ''}${activeNode === node.id ? ' fleet-route-map__node--active' : ''}`}
          {...(interactive ? { onMouseEnter: () => onNodeEnter?.(node.id), onMouseLeave: () => onNodeLeave?.(null) } : {})}
        >
          <circle cx={node.x} cy={node.y} r="2.2" className="fleet-route-map__pin" />
          {node.truck ? (
            <SemiTruckIcon className="fleet-route-map__semi--station" transform={`translate(${node.x - 2.3}, ${node.y - 1.1}) scale(0.8)`} />
          ) : (
            <circle cx={node.x} cy={node.y} r="1.9" className="fleet-route-map__dot fleet-route-map__dot--dest" />
          )}
          <circle cx={node.x} cy={node.y} r="3.8" className="fleet-route-map__pulse" />
          {interactive && <circle cx={node.x} cy={node.y} r="5.5" className="fleet-route-map__hit" />}
        </g>
      ))}

      <g
        className={`fleet-route-map__hub${activeNode === HUB.id ? ' fleet-route-map__hub--active' : ''}`}
        {...(interactive ? { onMouseEnter: () => onNodeEnter?.(HUB.id), onMouseLeave: () => onNodeLeave?.(null) } : {})}
      >
        <circle cx={HUB.x} cy={HUB.y} r="6.5" fill={`url(#${hubGlowId})`} />
        <circle cx={HUB.x} cy={HUB.y} r="2.8" className="fleet-route-map__dot fleet-route-map__dot--hub" />
        {interactive && <circle cx={HUB.x} cy={HUB.y} r="5.5" className="fleet-route-map__hit" />}
      </g>

      <g className="fleet-route-map__labels">
        {NODES.map((node) => (
          <CityLabel key={`label-${node.id}`} node={node} isActive={activeNode === node.id} />
        ))}
        <CityLabel node={HUB} isHub isActive={activeNode === HUB.id} />
      </g>
    </svg>
  );
}
