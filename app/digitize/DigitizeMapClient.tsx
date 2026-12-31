'use client';

import React from 'react';
import { MapContainer, TileLayer, Polygon, Polyline, CircleMarker, Popup, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import { AlertTriangle, Accessibility, Trash2 } from 'lucide-react';
import { CampusData, LatLng } from '../../lib/types/map';
import { ASTU_CAMPUS_BOUNDS } from '../../lib/constants/campusBounds';

// Fix Leaflet icon paths in Next.js environment
delete (L.Icon.Default.prototype as { _getIconUrl?: unknown })._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png',
  iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png',
  shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
});

interface DigitizeMapClientProps {
  campus: CampusData;
  mode: 'view' | 'building' | 'node' | 'edge' | 'edit';
  currPolygon: LatLng[];
  selectedSourceNode: string | null;
  onAddMapClick: (latlng: LatLng) => void;
  onNodeClick: (nodeId: string) => void;
  onNodeDragEnd?: (nodeId: string, newLatLng: LatLng) => void;
  onDeleteNode?: (nodeId: string) => void;
  onDeleteEdge?: (edgeId: string) => void;
}

function MapClickHandler({ onClick }: { onClick: (latlng: LatLng) => void }) {
  useMapEvents({
    click(e) {
      onClick({ lat: e.latlng.lat, lng: e.latlng.lng });
    },
  });
  return null;
}

