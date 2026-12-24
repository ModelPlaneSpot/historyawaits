import { useEffect, useRef, useState, type ReactNode } from 'react'
import { loadWorldMap, mountMap, type Hit, type LiveMap, type MapOptions } from './liveMap'

interface Props extends Pick<MapOptions, 'playerId' | 'selectProvinces' | 'leftPanel'> {
  label: string
  /** Change this to fly to a country; the nonce lets the same one be asked for twice. */
  focus?: { id: string; nonce: number } | null
  onSelect?: (hit: Hit) => void
  onHover?: (hit: Hit | null) => void
  onReset?: () => void
  children?: ReactNode
}

export function SiteMap({ label, playerId, selectProvinces, leftPanel, focus, onSelect, onHover, onReset, children }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const mapRef = useRef<LiveMap | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const latest = useRef({ playerId, onSelect, onHover })
  useEffect(() => {
    latest.current = { playerId, onSelect, onHover }
    mapRef.current?.setPlayer(playerId)
  }, [playerId, onSelect, onHover])

  useEffect(() => {
    let gone = false
    loadWorldMap().then(
      (world) => {
        if (gone || !canvasRef.current) return
        mapRef.current = mountMap(canvasRef.current, world, {
          playerId: latest.current.playerId,
          selectProvinces,
          leftPanel,
          onSelect: (h) => latest.current.onSelect?.(h),
          onHover: (h) => latest.current.onHover?.(h),
        })
        setStatus('ready')
      },
      () => !gone && setStatus('failed'),
    )
    return () => {
      gone = true
      mapRef.current?.destroy()
      mapRef.current = null
    }
  }, [selectProvinces, leftPanel])

  useEffect(() => {
    if (focus) mapRef.current?.focus(focus.id)
  }, [focus])

  return (
    <div className="site-map">
      <canvas ref={canvasRef} role="img" aria-label={label} />
      {status !== 'ready' && (
        <p className="site-map-status" role="status">
          {status === 'loading' ? 'Loading the map…' : 'The map didn’t load. Reload the page to try again.'}
        </p>
      )}
      {children}
      <div className="site-map-zoom">
        <button type="button" aria-label="Zoom in" onClick={() => mapRef.current?.zoomBy(1.8)}>
          +
        </button>
        <button type="button" aria-label="Zoom out" onClick={() => mapRef.current?.zoomBy(1 / 1.8)}>
          −
        </button>
        <button
          type="button"
          aria-label="Reset the map"
          onClick={() => {
            mapRef.current?.reset()
            onReset?.()
          }}
        >
          <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 9a6 6 0 1 0 2-4.5M3 2.5V6h3.5" />
          </svg>
        </button>
      </div>
    </div>
  )
}
