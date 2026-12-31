'use client';

import React, { useEffect, useState } from 'react';
import { MapContainer, TileLayer, Polyline, Marker, Popup, Circle, CircleMarker, useMap } from 'react-leaflet';
import L from 'leaflet';
import { Compass, LocateFixed, Info } from 'lucide-react';
import { CampusData, Building, RouteResult, PathNode, LatLng } from '../lib/types/map';
import { ASTU_CAMPUS_BOUNDS } from '../lib/constants/campusBounds';

// Render pins locally so the start and destination survive a tile outage.
function campusPin(kind: 'destination' | 'start' | 'location') {
  return L.divIcon({
    className: 'campus-pin ' + kind,
    html: '<span></span>',
    iconSize: [26, 34],
    iconAnchor: [13, 34],
    popupAnchor: [0, -32],
  });
}
const googleMarkerIcon = campusPin('destination');
const startPinIcon = campusPin('start');
const userLivePinIcon = campusPin('location');

// Google Maps-style navigation puck with pulsating halo and direction heading arrow
const createNavigationPuckIcon = (heading?: number | null) => {
  const rotation = heading != null && !isNaN(heading) ? Math.round(heading) : 0;
  const hasHeading = heading != null && !isNaN(heading);
  return L.divIcon({
    className: 'astu-nav-puck-marker',
    html: `
      <div style="position: relative; width: 44px; height: 44px; display: flex; align-items: center; justify-content: center; transform: translate(-22px, -22px); pointer-events: none;">
        ${
          hasHeading
            ? `<div style="position: absolute; top: -2px; width: 0; height: 0; border-left: 7px solid transparent; border-right: 7px solid transparent; border-bottom: 14px solid #1a73e8; transform-origin: 50% 24px; transform: rotate(${rotation}deg); filter: drop-shadow(0 2px 4px rgba(0,0,0,0.35)); transition: transform 0.25s ease-out;"></div>`
            : ''
        }
        <div style="position: absolute; width: 36px; height: 36px; border-radius: 50%; background: rgba(37, 99, 235, 0.28); animation: ping 1.8s cubic-bezier(0, 0, 0.2, 1) infinite;"></div>
        <div style="position: relative; width: 22px; height: 22px; border-radius: 50%; background: #1a73e8; border: 3px solid #ffffff; box-shadow: 0 2px 8px rgba(0,0,0,0.4); display: flex; align-items: center; justify-content: center; z-index: 10;">
          <div style="width: 6px; height: 6px; border-radius: 50%; background: #ffffff;"></div>
        </div>
      </div>
    `,
    iconSize: [0, 0],
  });
};

const getShortBuildingName = (name: string): string => {
  const clean = name
    .replace(/^ASTU\s+/i, '')
    .replace(/,\s*Adama.*$/i, '')
    .replace(/\s*\(\d+\.\d+.*?\)/g, '')
    .trim();

  const nameMap: Record<string, string> = {
    'School of Electrical Engineering and Computing': 'EE & Computing',
    'School Of Architecture and Civil Engineering': 'Architecture & Civil',
    'STEM Center, Adama Science & Technology University': 'STEM Center',
    'DAANDII WAABEE / ዋቤ መንገድ / WABE STREET': 'Wabe Street',
    'ASTU Campus Block': 'Campus Block',
    'New Administrative Building': 'Admin Building',
    'Visual Arts Society Club': 'Visual Arts Club',
    'Postgraduate Library': 'PG Library',
    'Applied Science Library': 'Applied Sci Library',
    'Female Dormitory': 'Female Dorms',
    'Freshman Dormitory': 'Freshman Dorms',
    'Chemical Engineering': 'Chemical Eng',
    'Oda Nebe Hall (Adarash)': 'Oda Nebe Hall',
    'Adama University ICT': 'ICT Hall',
    'East Campus Block': 'East Campus Block',
    'Central Library': 'Central Library',
    'Campus Technology Block 1': 'Tech Block 1',
    'Students Cafe': 'Students Cafe',
    'MAIN GATE': 'Main Gate',
    'Stadium': 'Stadium',
  };

  for (const [key, val] of Object.entries(nameMap)) {
    if (clean.toLowerCase().includes(key.toLowerCase()) || name.toLowerCase().includes(key.toLowerCase())) {
      return val;
    }
  }

  if (clean.length > 18) {
    return clean.slice(0, 16).trim() + '…';
  }
  return clean;
};

