import { useMemo } from 'react'
import {
  CONSTELLATION_COLORS,
  CONSTELLATION_LABELS,
  type ConstellationId,
  type SatelliteObservation,
} from '../satelliteDiagnostics'

interface SatelliteSkyPlotProps {
  satellites: readonly SatelliteObservation[]
  unavailableMessage?: string
  size?: number
}

/**
 * Polar azimuth/elevation GNSS Sky Plot.
 * Static technical instrument layout (no sweeping radar arcs or animated orbits).
 * - Center = Zenith (90 deg elevation), Outer ring = Horizon (0 deg elevation)
 * - North = Top (0 deg azimuth), East = Right (90 deg)
 * - Filled circle = Used in navigation fix; Hollow ring = Observed only
 */
export function SatelliteSkyPlot({
  satellites,
  unavailableMessage,
  size = 280,
}: SatelliteSkyPlotProps) {
  const center = size / 2
  const radius = size / 2 - 28

  const points = useMemo(() => {
    return satellites.map((sat) => {
      const rFraction = Math.max(0, Math.min(1, (90 - sat.elevationDeg) / 90))
      const r = rFraction * radius
      const rad = ((sat.azimuthDeg - 90) * Math.PI) / 180
      const x = center + r * Math.cos(rad)
      const y = center + r * Math.sin(rad)
      return { sat, x, y }
    })
  }, [satellites, center, radius])

  const presentConstellations = useMemo(() => {
    const seen = new Set<ConstellationId>()
    for (const s of satellites) seen.add(s.constellation)
    return Array.from(seen)
  }, [satellites])

  return (
    <div className="space-y-3">
      <div className="flex flex-col items-center justify-center gap-2 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          role="img"
          aria-label={
            satellites.length > 0
              ? `GNSS sky plot showing ${satellites.length} satellites`
              : 'Empty GNSS sky plot — native satellite measurements unavailable'
          }
          className="max-w-full h-auto select-none"
        >
          {/* Elevation rings: 0° horizon, 30°, 60° */}
          {[1, 2 / 3, 1 / 3].map((frac, idx) => (
            <circle
              key={idx}
              cx={center}
              cy={center}
              r={radius * frac}
              fill="none"
              stroke="var(--border-strong)"
              strokeWidth={idx === 0 ? 1.25 : 0.9}
              strokeDasharray={idx === 0 ? undefined : '3 3'}
            />
          ))}

          {/* Crosshair N-S / E-W lines */}
          <line
            x1={center}
            y1={center - radius}
            x2={center}
            y2={center + radius}
            stroke="var(--border-strong)"
            strokeWidth={0.9}
          />
          <line
            x1={center - radius}
            y1={center}
            x2={center + radius}
            y2={center}
            stroke="var(--border-strong)"
            strokeWidth={0.9}
          />

          {/* Elevation scale labels */}
          <text x={center + 4} y={center - radius * (2 / 3) - 3} fontSize="10" fill="var(--text-secondary)">
            30°
          </text>
          <text x={center + 4} y={center - radius * (1 / 3) - 3} fontSize="10" fill="var(--text-secondary)">
            60°
          </text>

          {/* Cardinal directions */}
          <text x={center} y={14} textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--text-primary)">
            N
          </text>
          <text x={size - 12} y={center + 4} textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--text-primary)">
            E
          </text>
          <text x={center} y={size - 6} textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--text-primary)">
            S
          </text>
          <text x={12} y={center + 4} textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--text-primary)">
            W
          </text>

          {/* Actual satellites when available */}
          {points.map(({ sat, x, y }) => {
            const color = CONSTELLATION_COLORS[sat.constellation]
            return (
              <g key={`${sat.constellation}-${sat.svid}`}>
                <circle
                  cx={x}
                  cy={y}
                  r={sat.usedInFix ? 5.5 : 4.5}
                  fill={sat.usedInFix ? color : 'var(--surface)'}
                  stroke={color}
                  strokeWidth={2}
                >
                  <title>
                    {`${CONSTELLATION_LABELS[sat.constellation]} PRN ${sat.svid} · El ${Math.round(sat.elevationDeg)}° · Az ${Math.round(sat.azimuthDeg)}°${sat.cn0DbHz !== null ? ` · ${sat.cn0DbHz.toFixed(1)} dB-Hz` : ''}${sat.usedInFix ? ' · Used in fix' : ' · Observed'}`}
                  </title>
                </circle>
                <text
                  x={x + 7}
                  y={y + 3}
                  fontSize="9.5"
                  fontWeight="600"
                  fill="var(--text-primary)"
                >
                  {sat.svid}
                </text>
              </g>
            )
          })}
        </svg>

        {satellites.length === 0 && unavailableMessage && (
          <div className="w-full rounded border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-center text-[12px] leading-relaxed text-[var(--text-secondary)]">
            {unavailableMessage}
          </div>
        )}
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--text-secondary)]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-[var(--text-primary)]" />
            Used in fix
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full border-2 border-[var(--text-primary)] bg-[var(--surface)]" />
            Observed only
          </span>
        </div>
        {presentConstellations.length > 0 && (
          <div className="flex flex-wrap items-center gap-2.5">
            {presentConstellations.map((c) => (
              <span key={c} className="inline-flex items-center gap-1">
                <span
                  className="inline-block h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: CONSTELLATION_COLORS[c] }}
                />
                {c}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
