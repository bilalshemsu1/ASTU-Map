'use client';

import Image from 'next/image';
import React, { useState, useEffect, useMemo, useRef, useLayoutEffect, useCallback } from 'react';
import {
  Search,
  Navigation,
  Footprints,
  LocateFixed,
  ArrowUpDown,
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  X,
  DoorOpen,
  MapPin,
  CheckCircle2,
  CornerUpRight,
  Clock,
  Mail,
  Phone,
  Globe,
  Building2,
  Layers,
  Loader2,
  Share2,
  Sparkles,
  Play,
  Pause,
  RotateCcw,
  Volume2,
  VolumeX,
  Radio,
  Coffee,
  BookOpen,
  GraduationCap,
  Accessibility,
  Compass,
  Plus,
  Minus,
  QrCode,
} from 'lucide-react';
import { CampusData, Building, Room, PathNode, RouteResult, LatLng } from '../lib/types/map';
import { getFacilityOperatingStatus } from '../lib/utils/operatingHours';
import { searchCampus, SearchResult } from '../lib/utils/search';
import { isGenericLabel } from '../lib/utils/graph';
import { calculateWalkingRoute, fetchRealWalkingRoute } from '../lib/utils/routing';
import { calculateHaversineDistance, calculateBearing, formatDistance, formatTime } from '../lib/utils/graph';
import GoogleMapCanvas from './GoogleMapCanvas';
import AIAssistantModal from './AIAssistantModal';
import CampusShareModal, { type ShareTarget } from './CampusShareModal';

interface GoogleMapsUIProps {
  campusData: CampusData;
}

const CAMPUS_CATEGORIES = [
  { id: 'dining', label: 'Cafeterias', icon: Coffee, iconColor: 'text-amber-600' },
  { id: 'library', label: 'Libraries', icon: BookOpen, iconColor: 'text-blue-600' },
  { id: 'administrative', label: 'Admin & Services', icon: Building2, iconColor: 'text-indigo-600' },
  { id: 'academic', label: 'Faculties & Labs', icon: GraduationCap, iconColor: 'text-emerald-600' },
  { id: 'dormitory', label: 'Dormitories', icon: DoorOpen, iconColor: 'text-purple-600' },
  { id: 'sports', label: 'Sports', icon: Footprints, iconColor: 'text-orange-600' },
];

