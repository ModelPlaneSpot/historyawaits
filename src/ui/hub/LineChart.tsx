import { useMemo, useState } from 'react'
import { SERIES_COLORS } from './format'

export interface Series {
  id: string
  label: string
  points: { x: number; y: number }[]
}

interface Props {
  series: Series[]
  /** Formats an x value (a turn) for the axis and tooltip. */
  formatX: (x: number) => string
  formatY: (y: number) => string
  height?: number
  title: string
  /** Start the y-axis at zero (default). Prices read better zoomed to their range. */
  zeroBased?: boolean
}

/**
 * Small multi-series line chart: one y-axis, 2px lines, a hover crosshair
 * with a tooltip listing every series at that point, a legend, labels at
 * the line ends, and a table view for exact values.
 */
export function LineChart({ series, formatX, formatY, height = 200, title, zeroBased = true }: Props) {
  const [hoverX, setHoverX] = useState<number | null>(null)
  const [showTable, setShowTable] = useState(false)
  const width = 640
  const pad = { l: 64, r: 96, t: 10, b: 24 }

  const { xs, minX, maxX, maxY, minY } = useMemo(() => {
    const all = series.flatMap((s) => s.points)
    const xs = [...new Set(all.map((p) => p.x))].sort((a, b) => a - b)
    const ys = all.map((p) => p.y)
    if (!zeroBased && ys.length) {
      const lo = Math.min(...ys)
      const hi = Math.max(...ys)
      const padY = Math.max((hi - lo) * 0.15, Math.abs(hi) * 0.02)
      return { xs, minX: xs[0] ?? 0, maxX: xs[xs.length - 1] ?? 1, maxY: hi + padY, minY: lo - padY }
    }
    return { xs, minX: xs[0] ?? 0, maxX: xs[xs.length - 1] ?? 1, maxY: Math.max(0, ...ys), minY: Math.min(0, ...ys) }
  }, [series, zeroBased])

  if (xs.length < 2) return <div className="hub-empty">Not enough history yet: snapshots are taken every month.</div>

  const sx = (x: number) => pad.l + ((x - minX) / Math.max(1, maxX - minX)) * (width - pad.l - pad.r)
  const sy = (y: number) => pad.t + (1 - (y - minY) / Math.max(1e-9, maxY - minY)) * (height - pad.t - pad.b)
  const ticks = [0, 0.5, 1].map((f) => minY + (maxY - minY) * f)

  // Labels at the line ends keep a line's height apart.
  const labelY = series.map((s) => (s.points.length ? sy(s.points[s.points.length - 1].y) : 0))
  const byHeight = series.map((_, i) => i).sort((a, b) => labelY[a] - labelY[b])
  for (let k = 1; k < byHeight.length; k++) labelY[byHeight[k]] = Math.max(labelY[byHeight[k]], labelY[byHeight[k - 1]] + 14)

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const px = ((e.clientX - rect.left) / rect.width) * width
    let best = xs[0]
    for (const x of xs) if (Math.abs(sx(x) - px) < Math.abs(sx(best) - px)) best = x
    setHoverX(best)
  }

  const hoverRows = hoverX == null ? [] : series.map((s, i) => ({ s, i, p: s.points.find((p) => p.x === hoverX) })).filter((r) => r.p)

  return (
    <div className="hub-chart">
      <div className="hub-chart-head">
        <span>{title}</span>
        <button className="hub-link" onClick={() => setShowTable((v) => !v)}>
          {showTable ? 'Show chart' : 'Show table'}
        </button>
      </div>
      {series.length >= 2 && (
        <div className="hub-legend">
          {series.map((s, i) => (
            <span key={s.id}>
              <i style={{ background: SERIES_COLORS[i] }} /> {s.label}
            </span>
          ))}
        </div>
      )}
      {showTable ? (
        <div className="hub-table-wrap">
          <table className="hub-table">
            <thead>
              <tr>
                <th>Date</th>
                {series.map((s) => (
                  <th key={s.id}>{s.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {xs.map((x) => (
                <tr key={x}>
                  <td>{formatX(x)}</td>
                  {series.map((s) => {
                    const p = s.points.find((q) => q.x === x)
                    return <td key={s.id}>{p ? formatY(p.y) : '-'}</td>
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="hub-chart-plot">
          <svg viewBox={`0 0 ${width} ${height}`} onMouseMove={onMove} onMouseLeave={() => setHoverX(null)} role="img" aria-label={title}>
            {ticks.map((t, i) => (
              <g key={i}>
                <line x1={pad.l} x2={width - pad.r} y1={sy(t)} y2={sy(t)} className="hub-grid" />
                <text x={pad.l - 6} y={sy(t) + 4} textAnchor="end" className="hub-axis">
                  {formatY(t)}
                </text>
              </g>
            ))}
            <text x={pad.l} y={height - 6} className="hub-axis">
              {formatX(minX)}
            </text>
            <text x={width - pad.r} y={height - 6} textAnchor="end" className="hub-axis">
              {formatX(maxX)}
            </text>
            {series.map((s, i) => {
              const d = s.points.map((p, j) => `${j ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(' ')
              const last = s.points[s.points.length - 1]
              return (
                <g key={s.id}>
                  <path d={d} fill="none" stroke={SERIES_COLORS[i]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                  {last && series.length <= 4 && (
                    <text x={sx(last.x) + 6} y={labelY[i] + 4} className="hub-end-label">
                      {s.label}
                    </text>
                  )}
                </g>
              )
            })}
            {hoverX != null && (
              <g>
                <line x1={sx(hoverX)} x2={sx(hoverX)} y1={pad.t} y2={height - pad.b} className="hub-crosshair" />
                {hoverRows.map(({ s, i, p }) => (
                  <circle key={s.id} cx={sx(hoverX)} cy={sy(p!.y)} r={4} fill={SERIES_COLORS[i]} stroke="var(--bg-panel)" strokeWidth={2} />
                ))}
              </g>
            )}
          </svg>
          {hoverX != null && (
            <div className="hub-tooltip" style={{ left: `${(sx(hoverX) / width) * 100}%` }}>
              <strong>{formatX(hoverX)}</strong>
              {hoverRows.map(({ s, i, p }) => (
                <div key={s.id}>
                  <i style={{ background: SERIES_COLORS[i] }} /> {s.label}: {formatY(p!.y)}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