const createBuildingLabelIcon = (building: Building, isSelected: boolean, atWaypoint: boolean) => {
  const shortName = getShortBuildingName(building.name)
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const offsetClass = isSelected ? '-translate-y-14' : atWaypoint ? 'translate-y-4' : '-translate-y-1/2';

  return L.divIcon({
    className: 'astu-building-label-marker',
    html: `
      <div class="pointer-events-auto cursor-pointer group w-max -translate-x-1/2 ${offsetClass} select-none">
        <span class="google-map-label-text ${isSelected ? 'is-selected' : ''}">
          ${shortName}
        </span>
      </div>
    `,
    iconSize: [0, 0],
  });
};

interface GoogleMapCanvasClientProps {
  campusData: CampusData;
  selectedBuilding: Building | null;
  onSelectBuilding: (building: Building) => void;
  routeResult: RouteResult | null;
  startNodeId?: string | null;
  targetNodeId?: string | null;
  mapType: 'roadmap' | 'satellite' | 'terrain';
  currentNavNode?: PathNode | null;
  liveUserLocation?: LatLng | null;
  liveLocationAccuracyMeters?: number | null;
  userHeading?: number | null;
  isNavigating?: boolean;
  onUpdateLiveLocation?: (coords: LatLng) => void;
  recenterTrigger?: number;
  zoomInTrigger?: number;
  zoomOutTrigger?: number;
}

// Leaflet positions labels outside React. Measure after zooming so short names
// stay readable and the selected building always wins a collision.
function LabelLayout() {
  const map = useMap();
  useEffect(() => {
    let frame = 0;
    function schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const markers = Array.from(map.getContainer().querySelectorAll<HTMLElement>('.astu-building-label-marker'));
        const labels = markers.flatMap(marker => {
          const text = marker.querySelector<HTMLElement>('.google-map-label-text');
          return text ? [{marker, rect: text.getBoundingClientRect(), selected: text.classList.contains('is-selected')}] : [];
        });
        const viewport = map.getContainer().getBoundingClientRect();
        const used = Array.from(document.querySelectorAll('.map-tools, .campus-place, .campus-route, .walk-guide, .directory-search, .campus-categories, .campus-index, .category-results, .astu-nav-puck-marker > div'),
          element => element.getBoundingClientRect()).filter(rect => rect.width > 0);
        for (const {marker, rect} of labels.sort((a,b) => Number(b.selected) - Number(a.selected))) {
          const clipped = rect.left < viewport.left || rect.right > viewport.right ||
            rect.top < viewport.top || rect.bottom > viewport.bottom;
          const overlaps = clipped || used.some(r => r.left < rect.right + 6 && r.right + 6 > rect.left &&
            r.top < rect.bottom + 4 && r.bottom + 4 > rect.top);
          marker.style.visibility = overlaps ? 'hidden' : 'visible';
          if (!overlaps) used.push(rect);
        }
      });
    }
    schedule();
    map.on('zoomend moveend resize', schedule);
    return () => {
      map.off('zoomend moveend resize', schedule);
      cancelAnimationFrame(frame);
    };
  });
  return null;
}

