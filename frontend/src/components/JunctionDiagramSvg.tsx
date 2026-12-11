import type { JunctionGeometry, ManeuverKind } from '../turnByTurn'

function rayEndpoint(cx: number, cy: number, bearingDeg: number, len: number): [number, number] {
  const rad = ((bearingDeg - 90) * Math.PI) / 180
  return [cx + Math.cos(rad) * len, cy + Math.sin(rad) * len]
}

export function JunctionDiagramSvg({
  geometry,
  kind,
  size = 112,
  trafficControl = null,
  turnLanes = null,
}: {
  geometry: JunctionGeometry
  kind: ManeuverKind
  size?: number
  trafficControl?: 'traffic_signals' | 'stop' | 'give_way' | 'roundabout' | 'highway_exit' | 'marked_crossing' | null
  turnLanes?: string | null
}) {
  const cx = 56
  const cy = 56
  const revIn = (geometry.inBearingDeg + 180) % 360
  const inEnd = rayEndpoint(cx, cy, revIn, 40)
  const outEnd = rayEndpoint(cx, cy, geometry.outBearingDeg, 40)
  const arrowLeft = rayEndpoint(outEnd[0], outEnd[1], (geometry.outBearingDeg + 145) % 360, 9)
  const arrowRight = rayEndpoint(outEnd[0], outEnd[1], (geometry.outBearingDeg + 215) % 360, 9)

  return (
    <figure className="inline-flex flex-col items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] p-2">
      <svg
        width={size}
        height={size}
        viewBox="0 0 112 112"
        role="img"
        aria-label={`Topology junction diagram for ${kind.replace(/_/g, ' ')} maneuver`}
      >
        <rect x="2" y="2" width="108" height="108" rx="8" fill="var(--surface-subtle)" />

        {/* Intersecting / secondary topology rays */}
        {geometry.intersectingBearingsDeg.map((b, idx) => {
          const pt = rayEndpoint(cx, cy, b, 38)
          return (
            <line
              key={`${idx}-${b}`}
              x1={cx}
              y1={cy}
              x2={pt[0]}
              y2={pt[1]}
              stroke="var(--border-strong)"
              strokeWidth="6"
              strokeLinecap="round"
            />
          )
        })}

        {geometry.isRoundabout && (
          <circle
            cx={cx}
            cy={cy}
            r="16"
            fill="var(--surface-subtle)"
            stroke="var(--text-primary)"
            strokeWidth="5"
          />
        )}

        {/* Structural bridge / tunnel deck indicator derived strictly from OSM tag */}
        {(geometry.bridge || geometry.tunnel) && (
          <rect
            x="22"
            y="48"
            width="68"
            height="16"
            rx="3"
            fill="none"
            stroke="var(--primary)"
            strokeDasharray={geometry.tunnel ? '3 3' : undefined}
            strokeWidth="1.5"
          />
        )}

        {/* Active incoming approach & highlighted outgoing maneuver path */}
        <polyline
          points={`${inEnd[0]},${inEnd[1]} ${cx},${cy} ${outEnd[0]},${outEnd[1]}`}
          fill="none"
          stroke="var(--route-primary)"
          strokeWidth="6.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Directional arrow head */}
        <polyline
          points={`${arrowLeft[0]},${arrowLeft[1]} ${outEnd[0]},${outEnd[1]} ${arrowRight[0]},${arrowRight[1]}`}
          fill="none"
          stroke="var(--route-primary)"
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {geometry.isRoundabout && geometry.roundaboutExit !== null && (
          <text
            x={cx}
            y={cy + 4}
            textAnchor="middle"
            fontSize="11"
            fontWeight="700"
            fill="var(--text-primary)"
          >
            {geometry.roundaboutExit}
          </text>
        )}

        {trafficControl === 'traffic_signals' && (
          <g aria-label="Mapped OSM traffic signal">
            <rect x="82" y="8" width="20" height="34" rx="4" fill="#1E293B" stroke="#FFFFFF" strokeWidth="1" />
            <circle cx="92" cy="17" r="3" fill="#EF4444" />
            <circle cx="92" cy="25" r="3" fill="#F59E0B" />
            <circle cx="92" cy="33" r="3" fill="#22C55E" />
          </g>
        )}
        {trafficControl === 'stop' && (
          <g aria-label="Mapped OSM stop sign">
            <circle cx="91" cy="20" r="10" fill="#B91C1C" stroke="#FFFFFF" strokeWidth="1.5" />
            <text x="91" y="23" textAnchor="middle" fontSize="6.5" fontWeight="700" fill="#FFFFFF">
              STOP
            </text>
          </g>
        )}
      </svg>
      <figcaption className="text-[11px] text-[var(--text-secondary)] text-center leading-tight">
        Topology diagram
        {trafficControl === 'traffic_signals' ? ' · OSM signal' : trafficControl === 'stop' ? ' · OSM stop' : ''}
        {turnLanes ? ` · ${turnLanes}` : ''}
      </figcaption>
    </figure>
  )
}
