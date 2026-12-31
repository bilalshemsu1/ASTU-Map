import { PathNode, RouteResult, LatLng, CampusData } from '../types/map';
import { calculateHaversineDistance, findShortestPath, isGenericLabel, RoutingOptions } from './graph';

export function calculateWalkingRoute(
  start: LatLng,
  target: LatLng,
  startNodeId: string,
  targetNodeId: string,
  campusData: CampusData,
  options?: RoutingOptions
): RouteResult | null {
  // Helper to find closest node to a given coordinate
  const findClosestNode = (coord: LatLng, filterRoadOnly = false): PathNode => {
    let closestNode = campusData.nodes[0];
    let minDist = Infinity;
    campusData.nodes.forEach((n) => {
      if (filterRoadOnly && !n.id.startsWith('r_')) return;
      const d = calculateHaversineDistance(coord, n);
      if (d < minDist) {
        minDist = d;
        closestNode = n;
      }
    });
    return closestNode;
  };

  // Determine starting graph node: use explicit node if valid, or snap to nearest connected road/walkway node
  const actualStartNode =
    (startNodeId && campusData.nodes.find((n) => n.id === startNodeId)) ||
    findClosestNode(start, true);

  // Determine target graph node: use explicit building entrance node if valid, or snap to nearest road node
  const actualTargetNode =
    (targetNodeId && campusData.nodes.find((n) => n.id === targetNodeId)) ||
    findClosestNode(target, false);

  // 1. Primary ASTU Internal Campus Graph Route via Dijkstra
  const localResult = findShortestPath(actualStartNode.id, actualTargetNode.id, campusData, options);

  // 3. Connect User Start & Target to the Road Network
  if (localResult && localResult.path.length > 0) {
    const startRoadNode = localResult.path[0];
    const distToStartRoad = calculateHaversineDistance(start, startRoadNode);

    // Prepend user origin point if separated from the first road node (> 6m)
    if (distToStartRoad > 6) {
      localResult.path.unshift({
        id: 'user_start',
        lat: start.lat,
        lng: start.lng,
        label: 'Start Position',
      });
      localResult.totalDistanceMeters += Math.round(distToStartRoad);
      const startRoadLabel = !isGenericLabel(startRoadNode.label)
        ? startRoadNode.label
        : 'campus walkway';
      localResult.steps.unshift({
        instruction: `Walk ${Math.round(distToStartRoad)}m to join campus path (${startRoadLabel})`,
        distanceMeters: Math.round(distToStartRoad),
        fromNode: { id: 'user_start', lat: start.lat, lng: start.lng },
        toNode: startRoadNode,
      });
    }

    // Append target destination point if separated from the last road/entrance node (> 6m)
    const endRoadNode = localResult.path[localResult.path.length - 1];
    const distToEndRoad = calculateHaversineDistance(target, endRoadNode);

    if (distToEndRoad > 6) {
      const targetBuilding = campusData.buildings.find(
        (b) => b.entranceNodeId === targetNodeId || b.id === targetNodeId
      );
      const destLabel = targetBuilding?.name || (!isGenericLabel(endRoadNode.label) ? endRoadNode.label : 'destination');

      // If the preceding last step said "Arrive at ...", adjust it to continue straight so there isn't a duplicate arrival
      if (localResult.steps.length > 0) {
        const prevStep = localResult.steps[localResult.steps.length - 1];
        if (prevStep.instruction.startsWith('Arrive at')) {
          prevStep.instruction = `Continue straight for ${prevStep.distanceMeters}m`;
        }
      }

      localResult.path.push({
        id: 'user_target',
        lat: target.lat,
        lng: target.lng,
        label: destLabel,
      });
      localResult.totalDistanceMeters += Math.round(distToEndRoad);
      localResult.steps.push({
        instruction: `Arrive at ${destLabel}`,
        distanceMeters: Math.round(distToEndRoad),
        fromNode: endRoadNode,
        toNode: { id: 'user_target', lat: target.lat, lng: target.lng },
      });
    }

    localResult.estimatedTimeMinutes = Math.max(1, Math.ceil(localResult.totalDistanceMeters / 80));
    return localResult;
  }

  // Never draw a walking route across disconnected paths.
  return null;
}

export async function fetchRealWalkingRoute(...args: Parameters<typeof calculateWalkingRoute>) {
  return calculateWalkingRoute(...args);
}