function MapController({
  center,
  zoom,
  recenterTrigger,
  isNavigating,
  zoomInTrigger,
  zoomOutTrigger,
  preview,
}: {
  preview: RouteResult | null;
  center: [number, number];
  zoom: number;
  recenterTrigger?: number;
  isNavigating?: boolean;
  zoomInTrigger?: number;
  zoomOutTrigger?: number;
}) {
  const map = useMap();
  const [latitude, longitude] = center;

  useEffect(() => {
    if (!map) return;
    if (zoomInTrigger && zoomInTrigger > 0) {
      map.zoomIn();
    }
  }, [zoomInTrigger, map]);

  useEffect(() => {
    if (!map) return;
    if (zoomOutTrigger && zoomOutTrigger > 0) {
      map.zoomOut();
    }
  }, [zoomOutTrigger, map]);

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const frameMap = () => {
      map.invalidateSize({ pan: false });
      const wide = window.innerWidth >= 768;
      const panel = document.querySelector('.campus-directory')?.getBoundingClientRect().right ?? 0;
      if (preview && !isNavigating) {
        // MapContainer options are immutable after mount. Reserve space for both sheets.
        map.setMinZoom(13);
        map.setMaxBounds(L.latLngBounds(ASTU_CAMPUS_BOUNDS.leafletBounds).pad(1));
        const inset = (selector: string) => document.querySelector(selector)?.getBoundingClientRect().height ?? 0;
        map.fitBounds(preview.path.map(n => [n.lat, n.lng] as [number, number]), {
          animate: false, maxZoom: 19,
          paddingTopLeft: wide ? [panel + 62, 72] : [62, inset('.campus-directory') + 76],
          paddingBottomRight: [78, wide ? 48 : inset('.campus-route') + 40],
        });
      } else {
        map.setMaxBounds(ASTU_CAMPUS_BOUNDS.leafletBounds);
        const offset = wide && !isNavigating && document.querySelector('.campus-place') ? panel / 2 : 0;
        const focus = L.latLng(latitude, longitude);
        const guidance = document.querySelector('.walk-guide')?.getBoundingClientRect();
        const lift = guidance && !wide ? (window.innerHeight - guidance.top) / 2 : 0;
        const target = map.unproject(map.project(focus, zoom).add([-offset, lift]), zoom);
        const animate = !reduced && isNavigating && map.getZoom() === zoom && map.getBounds().contains(target);
        // Restore the campus zoom limit after positioning. Raising it first
        // can start a competing Leaflet zoom when exiting the route preview.
        map.setView(target, zoom, { animate });
        map.setMinZoom(ASTU_CAMPUS_BOUNDS.minZoom);
      }
    };
    frameMap();
    const observer = new ResizeObserver(frameMap);
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [latitude, longitude, zoom, recenterTrigger, isNavigating, map, preview]);

  return null;
}