export default function DigitizeMapClient({
  campus,
  mode,
  currPolygon,
  selectedSourceNode,
  onAddMapClick,
  onNodeClick,
  onDeleteNode,
  onDeleteEdge,
}: DigitizeMapClientProps) {
  const { meta, buildings, nodes, edges } = campus;

  const currentPolyPositions: [number, number][] = currPolygon.map((p) => [p.lat, p.lng]);

  return (
    <div className="w-full h-full min-h-[250px] rounded-lg overflow-hidden relative">
      <MapContainer
        center={[meta.center.lat, meta.center.lng]}
        zoom={meta.zoom || ASTU_CAMPUS_BOUNDS.defaultZoom}
        minZoom={ASTU_CAMPUS_BOUNDS.minZoom}
        maxZoom={ASTU_CAMPUS_BOUNDS.maxZoom}
        maxBounds={ASTU_CAMPUS_BOUNDS.leafletBounds}
        maxBoundsViscosity={ASTU_CAMPUS_BOUNDS.maxBoundsViscosity}
        preferCanvas={true}
        className="w-full h-full"
      >
        <MapClickHandler onClick={onAddMapClick} />

        {/* Google Maps High-Resolution Pure Satellite Tiles (No Labels) */}
        <TileLayer
          url="https://mt{s}.google.com/vt/lyrs=s&x={x}&y={y}&z={z}"
          subdomains={['0', '1', '2', '3']}
          tileSize={256}
          zoomOffset={0}
          attribution="&copy; Google Maps Satellite"
          maxZoom={22}
          maxNativeZoom={20}
        />

        {/* Path Edges */}
        {edges.map((edge) => {
          const src = nodes.find((n) => n.id === edge.source);
          const tgt = nodes.find((n) => n.id === edge.target);
          if (!src || !tgt) return null;

          let color = '#38bdf8'; // sky blue default paved
          let weight = 3;
          let dashArray = undefined;

          if (edge.type === 'asphalt_road') {
            color = '#f59e0b'; // amber for main roads
            weight = 4;
          } else if (edge.type === 'dirt_path') {
            color = '#a16207'; // brown for dirt paths
            dashArray = '6, 6';
          } else if (edge.type === 'stairs') {
            color = '#ef4444'; // red for stairs
            weight = 4;
            dashArray = '2, 6';
          }

          return (
            <Polyline
              key={edge.id}
              positions={[
                [src.lat, src.lng],
                [tgt.lat, tgt.lng],
              ]}
              pathOptions={{ color, weight, dashArray }}
            >
              {(mode === 'view' || mode === 'edit') && (
                <Popup>
                  <div className="text-xs p-1 min-w-[150px] space-y-1.5 font-sans">
                    <div className="font-semibold text-slate-900 border-b border-slate-200 pb-1">
                      Road Edge: <span className="font-mono text-slate-600">{edge.id}</span>
                    </div>
                    <div className="text-slate-600 text-[11px]">
                      Type: <span className="font-medium text-slate-800 capitalize">{edge.type?.replace('_', ' ') || 'Paved Walkway'}</span>
                    </div>
                    {edge.isOneWay && (
                      <span className="flex items-center gap-1 text-[11px] text-amber-700 font-medium">
                        <AlertTriangle className="w-3 h-3 text-amber-600" />
                        One-Way Only
                      </span>
                    )}
                    {edge.handicapAccessible && (
                      <span className="flex items-center gap-1 text-[11px] text-emerald-700 font-medium">
                        <Accessibility className="w-3 h-3 text-emerald-600" />
                        Wheelchair Accessible
                      </span>
                    )}
                    {mode === 'edit' && onDeleteEdge && (
                      <button
                        onClick={() => onDeleteEdge(edge.id)}
                        className="mt-2 text-[11px] bg-rose-600 hover:bg-rose-700 text-white px-2.5 py-1.5 rounded-md font-semibold flex items-center justify-center gap-1.5 cursor-pointer w-full transition-colors shadow-sm"
                      >
                        <Trash2 className="w-3 h-3" />
                        Delete Edge
                      </button>
                    )}
                  </div>
                </Popup>
              )}
            </Polyline>
          );
        })}

        {/* Buildings */}
        {buildings.map((b) => (
          <Polygon
            key={b.id}
            positions={b.polygon.map((p) => [p.lat, p.lng])}
            pathOptions={{
              color: '#60a5fa',
              fillColor: '#3b82f6',
              fillOpacity: mode === 'building' ? 0.4 : 0.15,
              interactive: mode === 'view' || mode === 'building',
            }}
          >
            {mode === 'view' && (
              <Popup>
                <div className="text-xs p-1 min-w-[140px] space-y-1 font-sans">
                  <div className="font-bold text-slate-900">{b.name}</div>
                  <div className="text-[11px] text-slate-500 font-mono">Code: {b.code}</div>
                  <div className="text-[11px] text-slate-600 font-mono">
                    {b.center.lat.toFixed(5)}, {b.center.lng.toFixed(5)}
                  </div>
                </div>
              </Popup>
            )}
          </Polygon>
        ))}

        {/* In-progress Polygon */}
        {currentPolyPositions.length > 0 && (
          <Polygon
            positions={currentPolyPositions}
            pathOptions={{ color: '#fbbf24', fillColor: '#f59e0b', fillOpacity: 0.3 }}
          />
        )}

        {/* Path Nodes */}
        {nodes.map((n) => {
          const isSelected = selectedSourceNode === n.id;
          return (
            <CircleMarker
              key={n.id}
              center={[n.lat, n.lng]}
              radius={isSelected ? 8 : (mode === 'edit' ? 7 : 5)}
              pathOptions={{
                color: mode === 'edit' ? '#f59e0b' : '#0284c7',
                fillColor: isSelected ? '#22c55e' : (mode === 'edit' ? '#fbbf24' : '#e2e8f0'),
                fillOpacity: 0.9,
                weight: 2,
              }}
              eventHandlers={{
                click: (e) => {
                  e.originalEvent.stopPropagation();
                  onNodeClick(n.id);
                },
              }}
            >
              {(mode === 'view' || mode === 'edit') && (
                <Popup>
                  <div className="text-xs p-1 min-w-[150px] space-y-1.5 font-sans">
                    <div className="font-semibold text-slate-900 border-b border-slate-200 pb-1">
                      {n.label || `Node ${n.id}`}
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono">ID: {n.id}</div>
                    <div className="text-[11px] text-slate-600 font-mono">
                      {n.lat.toFixed(6)}, {n.lng.toFixed(6)}
                    </div>
                    {mode === 'edit' && onDeleteNode && (
                      <button
                        onClick={() => onDeleteNode(n.id)}
                        className="mt-2 text-[11px] bg-rose-600 hover:bg-rose-700 text-white px-2.5 py-1.5 rounded-md font-semibold flex items-center justify-center gap-1.5 cursor-pointer w-full transition-colors shadow-sm"
                      >
                        <Trash2 className="w-3 h-3" />
                        Delete Node
                      </button>
                    )}
                  </div>
                </Popup>
              )}
            </CircleMarker>
          );
        })}
      </MapContainer>
    </div>
  );
}
