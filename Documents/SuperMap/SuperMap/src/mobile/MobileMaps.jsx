import { Suspense, lazy, useMemo } from 'react'
import CommunityMapView from '../components/CommunityMapView'
import MapView from '../components/MapView'
import LoadingBar from '../components/LoadingBar'
import { DEFAULT_LAYER_TOGGLES } from '../constants'

const PrintMap = lazy(() => import('../components/PrintMapView'))
const noop = () => {}

function LiveMap({ viewId }) {
  const layerToggles = useMemo(() => ({
    ...DEFAULT_LAYER_TOGGLES,
    milAircraft: viewId === 'conflict-map' || viewId === 'osint-map',
    milShips: viewId === 'conflict-map' || viewId === 'osint-map',
    ukraineFrontline: viewId === 'conflict-map',
    noaaRadar: viewId === 'explore-map',
  }), [viewId])
  const chromePrefs = useMemo(() => ({
    weather: viewId === 'explore-map',
    coords: true,
  }), [viewId])
  return (
    <MapView
      activeView={viewId}
      basemapId="arcgis-topo"
      layerToggles={layerToggles}
      chromePrefs={chromePrefs}
      onLoadingChange={noop}
      onChromeChange={noop}
      onToggleLayers={noop}
      onOverpassResults={noop}
      onEnableDraw={noop}
    />
  )
}

/**
 * The map screens on the web phone shell (Android and the browser).
 * The community map uses the touch-first MapLibre view; Print has its own
 * mobile layout; the remaining live layers reuse the desktop MapView inside
 * the phone shell so every `/maps/...` route still opens a real map.
 */
export default function MobileMaps({ viewId = 'community-map' }) {
  if (viewId === 'community-map') {
    return (
      <div className="mob-map">
        <CommunityMapView variant="full" />
      </div>
    )
  }
  if (viewId === 'print-map') {
    return (
      <div className="mob-map mob-map--embed">
        <Suspense fallback={<div className="mob-load-card"><LoadingBar label="Opening the print map…" /></div>}>
          <PrintMap />
        </Suspense>
      </div>
    )
  }
  return (
    <div className="mob-map mob-map--embed">
      <LiveMap viewId={viewId} />
    </div>
  )
}