export default function GoogleMapCanvasClient({
  campusData,
  selectedBuilding,
  onSelectBuilding,
  routeResult,
  startNodeId,
  targetNodeId,
  mapType,
  currentNavNode,
  liveUserLocation,
  liveLocationAccuracyMeters,
  userHeading,
  isNavigating,
  onUpdateLiveLocation,
  recenterTrigger,
  zoomInTrigger,
  zoomOutTrigger,
}: GoogleMapCanvasClientProps) {
  const { meta, buildings, nodes } = campusData;
  const [tilesLoading, setTilesLoading] = useState(true);
  const [tilesMissing, setTilesMissing] = useState(false);
  const [tileAttempt, setTileAttempt] = useState(0);
  const paths = React.useMemo(() => {
    const points = new Map(nodes.map(n => [n.id, L.latLng(n.lat, n.lng)]));
    return campusData.edges.flatMap(e => {
      const from = points.get(e.source);
      const to = points.get(e.target);
      return from && to ? [[from, to]] : [];
    });
  }, [campusData, nodes]);

  const isBuildingTarget = (b: Building) => {
    if (selectedBuilding && selectedBuilding.id === b.id) return true;
    if (targetNodeId && (b.entranceNodeId === targetNodeId || b.id === targetNodeId)) return true;
    return false;
  };

  const mapCenter: [number, number] = isNavigating && liveUserLocation
    ? [liveUserLocation.lat, liveUserLocation.lng]
    : currentNavNode
    ? [currentNavNode.lat, currentNavNode.lng]
    : selectedBuilding
    ? [selectedBuilding.center.lat, selectedBuilding.center.lng]
    : liveUserLocation
    ? [liveUserLocation.lat, liveUserLocation.lng]
    : [meta.center.lat, meta.center.lng];

  const mapZoom = isNavigating ? 19 : currentNavNode ? 19 : selectedBuilding ? 18 : liveUserLocation ? 18 : meta.zoom || 17;

  const routePositions: [number, number][] = routeResult
    ? routeResult.path.map((n) => [n.lat, n.lng])
    : [];

  const startNode = nodes.find((n) => n.id === startNodeId);

  const getTileUrl = () => {
    if (mapType === 'roadmap') {
      return 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png';
    }
    // High-resolution Google Maps Pure Satellite tile server (without Google labels)
    return 'https://mt{s}.google.com/vt/lyrs=s&x={x}&y={y}&z={z}';
  };

  return (
    <div className="w-full h-full relative font-sans selection:bg-blue-500/20">

      <MapContainer
        center={[meta.center.lat, meta.center.lng]}
        zoom={meta.zoom || ASTU_CAMPUS_BOUNDS.defaultZoom}
        minZoom={ASTU_CAMPUS_BOUNDS.minZoom}
        maxZoom={ASTU_CAMPUS_BOUNDS.maxZoom}
        maxBounds={ASTU_CAMPUS_BOUNDS.leafletBounds}
        maxBoundsViscosity={ASTU_CAMPUS_BOUNDS.maxBoundsViscosity}
        zoomControl={false}
        zoomAnimation={false}
        attributionControl={false}
        className="w-full h-full"
      >
        <MapController
          preview={routeResult}
          center={mapCenter}
          zoom={mapZoom}
          recenterTrigger={recenterTrigger}
          isNavigating={isNavigating}
          zoomInTrigger={zoomInTrigger}
          zoomOutTrigger={zoomOutTrigger}
        />
        <LabelLayout />

        {/* Google Maps High-Resolution Hybrid Satellite Tiles */}
        <TileLayer
          key={mapType + tileAttempt}
          eventHandlers={{
            loading: () => setTilesLoading(true),
            tileerror: () => setTilesMissing(true),
            load: event => {
              setTilesLoading(false);
              const layer = event.target as L.TileLayer;
              const images = layer.getContainer()?.querySelectorAll('img');
              if (images?.length && Array.from(images).every(image => image.naturalWidth)) setTilesMissing(false);
            },
          }}
          url={getTileUrl()}
          subdomains={mapType === 'satellite' ? ['0', '1', '2', '3'] : ['a', 'b', 'c', 'd']}
          tileSize={256}
          zoomOffset={0}
          maxZoom={22}
          maxNativeZoom={mapType === 'satellite' ? 20 : 19}
        />

        {(tilesLoading || tilesMissing) && <Polyline positions={paths} interactive={false} pathOptions={{color: '#a5b7c9', weight: 2, opacity: 0.75}} />}
        {/* Building Labels & Location Pins */}
        {buildings.map((b) => {
          const isSelected = isBuildingTarget(b);
          if (routeResult && !isNavigating && !isSelected && b.entranceNodeId !== startNodeId) return null;
          const entrance = isSelected && routeResult && nodes.find(n => n.id === b.entranceNodeId);
          const point = entrance || b.center;

          return (
            <React.Fragment key={b.id}>
              {/* Clean Google Maps-Style Building Name Label */}
              <Marker
                position={[point.lat, point.lng]}
                title={b.name}
                icon={createBuildingLabelIcon(b, isSelected, currentNavNode?.id === b.entranceNodeId)}
                zIndexOffset={isSelected ? 500 : 100}
                eventHandlers={{
                  click: () => onSelectBuilding(b),
                }}
              />

              {/* Red Location Pin ONLY for the searched / selected building */}
              {isSelected && (
                <Marker
                  position={[point.lat, point.lng]}
                  title={b.name} icon={googleMarkerIcon}
                  zIndexOffset={1000}
                  eventHandlers={{
                    click: () => onSelectBuilding(b),
                  }}
                >
                  <Popup>
                    <div className="p-1 font-sans">
                      <h4 className="font-bold text-sm text-gray-900">{b.name}</h4>
                      <p className="text-xs text-blue-600 font-semibold mt-0.5">Block Code: {b.code}</p>
                      {b.rooms.length > 0 && (
                        <p className="text-xs text-gray-500 mt-1">
                          Rooms: {b.rooms.map((r) => r.name).join(', ')}
                        </p>
                      )}
                    </div>
                  </Popup>
                </Marker>
              )}
            </React.Fragment>
          );
        })}

        {/* Live GPS Location: Navigation Puck during navigation, or Draggable Blue Pin in preview mode */}
        {liveUserLocation && (
          <>
            {liveLocationAccuracyMeters !== null && liveLocationAccuracyMeters !== undefined && liveLocationAccuracyMeters > 0 && (
              <Circle
                center={[liveUserLocation.lat, liveUserLocation.lng]}
                radius={Math.min(liveLocationAccuracyMeters, 150)}
                pathOptions={{
                  color: '#2563eb',
                  fillColor: '#3b82f6',
                  fillOpacity: 0.12,
                  opacity: 0.5,
                  weight: 1,
                }}
              />
            )}
            <Marker
              position={[liveUserLocation.lat, liveUserLocation.lng]}
              icon={isNavigating ? createNavigationPuckIcon(userHeading) : userLivePinIcon}
              draggable={!isNavigating}
              zIndexOffset={1200}
              eventHandlers={{
                dragend: (e) => {
                  if (isNavigating) return;
                  const targetMarker = e.target as L.Marker;
                  const pos = targetMarker.getLatLng();
                  if (onUpdateLiveLocation) {
                    onUpdateLiveLocation({ lat: pos.lat, lng: pos.lng });
                  }
                },
              }}
            >
              <Popup>
                <div className="p-1 text-xs font-sans">
                  <strong className="text-blue-600 font-extrabold flex items-center gap-1.5">
                    {isNavigating ? (
                      <>
                        <Compass className="w-3.5 h-3.5 text-blue-600 inline flex-shrink-0" />
                        <span>Your Live Navigation Position</span>
                      </>
                    ) : (
                      <>
                        <LocateFixed className="w-3.5 h-3.5 text-blue-600 inline flex-shrink-0" />
                        <span>Your Start / GPS Position</span>
                      </>
                    )}
                  </strong>
                  {!isNavigating && (
                    <span className="text-gray-500 flex items-center gap-1 text-[10px] mt-1">
                      <Info className="w-3 h-3 text-amber-500 inline flex-shrink-0" />
                      <span>Tip: Drag this blue pin anywhere to adjust your exact start point!</span>
                    </span>
                  )}
                </div>
              </Popup>
            </Marker>
          </>
        )}

        {/* Start Location Marker (when live location is not active) */}
        {startNode && !currentNavNode && !liveUserLocation && (
          <Marker position={[startNode.lat, startNode.lng]} title="Starting point" icon={startPinIcon}>
            <Popup>
              <div className="text-xs font-semibold text-emerald-700">
                Start: {startNode.label || 'Start Location'}
              </div>
            </Popup>
          </Marker>
        )}

        {/* Upcoming Navigation Waypoint Indicator */}
        {currentNavNode && (
          <CircleMarker
            center={[currentNavNode.lat, currentNavNode.lng]}
            radius={liveUserLocation ? 6 : 10}
            pathOptions={{
              color: '#ffffff',
              fillColor: liveUserLocation ? '#10b981' : '#4285f4',
              fillOpacity: 1,
              weight: 2.5,
            }}
          >
            <Popup>
              <div className="text-xs font-bold text-emerald-700">Next Turn Waypoint</div>
            </Popup>
          </CircleMarker>
        )}

        {/* Alternative Routes (Subtle Grey Lines) */}
        {routeResult?.alternativePaths?.map((altPath, idx) => (
          <Polyline
            key={`alt-path-${idx}`}
            positions={altPath.map((n) => [n.lat, n.lng])}
            pathOptions={{
              color: '#94a3b8',
              weight: 4,
              opacity: 0.55,
              dashArray: '6, 8',
              lineCap: 'round',
              lineJoin: 'round',
            }}
          />
        ))}

        {/* Fastest / Best Route Line (Bold Vivid Blue) */}
        {routePositions.length > 1 && (
          <>
            <Polyline
              positions={routePositions}
              pathOptions={{
                color: '#ffffff',
                weight: 10,
                opacity: 0.94,
                lineCap: 'round',
                lineJoin: 'round',
              }}
            />
            <Polyline
              positions={routePositions}
              pathOptions={{
                color: '#155eef',
                weight: 6,
                opacity: 0.98,
                lineCap: 'round',
                lineJoin: 'round',
              }}
            />
          </>
        )}
      </MapContainer>
      {tilesMissing && (
        <button className="absolute z-[700] top-1/2 right-20 bg-slate-900 text-white px-3 py-3 rounded-lg text-sm"
          onClick={() => { setTilesMissing(false); setTilesLoading(true); setTileAttempt(n => n + 1); }}>Map imagery missing. Retry</button>
      )}
    </div>
  );
}