export default function GoogleMapsUI({ campusData }: GoogleMapsUIProps) {
  // Map Type State (Esri World Imagery Satellite as primary default)
  const [mapType, setMapType] = useState<'roadmap' | 'satellite'>('satellite');

  // UI Modes
  const [isDirectionsMode, setIsDirectionsMode] = useState<boolean>(false);
  const [isNavigating, setIsNavigating] = useState<boolean>(false);
  const [activeNodeIndex, setActiveNodeIndex] = useState<number>(0);
  const [isStepsExpanded, setIsStepsExpanded] = useState<boolean>(false);
  const [isAIAssistantOpen, setIsAIAssistantOpen] = useState<boolean>(false);
  const [browseOpen, setBrowseOpen] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [isAccessibleMode, setIsAccessibleMode] = useState<boolean>(false);

  // Selected Place Inspection State & Collapsible Bottom Sheet Mode
  const [selectedPlace, updateSelectedPlace] = useState<Building | null>(null);
  const [activeImageIndex, setActiveImageIndex] = useState<number>(0);
  const [isPlaceSheetExpanded, setIsPlaceSheetExpanded] = useState<boolean>(false);
  const [activeFloorFilter, setActiveFloorFilter] = useState<number | 'all'>('all');
  const [roomSearchQuery, setRoomSearchQuery] = useState<string>('');
  const [heroImageError, setHeroImageError] = useState<boolean>(false);

  // Reset image index & collapse place sheet when selected place changes
  const setSelectedPlace = (place: Building | null) => {
    updateSelectedPlace(place);
    if (place) { setSelectedCategory(null); setBrowseOpen(false); }
    setActiveImageIndex(0);
    setIsPlaceSheetExpanded(false);
    setActiveFloorFilter('all');
    setRoomSearchQuery('');
    setHeroImageError(false);
  };

  // Built-in QR Code & Location Sharing Modal State
  const [shareTarget, setShareTarget] = useState<ShareTarget | null>(null);

  // Search state
  const [searchQuery, setSearchQuery] = useState<string>('');
  const searchResults = useMemo(() => searchQuery.trim() ? searchCampus(searchQuery, campusData) : [], [searchQuery, campusData]);
  const originChoices = useMemo(() => campusData.nodes.filter(n => !isGenericLabel(n.label)).sort((a,b) => {
    const rank = (n: PathNode) => n.id === 'n_main_gate' ? 0 : n.id === 'n_oda_gate' ? 1 : 2;
    return rank(a) - rank(b);
  }), [campusData]);
  const [choiceIndex, setChoiceIndex] = useState(-1);
  const originField = useRef<HTMLInputElement>(null);
  const destinationField = useRef<HTMLInputElement>(null);
  const [activeInput, setActiveInput] = useState<'search' | 'start' | 'dest' | null>(null);

  // Routing State
  const mainGateNode = campusData.nodes.find((n) => n.id === 'n_main_gate') || campusData.nodes[0];
  const [startNodeId, setStartNodeId] = useState<string>(mainGateNode.id);
  const [startLabel, setStartLabel] = useState('');
  const [startCoords, setStartCoords] = useState<LatLng>({
    lat: mainGateNode.lat,
    lng: mainGateNode.lng,
  });

  const [destBuilding, setDestBuilding] = useState<Building | null>(null);
  const [destRoom, setDestRoom] = useState<Room | undefined>(undefined);
  const [destLabel, setDestLabel] = useState<string>('');

  // Real Computed Route Result State
  const [activeRoute, setRouteResult] = useState<RouteResult | null>(null);


  // GPS Location State, Recenter Trigger & Feedback
  const [isLocating, setIsLocating] = useState<boolean>(false);
  const [isLiveTracking, setIsLiveTracking] = useState<boolean>(false);
  const [liveUserLocation, setLiveUserLocation] = useState<LatLng | null>(null);
  const [liveLocationAccuracyMeters, setLiveLocationAccuracyMeters] = useState<number | null>(null);
  const [userHeading, setUserHeading] = useState<number | null>(null);
  const [followUser, setFollowUser] = useState<boolean>(true);
  const [recenterTrigger, setRecenterTrigger] = useState<number>(0);
  const [zoomInTrigger, setZoomInTrigger] = useState<number>(0);
  const [zoomOutTrigger, setZoomOutTrigger] = useState<number>(0);
  const [locationToast, setLocationToast] = useState<string | null>(null);

  // Handle URL Location Deep Linking (?place=building_id&room=room_id)
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const params = new URLSearchParams(window.location.search);
      const place = params.get('place') || params.get('building') || params.get('dest');
      if (!place) return;
      const matches = (name?: string) => name?.toLowerCase() === place.toLowerCase();
      const building = campusData.buildings.find(b => matches(b.id) || matches(b.code) || matches(b.name));
      const destination = building ?? campusData.buildings.find(b => place.startsWith(b.code + ' '));
      if (!destination) {
        setLocationToast('Place unavailable. Search for a building instead.');
        setTimeout(() => setLocationToast(null), 4000);
        return;
      }
      const room = destination.rooms?.find(r => r.id === params.get('room') || place.endsWith(' ' + r.name));
      const start = params.get('start');
      if (start) {
        const originBuilding = campusData.buildings.find(b => b.name === start || b.code === start);
        const origin = campusData.nodes.find(n => n.id === start || n.label === start || n.id === originBuilding?.entranceNodeId);
        setDestBuilding(destination);
        setDestRoom(room);
        setDestLabel(room ? destination.code + ' / ' + room.name : destination.name);
        setIsDirectionsMode(true);
        setIsAccessibleMode(params.get('avoidStairs') === '1');
        if (origin) {
          setStartCoords({lat: origin.lat, lng: origin.lng});
          setStartNodeId(origin.id);
          setStartLabel(originBuilding?.name || origin.label || origin.id);
        } else {
          setActiveInput('start');
        }
      } else {
        setSelectedPlace(destination);
        setIsPlaceSheetExpanded(true);
        if (room) {
          setActiveFloorFilter(room.floor ?? 0);
          setRoomSearchQuery(room.name);
        }
      }
      setRecenterTrigger(prev => prev + 1);
    });
    return () => cancelAnimationFrame(frame);
  }, [campusData]);

  // Live Walk Simulation State
  const [isSimulating, setIsSimulating] = useState<boolean>(false);
  const [isSimulationPaused, setIsSimulationPaused] = useState<boolean>(false);
  const [simulationSpeed, setSimulationSpeed] = useState<number>(1); // 1x, 2x, 4x
  const [isVoiceGuidance, setIsVoiceGuidance] = useState<boolean>(true);

  const locationWatchIdRef = useRef<number | null>(null);
  const hasReceivedGpsFixRef = useRef<boolean>(false);
  const simTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const simStateRef = useRef<{ segmentIdx: number; t: number }>({ segmentIdx: 0, t: 0 });
  const prevGpsCoordsRef = useRef<LatLng | null>(null);
  const isRecalculatingRef = useRef<boolean>(false);

  // Spoken voice guidance helper using Web Speech API
  const speakInstruction = useCallback((text: string) => {
    if (!isVoiceGuidance || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const clean = text
        .replace(/[—–-]/g, ' ')
        .replace(/\bASTU\b/g, 'A S T U')
        .replace(/\s+/g, ' ')
        .trim();
      const utterance = new SpeechSynthesisUtterance(clean);
      utterance.rate = 1.05;
      utterance.pitch = 1.0;
      utterance.lang = 'en-US';
      window.speechSynthesis.speak(utterance);
    } catch {
      // Audio speech graceful fallback
    }
  }, [isVoiceGuidance]);

  // Stop simulated walk
  const stopSimulation = () => {
    if (simTimerRef.current) {
      clearInterval(simTimerRef.current);
      simTimerRef.current = null;
    }
    setIsSimulating(false);
    setIsSimulationPaused(false);
  };


  const picking = activeInput === 'start' || activeInput === 'dest';
  const ready = !!startLabel && !picking && !isLocating;
  const preview = useMemo(() => {
    if (!ready || !isDirectionsMode || !destBuilding || isNavigating) return null;
    const entrance = campusData.nodes.find(n => n.id === destBuilding.entranceNodeId);
    return calculateWalkingRoute(startCoords, entrance ?? destBuilding.center, startNodeId,
      destBuilding.entranceNodeId, campusData, { wheelchairAccessible: isAccessibleMode });
  }, [ready, isDirectionsMode, destBuilding, isNavigating, campusData, startCoords, startNodeId, isAccessibleMode]);
  const routeResult = isNavigating ? activeRoute : preview?.steps.length ? preview : null;
  const handleShareRoute = () => {
    if (!destBuilding || !routeResult) return;
    const origin = campusData.nodes.find(n => n.id === startNodeId);
    const fixedOrigin = origin && !isLiveTracking && !liveUserLocation &&
      !startLabel.startsWith('My Live Location') && !startLabel.startsWith('Custom Position');
    setShareTarget({
      building: destBuilding,
      room: destRoom,
      route: {
        originId: fixedOrigin ? origin.id : undefined,
        originName: fixedOrigin ? startLabel : undefined,
        avoidStairs: isAccessibleMode,
      },
    });
  };

  const navigation = useRef({ isNavigating, routeResult, activeNodeIndex, destBuilding, isAccessibleMode, speakInstruction });
  useLayoutEffect(() => {
    navigation.current = { isNavigating, routeResult, activeNodeIndex, destBuilding, isAccessibleMode, speakInstruction };
  });
  useEffect(() => {
    if (activeInput === 'start') originField.current?.focus();
    if (activeInput === 'dest') destinationField.current?.focus();
  }, [activeInput]);

  const stopLiveLocationTracking = (silent = false) => {
    if (locationWatchIdRef.current !== null && typeof navigator !== 'undefined') {
      navigator.geolocation.clearWatch(locationWatchIdRef.current);
      locationWatchIdRef.current = null;
    }
    setIsLiveTracking(false);
    setIsLocating(false);

    if (!silent) {
      setLocationToast('Live GPS tracking paused');
      setTimeout(() => setLocationToast(null), 2500);
    }
  };

  // Stop tracking and simulation on unmount
  useEffect(() => {
    return () => {
      stopLiveLocationTracking(true);
      stopSimulation();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  // Handle Dragging Blue Pin on Map to update custom start position
  const handleUpdateLiveLocation = (coords: LatLng) => {
    stopLiveLocationTracking(true);
    stopSimulation();
    setLiveUserLocation(coords);
    setLiveLocationAccuracyMeters(null);
    setStartCoords(coords);

    let closestNode = campusData.nodes[0];
    let minDist = Infinity;

    campusData.nodes.forEach((n) => {
      const d = calculateHaversineDistance(coords, n);
      if (d < minDist) {
        minDist = d;
        closestNode = n;
      }
    });

    setStartNodeId(closestNode.id);
    setStartLabel(`Custom Position (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)})`);

    setLocationToast('Start location pin moved');
    setTimeout(() => setLocationToast(null), 3000);
  };

  // Recenter map camera back to ASTU Campus
  const handleRecenterCampus = () => {
    setSelectedPlace(null);
    setRecenterTrigger((prev) => prev + 1);
    setLocationToast('Centered on ASTU Campus');
    setTimeout(() => setLocationToast(null), 2500);
  };

  // Start / toggle continuous high-accuracy browser GPS subscription for live navigation
  const handleUseCurrentLocation = () => {
    if (!navigator.geolocation) {
      alert('Geolocation is not supported by your browser.');
      return;
    }

    // If already tracking, tap re-centers map camera on live position
    if (locationWatchIdRef.current !== null && liveUserLocation) {
      setRecenterTrigger((prev) => prev + 1);
      if (activeInput === 'start') { setChoiceIndex(-1); setActiveInput(null); }
      setLocationToast('Centered on your live GPS position');
      setTimeout(() => setLocationToast(null), 2500);
      return;
    }

    // Stop any active simulation before starting real GPS
    stopSimulation();

    setIsLocating(true);
    setIsLiveTracking(true);
    hasReceivedGpsFixRef.current = false;
    setLocationToast('Acquiring real-time GPS signal...');

    locationWatchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const { isNavigating, routeResult, activeNodeIndex, destBuilding, isAccessibleMode, speakInstruction } = navigation.current;
        if (!hasReceivedGpsFixRef.current) {
          setActiveInput(current => current === 'start' ? null : current);
        }
        const userLat = pos.coords.latitude;
        const userLng = pos.coords.longitude;
        const rawCoords = { lat: userLat, lng: userLng };
        const accuracy = Math.round(pos.coords.accuracy || 8);
        const heading = pos.coords.heading;

        setIsLocating(false);
        setLiveUserLocation(rawCoords);
        setLiveLocationAccuracyMeters(accuracy);

        // Calculate heading/bearing
        if (heading != null && !isNaN(heading) && heading >= 0) {
          setUserHeading(heading);
        } else if (prevGpsCoordsRef.current) {
          const distMoved = calculateHaversineDistance(prevGpsCoordsRef.current, rawCoords);
          if (distMoved > 2.0) {
            const calculatedBrng = calculateBearing(prevGpsCoordsRef.current, rawCoords);
            setUserHeading(calculatedBrng);
          }
        }
        prevGpsCoordsRef.current = rawCoords;

        // Campus boundary check: warn if user is far from ASTU campus center
        const distFromCampus = calculateHaversineDistance(rawCoords, campusData.meta.center);
        if (distFromCampus > 3500 && !hasReceivedGpsFixRef.current) {
          setLocationToast(`Outside ASTU campus (±${accuracy}m). Preview mode available.`);
        }

        // When NOT navigating, snap start location to closest campus road node
        if (!isNavigating) {
          setStartCoords(rawCoords);
          let closestNode = campusData.nodes[0];
          let minDist = Infinity;
          campusData.nodes.forEach((n) => {
            const d = calculateHaversineDistance(rawCoords, n);
            if (d < minDist) {
              minDist = d;
              closestNode = n;
            }
          });
          setStartNodeId(closestNode.id);
          setStartLabel(`My Live Location (±${accuracy}m)`);
        } else if (routeResult && routeResult.steps.length > 0) {
          // ACTIVE REAL-TIME NAVIGATION: Proximity-based turn auto-advancement
          const currentStep = routeResult.steps[activeNodeIndex];
          if (currentStep && activeNodeIndex < routeResult.steps.length - 1) {
            const distToTurn = calculateHaversineDistance(rawCoords, currentStep.toNode);
            if (distToTurn < 12) {
              setActiveNodeIndex((prev) => {
                const nextIdx = prev + 1;
                const nextStep = routeResult.steps[nextIdx];
                if (nextStep) speakInstruction(nextStep.instruction);
                return nextIdx;
              });
              if (typeof navigator !== 'undefined' && navigator.vibrate) {
                navigator.vibrate(200);
              }
            }
          }

          // Off-route detection & seamless auto-rerouting
          if (destBuilding && !isRecalculatingRef.current) {
            let minDistanceToPath = Infinity;
            for (const node of routeResult.path) {
              const d = calculateHaversineDistance(rawCoords, node);
              if (d < minDistanceToPath) minDistanceToPath = d;
            }

            if (minDistanceToPath > 35) {
              isRecalculatingRef.current = true;
              setLocationToast('Off-route detected — recalculating path...');
              fetchRealWalkingRoute(
                rawCoords,
                campusData.nodes.find(n => n.id === destBuilding.entranceNodeId) ?? destBuilding.center,
                '',
                destBuilding.entranceNodeId,
                campusData, { wheelchairAccessible: isAccessibleMode }
              ).then((recalculated) => {
                if (!navigation.current.isNavigating) return;
                if (!recalculated) {
                  setLocationToast('No mapped detour. Check your position.');
                  setTimeout(() => setLocationToast(null), 4000);
                  return;
                }
                setRouteResult(recalculated);
                setActiveNodeIndex(0);
                if (recalculated.steps[0]) speakInstruction(`Rerouted. ${recalculated.steps[0].instruction}`);
                setLocationToast('Route updated');
                setTimeout(() => setLocationToast(null), 3000);
              }).finally(() => {
                isRecalculatingRef.current = false;
              });
            }
          }
        }

        if (!hasReceivedGpsFixRef.current) {
          hasReceivedGpsFixRef.current = true;
          setRecenterTrigger((prev) => prev + 1);
          setLocationToast(`Live GPS Locked (±${accuracy}m accuracy)`);
          setTimeout(() => setLocationToast(null), 3500);
        }
      },
      (err) => {
        const permissionDenied = err.code === err.PERMISSION_DENIED;
        if (permissionDenied) stopLiveLocationTracking(true);
        else setIsLocating(false);

        const message = permissionDenied
          ? 'GPS unavailable. Choose a gate or building.'
          : 'GPS signal is temporarily weak. Waiting for satellite lock...';
        setLocationToast(message);
        setTimeout(() => setLocationToast(null), 5000);
      },
      {
        enableHighAccuracy: true,
        timeout: 20000,
        maximumAge: 2500,
      }
    );
  };

  const handleSearchChange = (q: string, target: 'search' | 'start' | 'dest') => {
    setActiveInput(target);
    setSearchQuery(q);
    setChoiceIndex(-1);
  };

  const chooseManualOrigin = () => {
    stopLiveLocationTracking(true);
    setLocationToast(null);
    setLiveUserLocation(null);
    setLiveLocationAccuracyMeters(null);
  };

  const handleSelectSearchResult = (res: SearchResult) => {
    if (activeInput === 'search') {
      setSelectedPlace(res.building);
      if (res.matchingRoom) {
        setIsPlaceSheetExpanded(true);
        setActiveFloorFilter(res.matchingRoom.floor ?? 0);
        setRoomSearchQuery(res.matchingRoom.name);
      }
      setDestBuilding(res.building);
      setDestRoom(res.matchingRoom);
      setDestLabel(
        res.matchingRoom ? `${res.building.code} — ${res.matchingRoom.name}` : res.building.name
      );
      setRecenterTrigger((prev) => prev + 1);
    } else if (activeInput === 'dest') {
      setDestBuilding(res.building);
      setDestRoom(res.matchingRoom);
      setDestLabel(
        res.matchingRoom ? `${res.building.code} — ${res.matchingRoom.name}` : res.building.name
      );
      setRecenterTrigger((prev) => prev + 1);
    } else if (activeInput === 'start') {
      setStartNodeId(res.building.entranceNodeId);
      setStartCoords(campusData.nodes.find(n => n.id === res.building.entranceNodeId) ?? res.building.center);
      chooseManualOrigin();
      setStartLabel(
        res.matchingRoom ? `${res.building.code} - ${res.matchingRoom.name}` : res.building.name
      );
      setRecenterTrigger((prev) => prev + 1);
    }
    setChoiceIndex(-1);
    setActiveInput(null);
    setSearchQuery('');
  };

  const handleSelectLandmarkNode = (node: PathNode) => {
    if (activeInput === 'start') {
      const landmarkCoords = { lat: node.lat, lng: node.lng };
      setStartNodeId(node.id);
      setStartCoords(landmarkCoords);
      chooseManualOrigin();
      setStartLabel(node.label || `Node ${node.id}`);
      setRecenterTrigger((prev) => prev + 1);
    }
    setChoiceIndex(-1);
    setActiveInput(null);
    setSearchQuery('');
  };

  const handleSwapLocations = () => {
    if (!destBuilding) return;
    setDestRoom(undefined);
    const oldStartCoords = startCoords;
    const oldStartId = startNodeId;
    const oldStartLabel = startLabel;

    setStartNodeId(destBuilding.entranceNodeId);
    setStartCoords(campusData.nodes.find(n => n.id === destBuilding.entranceNodeId) ?? destBuilding.center);
    chooseManualOrigin();
    setStartLabel(destLabel);

    const prevStartBuilding = campusData.buildings.find((b) => b.entranceNodeId === oldStartId);
    if (prevStartBuilding) {
      setDestBuilding(prevStartBuilding);
      setDestLabel(oldStartLabel);
    } else {
      const tempBuilding: Building = {
        id: `custom_${Date.now()}`,
        code: 'START',
        name: oldStartLabel,
        aliases: [],
        category: 'other',
        polygon: [],
        center: oldStartCoords,
        rooms: [],
        entranceNodeId: oldStartId,
      };
      setDestBuilding(tempBuilding);
      setDestLabel(oldStartLabel);
    }
  };

  const handleOpenDirectionsToPlace = (
    building: Building,
    room?: Room,
    originChoice?: 'ask' | 'gps' | 'main_gate' | 'oda_gate'
  ) => {
    setDestBuilding(building);
    setDestRoom(room);
    setDestLabel(room ? `${building.code} — ${room.name}` : building.name);
    setSelectedPlace(null);
    setIsStepsExpanded(false);
    setBrowseOpen(false);
    setIsDirectionsMode(true);
    setSearchQuery('');
    setChoiceIndex(-1);
    setActiveInput(null);
    setSelectedCategory(null);

    if (originChoice === 'gps') {
      handleUseCurrentLocation();
    } else if (originChoice === 'oda_gate') {
      const odaNode = campusData.nodes.find((n) => n.id === 'n_oda_gate');
      if (odaNode) {
        chooseManualOrigin();
        setStartNodeId(odaNode.id);
        setStartCoords({ lat: odaNode.lat, lng: odaNode.lng });
        setStartLabel('Oda Gateway');
        setRecenterTrigger((prev) => prev + 1);
      }
    } else if (originChoice === 'main_gate') {
      const gateNode = campusData.nodes.find((n) => n.id === 'n_main_gate');
      if (gateNode) {
        chooseManualOrigin();
        setStartNodeId(gateNode.id);
        setStartCoords({ lat: gateNode.lat, lng: gateNode.lng });
        setStartLabel('ASTU MAIN GATE');
        setRecenterTrigger((prev) => prev + 1);
      }
    } else if (originChoice === 'ask') {
      setActiveInput('start');
      setSearchQuery('');
    } else if (isLiveTracking && liveUserLocation) {
      setStartCoords(liveUserLocation);
      setStartLabel('My Live Location');
    } else {
      setActiveInput('start');
      setSearchQuery('');
    }
  };

  const handleStartNavigation = () => {
    if (!routeResult || routeResult.steps.length === 0) return;
    stopSimulation();
    setRouteResult(routeResult);
    setIsNavigating(true);
    setActiveNodeIndex(0);
    setFollowUser(true);
    if (isVoiceGuidance && routeResult.steps[0]) {
      speakInstruction(routeResult.steps[0].instruction);
    }
  };

  const handleStartSimulation = () => {
    if (!routeResult || routeResult.path.length < 2) return;

    // Stop real-time GPS tracking to avoid conflicting positions
    stopLiveLocationTracking(true);
    stopSimulation();

    setRouteResult(routeResult);
    setIsNavigating(true);
    setIsSimulating(true);
    setIsSimulationPaused(false);
    setActiveNodeIndex(0);
    setFollowUser(true);

    const firstPt = routeResult.path[0];
    const secondPt = routeResult.path[1];
    setLiveUserLocation({ lat: firstPt.lat, lng: firstPt.lng });
    setLiveLocationAccuracyMeters(3);

    const initialHeading = calculateBearing(firstPt, secondPt);
    setUserHeading(initialHeading);

    simStateRef.current = { segmentIdx: 0, t: 0 };
    setRecenterTrigger((prev) => prev + 1);

    if (isVoiceGuidance && routeResult.steps[0]) {
      speakInstruction(`Starting demo walk. ${routeResult.steps[0].instruction}`);
    }

    setLocationToast(null);
  };

  const handleStopNavigation = () => {
    stopSimulation();
    if (!isLiveTracking) setLiveUserLocation(null);
    setIsNavigating(false);
    setActiveNodeIndex(0);
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  };

  // ── ANIMATED LIVE WALK SIMULATION TICKER ──
  useEffect(() => {
    if (!isSimulating || isSimulationPaused || !routeResult || routeResult.path.length < 2) {
      if (simTimerRef.current) {
        clearInterval(simTimerRef.current);
        simTimerRef.current = null;
      }
      return;
    }

    const TICK_MS = 60;
    // Speed multiplier: 1x (~1.4 m/s), 2x (~3.5 m/s), 4x (~8.0 m/s)
    const speedMps = simulationSpeed === 4 ? 8.0 : simulationSpeed === 2 ? 3.5 : 1.4;
    const distancePerTick = speedMps * (TICK_MS / 1000);

    simTimerRef.current = setInterval(() => {
      const path = routeResult.path;
      let { segmentIdx, t } = simStateRef.current;

      if (segmentIdx >= path.length - 1) {
        stopSimulation();
        setActiveNodeIndex(routeResult.steps.length - 1);
        const lastNode = path[path.length - 1];
        setLiveUserLocation({ lat: lastNode.lat, lng: lastNode.lng });
        setLocationToast(`Arrived at destination: ${destLabel || 'ASTU'}`);
        if (isVoiceGuidance) {
          speakInstruction(`You have arrived at your destination: ${destLabel || 'ASTU'}`);
        }
        return;
      }

      const p1 = path[segmentIdx];
      const p2 = path[segmentIdx + 1];
      const segDistance = Math.max(calculateHaversineDistance(p1, p2), 0.1);

      const deltaT = distancePerTick / segDistance;
      t += deltaT;

      while (t >= 1.0 && segmentIdx < path.length - 1) {
        t -= 1.0;
        segmentIdx += 1;
      }

      simStateRef.current = { segmentIdx, t };

      if (segmentIdx >= path.length - 1) {
        stopSimulation();
        setActiveNodeIndex(routeResult.steps.length - 1);
        const lastNode = path[path.length - 1];
        setLiveUserLocation({ lat: lastNode.lat, lng: lastNode.lng });
        setLocationToast(`Arrived at destination: ${destLabel || 'ASTU'}`);
        if (isVoiceGuidance) {
          speakInstruction(`You have arrived at your destination: ${destLabel || 'ASTU'}`);
        }
        return;
      }

      const curP1 = path[segmentIdx];
      const curP2 = path[segmentIdx + 1] || curP1;

      const currentLat = curP1.lat + (curP2.lat - curP1.lat) * t;
      const currentLng = curP1.lng + (curP2.lng - curP1.lng) * t;
      const currentPos = { lat: currentLat, lng: currentLng };

      setLiveUserLocation(currentPos);

      // Bearing
      const brng = calculateBearing(curP1, curP2);
      setUserHeading(brng);

      // Proximity check to turn steps
      routeResult.steps.forEach((step, idx) => {
        if (idx > activeNodeIndex) {
          const distToTurn = calculateHaversineDistance(currentPos, step.toNode);
          if (distToTurn < 11) {
            setActiveNodeIndex(idx);
            if (isVoiceGuidance) {
              speakInstruction(step.instruction);
            }
          }
        }
      });
    }, TICK_MS);

    return () => {
      if (simTimerRef.current) {
        clearInterval(simTimerRef.current);
        simTimerRef.current = null;
      }
    };
  }, [isSimulating, isSimulationPaused, simulationSpeed, routeResult, activeNodeIndex, isVoiceGuidance, destLabel, speakInstruction]);

  const handleNextStep = () => {
    if (!routeResult) return;
    if (activeNodeIndex < routeResult.steps.length - 1) {
      setActiveNodeIndex((prev) => prev + 1);
    }
  };

  const handlePrevStep = () => {
    if (activeNodeIndex > 0) {
      setActiveNodeIndex((prev) => prev - 1);
    }
  };

  // ── RESPONSIVE SCROLL / SWIPE MODE: change direction steps with gestures ──
  const SWIPE_THRESHOLD_PX = 45;
  const WHEEL_THRESHOLD_PX = 60;
  const stepTouchStartRef = useRef<{ x: number; y: number } | null>(null);
  const wheelAccumRef = useRef<number>(0);
  const wheelLockedRef = useRef<boolean>(false);
  const wheelResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wheelLockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Clean up gesture timers on unmount
  useEffect(() => {
    return () => {
      if (wheelResetTimerRef.current) clearTimeout(wheelResetTimerRef.current);
      if (wheelLockTimerRef.current) clearTimeout(wheelLockTimerRef.current);
    };
  }, []);

  // Touch swipe: flick the guidance card left / up → next step, right / down → previous step
  const handleGuidanceTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const t = e.touches[0];
    stepTouchStartRef.current = { x: t.clientX, y: t.clientY };
  };

  const handleGuidanceTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = stepTouchStartRef.current;
    stepTouchStartRef.current = null;
    if (!start) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    // Below threshold → treat as a normal tap (buttons on the card still work)
    if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_THRESHOLD_PX) return;
    const goingNext = Math.abs(dx) >= Math.abs(dy) ? dx < 0 : dy < 0;
    if (goingNext) handleNextStep();
    else handlePrevStep();
  };

  // Mouse wheel / trackpad scroll: scroll down → next step, scroll up → previous step
  const handleGuidanceWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (wheelLockedRef.current) return;
    // Normalize line-mode wheel deltas (deltaMode 1) to pixels
    const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    wheelAccumRef.current += delta;

    if (wheelResetTimerRef.current) clearTimeout(wheelResetTimerRef.current);
    wheelResetTimerRef.current = setTimeout(() => {
      wheelAccumRef.current = 0;
    }, 250);

    if (Math.abs(wheelAccumRef.current) >= WHEEL_THRESHOLD_PX) {
      if (wheelAccumRef.current > 0) handleNextStep();
      else handlePrevStep();
      wheelAccumRef.current = 0;
      wheelLockedRef.current = true;
      wheelLockTimerRef.current = setTimeout(() => {
        wheelLockedRef.current = false;
      }, 450);
    }
  };

  // Real-time operating hours status for currently selected place
  const operatingStatus = useMemo(() => {
    return selectedPlace ? getFacilityOperatingStatus(selectedPlace) : null;
  }, [selectedPlace]);

  // Real-time walking distance from user to selected place (if GPS active)
  const selectedPlaceDistance = useMemo(() => {
    if (!selectedPlace || !liveUserLocation) return null;
    return Math.round(calculateHaversineDistance(liveUserLocation, selectedPlace.center));
  }, [selectedPlace, liveUserLocation]);

  // Unique floors available in selected place
  const availableFloors = useMemo(() => {
    if (!selectedPlace) return [];
    return Array.from(new Set(selectedPlace.rooms.map((r) => r.floor ?? 0))).sort((a, b) => a - b);
  }, [selectedPlace]);

  // Filtered rooms based on interactive floor selector and room search query
  const filteredRooms = useMemo(() => {
    if (!selectedPlace) return [];
    return selectedPlace.rooms.filter((room) => {
      const roomFloor = room.floor ?? 0;
      const matchesFloor = activeFloorFilter === 'all' || roomFloor === activeFloorFilter;
      const q = roomSearchQuery.trim().toLowerCase();
      const matchesSearch =
        !q ||
        room.name.toLowerCase().includes(q) ||
        (room.type && room.type.toLowerCase().includes(q)) ||
        (room.workDescription && room.workDescription.toLowerCase().includes(q)) ||
        (room.equipment && room.equipment.some((eq) => eq.toLowerCase().includes(q)));
      return matchesFloor && matchesSearch;
    });
  }, [selectedPlace, activeFloorFilter, roomSearchQuery]);

  // Group rooms by Floor number
  const roomsByFloor = useMemo(() => {
    if (!selectedPlace) return new Map<number, Room[]>();
    const map = new Map<number, Room[]>();
    filteredRooms.forEach((r) => {
      const f = r.floor ?? 0;
      if (!map.has(f)) map.set(f, []);
      map.get(f)!.push(r);
    });
    return map;
  }, [selectedPlace, filteredRooms]);

  const isArrived =
    isNavigating && routeResult && liveUserLocation && activeNodeIndex === routeResult.steps.length - 1 &&
    calculateHaversineDistance(liveUserLocation, routeResult.path[routeResult.path.length - 1]) < 12;

  const currentNavNode =
    isNavigating && routeResult && routeResult.steps[activeNodeIndex]
      ? routeResult.steps[activeNodeIndex].fromNode
      : null;

  const currentInstruction = useMemo(() => {
    if (!routeResult) return '';
    if (isArrived) {
      return `Arrived at destination: ${destLabel}!`;
    }
    const matchingStep = routeResult.steps[activeNodeIndex];
    return matchingStep ? matchingStep.instruction : `Heading towards ${destLabel}`;
  }, [routeResult, activeNodeIndex, isArrived, destLabel]);

  const handlePickerKey = (event: React.KeyboardEvent<HTMLInputElement>) => {
    const landmarks = activeInput === 'start' && !searchQuery.trim();
    const count = landmarks ? originChoices.length : searchResults.length;
    if (event.key === 'Escape') {
      setChoiceIndex(-1);
      setActiveInput(null);
      setSearchQuery('');
      event.currentTarget.blur();
    } else if (count && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const next = event.key === 'ArrowDown' ? (choiceIndex + 1) % count : choiceIndex <= 0 ? count - 1 : choiceIndex - 1;
      setChoiceIndex(next);
      document.getElementById('place-choice-' + next)?.scrollIntoView({block: 'nearest'});
    } else if (count && event.key === 'Enter') {
      event.preventDefault();
      const index = choiceIndex >= 0 && choiceIndex < count ? choiceIndex : 0;
      if (landmarks) handleSelectLandmarkNode(originChoices[index]);
      else handleSelectSearchResult(searchResults[index]);
      event.currentTarget.blur();
    }
  };

  const screenRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const screen = screenRef.current;
    if (!screen) return;
    const panel = screen.querySelector<HTMLElement>('.campus-place, .campus-route, .walk-guide');
    if (!panel) {
      screen.style.removeProperty('--panel-inset');
      return;
    }
    const observer = new ResizeObserver(() => {
      screen.style.setProperty('--panel-inset', Math.max(0, window.innerHeight - panel.getBoundingClientRect().top) + 'px');
    });
    observer.observe(panel);
    return () => observer.disconnect();
  }, [isNavigating, isDirectionsMode, selectedPlace, routeResult]);

  // Keep map controls clear of mobile sheets.
  // Automatically shifts above mobile bottom sheets (location detail peek, route summary)
  // or hides when sheets are expanded on small screens to prevent overlap.
  const floatingRailPosition = useMemo(() => {
    if (isNavigating) {
      return 'md:bottom-8';
    }
    if (selectedPlace && !isDirectionsMode) {
      if (isPlaceSheetExpanded) {
        return 'hidden md:flex md:bottom-8';
      }
      return 'md:bottom-8';
    }
    if (isDirectionsMode && routeResult) {
      if (isStepsExpanded) {
        return 'hidden md:flex md:bottom-8';
      }
      return 'md:bottom-8';
    }
    return 'bottom-[max(1.25rem,env(safe-area-inset-bottom))] md:bottom-8';
  }, [isNavigating, selectedPlace, isDirectionsMode, isPlaceSheetExpanded, routeResult, isStepsExpanded]);

  // Optional gallery
  const placeImages = selectedPlace?.details?.images || [];
  const handleNextImage = () => {
    if (placeImages.length > 0) {
      setActiveImageIndex((prev) => (prev + 1) % placeImages.length);
    }
  };
  const handlePrevImage = () => {
    if (placeImages.length > 0) {
      setActiveImageIndex((prev) => (prev - 1 + placeImages.length) % placeImages.length);
    }
  };

  // Venues belonging to the currently selected quick category chip, sorted by distance
  const categoryPlaces = useMemo(() => {
    if (!selectedCategory) return [];
    const list = campusData.buildings.filter((b) => b.category === selectedCategory);
    if (liveUserLocation) {
      return list
        .map((b) => ({
          building: b,
          distanceMeters: Math.round(calculateHaversineDistance(liveUserLocation, b.center)),
        }))
        .sort((a, b) => a.distanceMeters - b.distanceMeters);
    }
    return list.map((b) => ({ building: b, distanceMeters: null }));
  }, [selectedCategory, campusData, liveUserLocation]);

  return (
    <div ref={screenRef} className="fixed inset-0 w-full h-full h-[100dvh] overflow-hidden bg-slate-100 font-sans text-slate-800 select-none">
      <div className="absolute inset-0">
      <GoogleMapCanvas
        campusData={campusData}
        selectedBuilding={selectedPlace}
        onSelectBuilding={(b) => {
          if (isNavigating) return;
          if (activeInput === 'start') {
            const entrance = campusData.nodes.find(n => n.id === b.entranceNodeId);
            if (entrance) handleSelectLandmarkNode(entrance);
            return;
          }
          setChoiceIndex(-1);
          setActiveInput(null);
          setSearchQuery('');
          setSelectedCategory(null);
          setSelectedPlace(isDirectionsMode ? null : b);
          setRecenterTrigger((prev) => prev + 1);
          if (isDirectionsMode) {
            setDestBuilding(b);
            setDestRoom(undefined);
            setDestLabel(b.name);
          }
        }}
        routeResult={ready || isNavigating ? routeResult : null}
        startNodeId={startLabel && !picking ? startNodeId : null}
        targetNodeId={isDirectionsMode ? destBuilding?.entranceNodeId : null}
        mapType={mapType}
        currentNavNode={currentNavNode}
        liveUserLocation={liveUserLocation}
        liveLocationAccuracyMeters={liveLocationAccuracyMeters}
        userHeading={userHeading}
        isNavigating={isNavigating}
        followUser={followUser}
        onUpdateLiveLocation={handleUpdateLiveLocation}
        recenterTrigger={recenterTrigger}
        zoomInTrigger={zoomInTrigger}
        zoomOutTrigger={zoomOutTrigger}
      />

      </div>
      {/* GPS LOCATION TOAST NOTIFICATION BANNER */}
      {locationToast && (
        <div role="status" className="absolute top-4 left-1/2 -translate-x-1/2 z-[1600] px-4 py-2 bg-gray-900/95 backdrop-blur-md text-white text-xs font-bold rounded-full shadow-2xl flex items-center gap-2 border border-white/20 pointer-events-none w-max max-w-[90vw]">
          {isLocating ? <Loader2 className="w-4 h-4 animate-spin text-blue-400 flex-shrink-0" /> : null}
          <span>{locationToast}</span>
        </div>
      )}

      {/* TOP FLOATING SEARCH BAR & DROPDOWN RESULTS (HIGHEST PRIORITY Z-INDEX z-[1000]) */}
      {!isNavigating && (
        <div className="campus-directory absolute top-[max(0.75rem,env(safe-area-inset-top))] left-1/2 -translate-x-1/2 md:top-4 md:left-4 md:translate-x-0 z-[1000] w-[calc(100vw-1.5rem)] max-w-[420px] md:w-[420px] pointer-events-auto">
          <div className="directory-search bg-white rounded-xl shadow-2xl border border-gray-200 overflow-hidden">
            {!isDirectionsMode ? (
              <div className="flex items-center px-3.5 py-2 md:px-4 md:py-2.5 gap-2.5">
                <Search className="w-4 h-4 text-blue-600 flex-shrink-0" />
                <input
                  type="text"
                  aria-label="Search ASTU buildings and rooms"
                  placeholder="Find a building or room"
                  onKeyDown={handlePickerKey}
                  value={activeInput === 'search' ? searchQuery : ''}
                  onFocus={() => {
                    setSelectedPlace(null);
                    setActiveInput('search');
                    setSelectedCategory(null);
                  }}
                  onChange={(e) => handleSearchChange(e.target.value, 'search')}
                  className="w-full outline-none text-xs md:text-sm text-gray-800 placeholder-gray-500 bg-transparent font-medium py-1 min-w-0"
                />
                {activeInput === 'search' && searchQuery && (
                  <button
                    onClick={() => {
                      setSearchQuery('');
                      setChoiceIndex(-1);
                      setActiveInput(null);
                    }}
                    className="p-1 text-gray-400 hover:text-gray-600 rounded-full transition-colors cursor-pointer"
                    title="Clear search"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
                <button
                  onClick={() => setIsAIAssistantOpen(true)}
                  className="p-2 md:p-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg transition-all shadow flex items-center justify-center flex-shrink-0 cursor-pointer active:scale-95 group"
                  title="Ask ASTU AI Campus Assistant"
                  aria-label="Ask ASTU AI Campus Assistant"
                >
                  <Sparkles className="w-4 h-4 text-blue-400 group-hover:text-blue-300 transition-colors" />
                </button>
                <button
                  onClick={() => {
                    setSelectedCategory(null);
                    setSelectedPlace(null);
                    setSearchQuery('');
                    setIsStepsExpanded(false);
                    setBrowseOpen(false);
                    setIsDirectionsMode(true);
                    setActiveInput(startLabel ? 'dest' : 'start');
                  }}
                  className="p-2 md:p-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors shadow flex-shrink-0 cursor-pointer"
                  title="Get Directions"
                >
                  <CornerUpRight className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <div className="direction-fields p-3 flex flex-col gap-2.5">
                <div className="flex items-center justify-between border-b border-gray-100 pb-2">
                  <div className="flex items-center gap-2">
                    <Footprints size={18} className="text-blue-700" />
                    <span className="font-bold text-slate-900 text-sm">Walking directions</span>
                  </div>
                  <button
                    onClick={() => {
                      setIsStepsExpanded(false);
                      setIsDirectionsMode(false);
                      setChoiceIndex(-1);
                      setActiveInput(null);
                      setSearchQuery('');
                      setDestBuilding(null);
                      setDestLabel('');
                      setDestRoom(undefined);
                      setSelectedPlace(null);
                      setRouteResult(null);
                    }}
                    aria-label="Close directions" className="p-2 text-slate-600"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex items-center justify-between border-b border-gray-100 pb-2 text-[11px] font-medium text-gray-600">
                  <div className="flex items-center gap-1.5">
                    <button
                      aria-pressed={!isAccessibleMode} onClick={() => setIsAccessibleMode(false)}
                      className={`flex items-center gap-1.5 px-3 py-1 rounded-lg font-bold transition-all cursor-pointer ${
                        !isAccessibleMode
                          ? 'bg-blue-600 text-white shadow-sm'
                          : 'bg-gray-100 hover:bg-gray-200 text-gray-700'
                      }`}
                    >
                      <Footprints className="w-3.5 h-3.5" /> Walk
                    </button>

                    <button
                      onClick={() => setIsAccessibleMode(true)}
                      className={`flex items-center gap-1.5 px-3 py-1 rounded-lg font-bold transition-all cursor-pointer ${
                        isAccessibleMode
                          ? 'bg-emerald-600 text-white shadow-sm'
                          : 'bg-gray-100 hover:bg-gray-200 text-gray-700'
                      }`}
                      aria-pressed={isAccessibleMode} title="Avoid paths marked as stairs or inaccessible"
                    >
                      <Accessibility className="w-3.5 h-3.5" /> Avoid stairs
                    </button>
                  </div>


                </div>

                {isAccessibleMode && <p role="status" className="text-xs text-amber-900 bg-amber-50 p-2 rounded">Uses mapped path data. Steps, slopes and ramps are unverified.</p>}
                <div className="flex items-center gap-2 relative">
                  <div className="flex flex-col items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 border-2 border-white shadow" />
                    <span className="w-0.5 h-5 bg-gray-300" />
                    <span className="w-2.5 h-2.5 rounded-full bg-red-500 border-2 border-white shadow" />
                  </div>

                  <div className="flex-1 flex flex-col gap-1.5 min-w-0">
                    <input
                      type="text"
                      ref={originField} onKeyDown={handlePickerKey} aria-label="Starting point" placeholder="Choose starting point"
                      value={activeInput === 'start' ? searchQuery : startLabel}
                      onFocus={() => {
                        setActiveInput('start');
                        setSearchQuery('');
                      }}
                      onChange={(e) => handleSearchChange(e.target.value, 'start')}
                      className="w-full bg-gray-100 hover:bg-gray-200 focus:bg-white focus:ring-2 focus:ring-blue-500 rounded-lg px-2.5 py-1.5 text-xs font-medium outline-none transition-all truncate"
                    />
                    <input
                      type="text"
                      ref={destinationField} onKeyDown={handlePickerKey} aria-label="Destination" placeholder="Choose destination"
                      value={activeInput === 'dest' ? searchQuery : destLabel}
                      onFocus={() => {
                        setActiveInput('dest');
                        setSearchQuery('');
                      }}
                      onChange={(e) => handleSearchChange(e.target.value, 'dest')}
                      className="w-full bg-gray-100 hover:bg-gray-200 focus:bg-white focus:ring-2 focus:ring-blue-500 rounded-lg px-2.5 py-1.5 text-xs font-medium outline-none transition-all truncate"
                    />
                  </div>

                  <button
                    disabled={!startLabel || !destBuilding || picking} onClick={handleSwapLocations}
                    className="p-1.5 hover:bg-gray-100 rounded-full text-gray-500 hover:text-gray-800 transition-colors cursor-pointer flex-shrink-0"
                    title="Swap Origin and Destination"
                  >
                    <ArrowUpDown className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {isDirectionsMode && ready && destBuilding && !routeResult && (
              <p role="status" className="p-3 text-sm text-slate-800">{preview ? 'Already at this entrance.' : 'No mapped path. Choose another starting point.'}</p>
            )}
            {/* Dropdown Results */}
            {activeInput && (
              <div id="campus-results" className="max-h-64 overflow-y-auto custom-scrollbar divide-y divide-gray-100 border-t border-gray-100 bg-white shadow-2xl">
                {activeInput === 'start' && (
                  <button disabled={isLocating} onClick={handleUseCurrentLocation} className="flex w-full gap-2 items-center px-4 py-3 text-sm font-semibold bg-blue-50 text-blue-800">
                    <Navigation size={16} />{isLocating ? 'Finding your location...' : 'Use my GPS location'}
                  </button>
                )}
                {activeInput === 'start' && !searchQuery.trim() && (
                  <div>
                    <p className="directory-label">Gates and entrances</p>
                    {originChoices.map((n, idx) => (
                      <button type="button" key={n.id} id={'place-choice-' + idx} data-highlight={idx === choiceIndex}
                        onClick={() => handleSelectLandmarkNode(n)} className="place-choice">
                        <MapPin size={16} />{n.label}
                      </button>
                    ))}
                  </div>
                )}
                {searchQuery.trim() && !searchResults.length && (
                  <div role="status" className="p-4 text-sm">
                    <strong>No campus matches</strong>
                    <p className="text-slate-600">Try a building code, room or landmark.</p>
                  </div>
                )}
                {searchResults.map((res, idx) => (
                  <button type="button" key={idx} id={'place-choice-' + idx} data-highlight={idx === choiceIndex}
                    onClick={() => handleSelectSearchResult(res)}
                    className="place-choice"
                  >
                    <MapPin size={18} />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-900 text-sm text-left">{res.building.name}</span>
                        <span className="building-code ml-2">
                          {res.building.code}
                        </span>
                      </div>
                      {res.matchingRoom ? (
                        <p className="text-[11px] text-emerald-600 font-medium mt-0.5 flex items-center gap-1 truncate">
                          <DoorOpen className="w-3 h-3 flex-shrink-0" /> Room: {res.matchingRoom.name}
                        </p>
                      ) : (
                        <p className="text-xs text-slate-600 truncate mt-0.5">
                          {res.building.details?.department || res.building.category}
                        </p>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {!isDirectionsMode && !activeInput && !selectedPlace && (
            <div className={browseOpen ? 'campus-categories expanded' : 'campus-categories'}>
              <button className="browse-toggle" aria-expanded={browseOpen} onClick={() => {
                setBrowseOpen(!browseOpen);
                setSelectedCategory(null);
              }}>
                <MapPin size={16} /> {browseOpen ? 'Close categories' : 'Browse campus'}
              </button>
              {CAMPUS_CATEGORIES.map((cat) => {
                const IconComp = cat.icon;
                const isSelected = selectedCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    onClick={() => setSelectedCategory(isSelected ? null : cat.id)}
                    aria-pressed={isSelected}
                  >
                    <IconComp className={`w-3.5 h-3.5 ${isSelected ? 'text-blue-700' : cat.iconColor}`} />
                    <span>{cat.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {!isDirectionsMode && !activeInput && browseOpen && !selectedPlace && !selectedCategory && (
            <section className="campus-index">
              <h2 className="directory-label">Campus directory ({campusData.buildings.length})</h2>
              {campusData.buildings.slice().sort((a,b) => a.name.localeCompare(b.name)).map(b => (
                <button key={b.id} onClick={() => {
                  setSelectedPlace(b);
                  setRecenterTrigger(t => t + 1);
                }}><span>{b.name}</span><small>{b.code}</small></button>
              ))}
            </section>
          )}
          {!isDirectionsMode && selectedCategory && (
            <section className="category-results">
              <header>
                <h2>{CAMPUS_CATEGORIES.find(c => c.id === selectedCategory)?.label} ({categoryPlaces.length})</h2>
                <button onClick={() => setSelectedCategory(null)} aria-label="Clear category"><X size={18}/></button>
              </header>
              {!categoryPlaces.length && <p role="status" className="p-4">No places in this category.</p>}
              {categoryPlaces.map(({building,distanceMeters}) => (
                <div key={building.id}>
                  <button className="text-left flex-1" onClick={() => {
                    setSelectedPlace(building);
                    setRecenterTrigger(t => t + 1);
                  }}>
                    <strong>{building.name}</strong>
                    <span className="block text-sm text-slate-600">
                      {building.code} / {getFacilityOperatingStatus(building).badgeLabel}
                      {distanceMeters !== null && ` / ${formatDistance(distanceMeters)} away`}
                    </span>
                  </button>
                  <button className="room-route" aria-label={`Directions to ${building.name}`}
                    onClick={() => handleOpenDirectionsToPlace(building, undefined, isLiveTracking && liveUserLocation ? 'gps' : 'ask')}>
                    <CornerUpRight size={17}/> Route
                  </button>
                </div>
              ))}
            </section>
          )}
        </div>
      )}

      {/* RICH PLACE DETAILS SHEET (Z-INDEX z-[1000]) */}
      {selectedPlace && !isNavigating && !isDirectionsMode && (
        <div className="campus-place absolute bottom-0 left-0 right-0 md:top-[88px] md:left-4 md:right-auto md:bottom-auto z-[1000] w-full md:w-[420px] pointer-events-auto transition-all duration-300">
          <div className="place-panel">
            {!isPlaceSheetExpanded && (
              <div className="place-peek md:hidden">
                <button className="min-w-0 flex-1 text-left" onClick={() => setIsPlaceSheetExpanded(true)} aria-expanded={false}>
                  <span className="building-code">{selectedPlace.code}</span>
                  <span className="ml-2 text-xs text-slate-600">{operatingStatus?.badgeLabel}</span>
                  <strong className="block text-base leading-tight">{selectedPlace.name}</strong>
                  {selectedPlaceDistance !== null && <span className="text-sm">{formatDistance(selectedPlaceDistance)} away</span>}
                </button>
                <button className="way-action" onClick={() => handleOpenDirectionsToPlace(selectedPlace)}>Route</button>
                <button aria-label="Close place" onClick={() => setSelectedPlace(null)}><X size={18} /></button>
              </div>
            )}
            <div className={isPlaceSheetExpanded ? 'place-body' : 'place-body hidden md:block'}>
              <header className="place-heading">
                <div className="flex items-center gap-3">
                  <span className="building-code">{selectedPlace.code}</span>
                  <span className="flex-1 capitalize text-sm text-slate-600">{selectedPlace.category}</span>
                  <button className="md:hidden" onClick={() => setIsPlaceSheetExpanded(false)} aria-label="Collapse details"><ChevronDown size={20} /></button>
                  <button onClick={() => setSelectedPlace(null)} aria-label="Close location details"><X size={20} /></button>
                </div>
                <h2>{selectedPlace.name}</h2>
                {selectedPlace.details?.department && <p>{selectedPlace.details.department}</p>}
                <div className="place-actions">
                  <button className="way-action flex-1" onClick={() => handleOpenDirectionsToPlace(selectedPlace)}>
                    <Navigation size={17} /> Directions
                    {selectedPlaceDistance !== null && <span>{formatDistance(selectedPlaceDistance)}</span>}
                  </button>
                  <button onClick={() => setShareTarget({ building: selectedPlace })} title="Share location"><Share2 size={18}/></button>
                  {selectedPlace.details?.phone && <a href={`tel:${selectedPlace.details.phone}`} title="Call office"><Phone size={18}/></a>}
                  {selectedPlace.details?.email && <a href={`mailto:${selectedPlace.details.email}`} title="Email office"><Mail size={18}/></a>}
                  {selectedPlace.details?.website && <a href={selectedPlace.details.website} target="_blank" rel="noreferrer" title="Visit website"><Globe size={18}/></a>}
                </div>
              </header>
              {operatingStatus ? (
                <section className="place-hours">
                  <div className="flex gap-2 items-center">
                    <Clock size={16}/>
                    <strong className={operatingStatus.badgeColor}>{operatingStatus.badgeLabel}</strong>
                    <span className="ml-auto text-right">{operatingStatus.scheduleSummary}</span>
                  </div>
                  <p>{operatingStatus.statusDetail}</p>
                  {operatingStatus.schedule?.meals && (
                    <dl>{Object.entries(operatingStatus.schedule.meals).map(([meal,time]) => time && (
                      <div key={meal}><dt className="capitalize">{meal}</dt><dd>{time}</dd></div>
                    ))}</dl>
                  )}
                </section>
              ) : selectedPlace.details?.hours && <p>{selectedPlace.details.hours}</p>}
              {!!selectedPlace.rooms?.length && (
                <section className="place-rooms">
                  <h3>Rooms and services <span>{selectedPlace.rooms.length}</span></h3>
                  <label className="room-filter">
                    <Search size={17}/>
                    <input type="search" aria-label="Search rooms and services" placeholder="Find a room or service"
                      value={roomSearchQuery} onChange={e => setRoomSearchQuery(e.target.value)} />
                  </label>
                  {availableFloors.length > 1 && (
                    <div className="floor-selector">
                      <button aria-pressed={activeFloorFilter === 'all'} onClick={() => setActiveFloorFilter('all')}>All floors</button>
                      {availableFloors.map(floor => (
                        <button key={floor} aria-pressed={activeFloorFilter === floor} onClick={() => setActiveFloorFilter(floor)}>
                          {floor === 0 ? 'Ground' : `Floor ${floor}`}
                        </button>
                      ))}
                    </div>
                  )}
                  {!filteredRooms.length && (
                    <div role="status" className="py-3">No rooms match these filters.
                      <button className="text-blue-700 font-semibold px-2" onClick={() => { setRoomSearchQuery(''); setActiveFloorFilter('all'); }}>Clear filters</button>
                    </div>
                  )}
                  {Array.from(roomsByFloor.entries()).sort(([a],[b]) => a-b).map(([floor, rooms]) => (
                    <div key={floor}>
                      {activeFloorFilter === 'all' && <h4>{floor === 0 ? 'Ground floor' : `Floor ${floor}`}</h4>}
                      {rooms.map(room => (
                        <article key={room.id}>
                          <div className="flex items-center gap-3 justify-between">
                            <strong>{room.name}</strong>
                            <button className="room-route" aria-label={`Directions to ${room.name}`} onClick={() => handleOpenDirectionsToPlace(selectedPlace, room)}>
                              <CornerUpRight size={17}/> Route
                            </button>
                          </div>
                          <p className="capitalize">{room.type?.replaceAll('_',' ')}{room.capacity ? ` / ${room.capacity} seats` : ''}</p>
                          {room.workDescription && <p>{room.workDescription}</p>}
                          <div className="flex items-start justify-between gap-3">
                            {!!room.equipment?.length && <details><summary>Equipment</summary>{room.equipment.join(', ')}</details>}
                            <button className="room-route ml-auto" aria-label={`Share room ${room.name}`} onClick={() => setShareTarget({building: selectedPlace, room})}>
                              <Share2 size={15}/> Share
                            </button>
                          </div>
                        </article>
                      ))}
                    </div>
                  ))}
                </section>
              )}
              {selectedPlace.details && (
                <section className="place-about">
                  <h3>About this location</h3>
                  <p>{selectedPlace.details.description}</p>
                  {selectedPlace.details.headOfDepartment && <p>Head of department / {selectedPlace.details.headOfDepartment}</p>}
                  {selectedPlace.details.totalCapacity && <p>Capacity / {selectedPlace.details.totalCapacity}</p>}
                  {!!selectedPlace.details.features?.length && <p>{selectedPlace.details.features.join(', ')}</p>}
                  {placeImages.length > 0 && (
                    <details>
                      <summary>Location images</summary>
                      <p>Illustrative images may differ from the building.</p>
                      {heroImageError ? <p>Image unavailable.</p> : (
                        <Image unoptimized width={800} height={500} className="h-auto" src={placeImages[activeImageIndex]} alt="Illustrative location photo" onError={() => setHeroImageError(true)} />
                      )}
                      {placeImages.length > 1 && (
                        <div className="flex items-center justify-between">
                          <button aria-label="Previous image" onClick={() => { setHeroImageError(false); handlePrevImage(); }}><ChevronLeft /></button>
                          {activeImageIndex + 1} / {placeImages.length}
                          <button aria-label="Next image" onClick={() => { setHeroImageError(false); handleNextImage(); }}><ChevronRight /></button>
                        </div>
                      )}
                    </details>
                  )}
                </section>
              )}
            </div>
          </div>
        </div>
      )}

      {/* BOTTOM SHEET ROUTE SUMMARY */}
      {!isNavigating && isDirectionsMode && ready && routeResult && (
        <div className="campus-route absolute bottom-0 left-0 right-0 md:left-4 md:right-auto md:bottom-4 z-[1000] w-full md:w-[420px] pointer-events-auto transition-all duration-300">
          <div className="bg-white rounded-t-2xl md:rounded-2xl shadow-xl border border-gray-200 p-4 flex flex-col gap-3">
            <div className="route-plan">
              <div className="flex items-center gap-3">
                <strong>{formatTime(routeResult.estimatedTimeMinutes)}</strong>
                <span>{formatDistance(routeResult.totalDistanceMeters)}</span>
                <button className="ml-auto" onClick={handleShareRoute} disabled={destBuilding?.id.startsWith('custom_')} title={destBuilding?.id.startsWith('custom_') ? 'Choose a campus destination to share' : 'Share route'}><QrCode size={20}/></button>
              </div>
              <p>{isAccessibleMode ? 'Avoiding known stairs. Access unverified.' : `Walk from ${startLabel}`}</p>
              {destRoom && <p>Route ends at the building entrance. {destRoom.name}{destRoom.floor != null ? destRoom.floor === 0 ? ', ground floor' : `, floor ${destRoom.floor}` : ''}</p>}
              <button className="way-action w-full" onClick={handleStartNavigation}><Navigation size={17}/> Start walk</button>
              <div className="flex justify-between items-center">
                <button aria-expanded={isStepsExpanded} onClick={() => setIsStepsExpanded(!isStepsExpanded)}>
                  {routeResult.steps.length} steps {isStepsExpanded ? <ChevronUp size={16}/> : <ChevronDown size={16}/>}
                </button>
                <button onClick={handleStartSimulation} aria-label="Preview walk"><Play size={14}/> Preview walk</button>
              </div>
              {isStepsExpanded && (
                <ol>{routeResult.steps.map((step, idx) => (
                  <li key={idx}>{step.instruction} <span>{formatDistance(step.distanceMeters)}</span></li>
                ))}</ol>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ACTIVE NAVIGATION GUIDANCE BAR (Z-INDEX z-[1000]) */}
      {isNavigating && routeResult && (
        <div className="walk-guide absolute bottom-6 left-1/2 -translate-x-1/2 z-[1000] w-11/12 max-w-lg pointer-events-auto">
          <div
            onTouchStart={handleGuidanceTouchStart}
            onTouchEnd={handleGuidanceTouchEnd}
            onWheel={handleGuidanceWheel}
            className={`rounded-2xl shadow-2xl p-4 flex flex-col gap-2.5 text-white border transition-all touch-none select-none backdrop-blur-xl ${
              isArrived
                ? 'bg-emerald-900/95 border-emerald-500/50 shadow-emerald-900/40'
                : 'bg-slate-900/95 border-slate-700/80 shadow-black/40'
            }`}
          >
            {/* Simulation & Real-time Live Status Bar */}
            <div className="flex flex-wrap items-center justify-between pb-2 border-b border-white/10 text-xs">
              {isSimulating ? (
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-sm font-semibold text-emerald-200">Preview</span>

                  {/* Play / Pause Toggle */}
                  <button
                    onClick={() => setIsSimulationPaused(!isSimulationPaused)}
                    className="p-1 hover:bg-white/10 rounded-md transition-colors cursor-pointer"
                    title={isSimulationPaused ? 'Resume Simulation' : 'Pause Simulation'}
                  >
                    {isSimulationPaused ? <Play className="w-3.5 h-3.5 fill-white" /> : <Pause className="w-3.5 h-3.5 fill-white" />}
                  </button>

                  {/* Speed Toggle (1x -> 2x -> 4x) */}
                  <button
                    onClick={() => setSimulationSpeed(simulationSpeed === 1 ? 2 : simulationSpeed === 2 ? 4 : 1)}
                    className="px-1.5 py-0.5 hover:bg-white/10 rounded text-[11px] font-bold transition-colors cursor-pointer bg-white/10"
                    title="Change Walking Speed"
                  >
                    {simulationSpeed}x
                  </button>

                  {/* Restart Simulation */}
                  <button
                    onClick={handleStartSimulation}
                    className="p-1 hover:bg-white/10 rounded-md transition-colors cursor-pointer"
                    title="Restart simulation from start"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : isLiveTracking ? (
                <div className="flex items-center gap-1.5">
                  <span className="inline-flex items-center gap-2 text-emerald-200 text-sm font-medium">
                    <Radio className="w-3 h-3 text-emerald-400 animate-pulse" />
                    Live GPS (±{liveLocationAccuracyMeters || 8}m)
                  </span>
                </div>
              ) : (
                <span className="text-sm text-slate-200 font-semibold">
                  Manual steps
                </span>
              )}

              <div className="flex items-center gap-2">
                {/* Voice Guidance Toggle */}
                <button
                  onClick={() => {
                    const nextVal = !isVoiceGuidance;
                    setIsVoiceGuidance(nextVal);
                    setLocationToast(nextVal ? 'Voice guidance ON' : 'Voice guidance MUTED');
                    setTimeout(() => setLocationToast(null), 2000);
                  }}
                  className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                    isVoiceGuidance ? 'bg-white/20 text-white' : 'text-slate-400 hover:bg-white/10'
                  }`}
                  title={isVoiceGuidance ? 'Mute Voice Directions' : 'Enable Voice Directions'}
                >
                  {isVoiceGuidance ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                </button>

                {/* Close Button */}
                <button
                  onClick={handleStopNavigation}
                  className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 text-white font-bold text-xs flex items-center justify-center transition-colors shadow cursor-pointer"
                  title="Exit Navigation"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <span className="w-10 h-10 rounded-xl bg-blue-600/30 border border-blue-400/30 flex items-center justify-center font-bold shadow-inner flex-shrink-0">
                  {isArrived ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                  ) : (
                    <Footprints className="w-5 h-5 text-blue-400" />
                  )}
                </span>
                <div>
                  <h3 aria-live="polite" className="font-extrabold text-base leading-tight">
                    {currentInstruction}
                  </h3>
                  <p className="text-[11px] text-slate-400 font-medium mt-0.5">
                    {isArrived
                      ? 'You have reached your target destination'
                      : destLabel}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-white/10 pt-2 text-xs font-bold">
              <button
                onClick={handlePrevStep}
                disabled={activeNodeIndex === 0}
                className="px-3.5 py-1.5 bg-white/10 hover:bg-white/20 disabled:opacity-30 rounded-lg transition-colors flex items-center gap-1 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" /> Previous
              </button>

              <span className="text-slate-400 text-xs font-medium">
                {isArrived
                  ? 'Destination Reached'
                  : `Step ${activeNodeIndex + 1} / ${routeResult.steps.length}`}
              </span>

              <button
                onClick={activeNodeIndex === routeResult.steps.length - 1 ? handleStopNavigation : handleNextStep}
                className="px-4 py-1.5 bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-30 rounded-lg transition-colors font-bold shadow flex items-center gap-1 cursor-pointer"
              >
                {activeNodeIndex === routeResult.steps.length - 1 ? 'Finish' : 'Next'} <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Floating Target GPS Button, Map Type Toggle Switch & AI Assistant FAB with z-[1000] */}
      <div
        style={{ zIndex: 1000 }}
        className={`map-tools absolute right-4 md:right-6 flex flex-col gap-2 pointer-events-auto transition-all duration-300 ease-in-out ${floatingRailPosition}`}
      >
        {/* Unified Zoom In / Out Controls */}
        <div className="hidden md:flex flex-col bg-white rounded-xl shadow-xl border border-gray-200 overflow-hidden divide-y divide-gray-100">
          <button
            onClick={() => setZoomInTrigger((prev) => prev + 1)}
            className="w-11 h-10 hover:bg-gray-100 text-gray-700 flex items-center justify-center transition-colors cursor-pointer active:scale-95"
            title="Zoom In"
            aria-label="Zoom In"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
          </button>
          <button
            onClick={() => setZoomOutTrigger((prev) => prev + 1)}
            className="w-11 h-10 hover:bg-gray-100 text-gray-700 flex items-center justify-center transition-colors cursor-pointer active:scale-95"
            title="Zoom Out"
            aria-label="Zoom Out"
          >
            <Minus className="w-4 h-4 stroke-[2.5]" />
          </button>
        </div>

        <button
          onClick={handleRecenterCampus}
          className="w-10 h-10 md:w-11 md:h-11 bg-white hover:bg-gray-100 text-gray-700 rounded-xl shadow-xl border border-gray-200 flex items-center justify-center transition-all cursor-pointer active:scale-95"
          title="Recenter Map on ASTU Campus"
        >
          <Compass className="w-5 h-5 text-gray-700 hover:text-blue-600 transition-colors" />
        </button>

        <button
          onClick={() => setMapType(mapType === 'roadmap' ? 'satellite' : 'roadmap')}
          className="w-10 h-10 md:w-11 md:h-11 bg-white hover:bg-gray-100 text-gray-700 rounded-xl shadow-xl border border-gray-200 flex items-center justify-center transition-all cursor-pointer active:scale-95"
          title={`Switch to ${mapType === 'roadmap' ? 'Satellite' : 'Default Map'} View`}
        >
          <Layers className="w-5 h-5 text-blue-600" />
        </button>

        <button
          onClick={isLiveTracking ? () => stopLiveLocationTracking() : handleUseCurrentLocation}
          disabled={isLocating}
          className={`w-10 h-10 md:w-11 md:h-11 rounded-xl shadow-xl border flex items-center justify-center transition-all cursor-pointer active:scale-95 ${
            isLiveTracking
              ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-700 ring-4 ring-emerald-400/40'
              : 'bg-white hover:bg-gray-100 text-blue-600 border-gray-200'
          }`}
          title={isLiveTracking ? `Live GPS Active (±${liveLocationAccuracyMeters || 10}m) — Click to pause` : 'Start Live Real-Time GPS Tracking'}
        >
          {isLocating ? (
            <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
          ) : isLiveTracking ? (
            <LocateFixed className="w-5 h-5 animate-pulse" />
          ) : (
            <LocateFixed className="w-5 h-5" />
          )}
        </button>
      </div>

      {/* ASTU AI CAMPUS ASSISTANT MODAL / DRAWER */}
      <AIAssistantModal
        isOpen={isAIAssistantOpen}
        onClose={() => setIsAIAssistantOpen(false)}
        campusData={campusData}
        onSelectPlace={(building) => {
          setActiveInput(null);
          setSearchQuery('');
          setSelectedPlace(building);
          setRecenterTrigger((prev) => prev + 1);
        }}
        onStartDirections={(building, room, originChoice) => {
          handleOpenDirectionsToPlace(building, room, originChoice);
        }}
      />

      {/* BUILT-IN QR CODE & LOCATION SHARING MODAL */}
      {shareTarget && <CampusShareModal target={shareTarget} onClose={() => setShareTarget(null)} />}
    </div>
  );
}
