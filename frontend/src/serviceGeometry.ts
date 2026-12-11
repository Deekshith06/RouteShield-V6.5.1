import { pointToSegmentDistanceM } from './turnByTurn'
import { geodesicDistanceM, type OfflineEdge } from './offlineRouter'

type Point = [number, number]
export interface CorridorSegment { a: Point; b: Point; west: number; east: number; south: number; north: number }
/** Index the complete represented route, not every fourth edge. Bounding boxes prune remote candidates. */
export function buildCorridorSegments(edges: readonly OfflineEdge[], radiusM = 8000): CorridorSegment[] {
  const out: CorridorSegment[] = []
  for (const edge of edges) {
    for (let i=1;i<edge.coords.length;i++) {
      const a=edge.coords[i-1], b=edge.coords[i]
      const latPad=radiusM/110000
      const lonPad=latPad/Math.max(.01,Math.cos(Math.min(89.9,Math.max(Math.abs(a[1]),Math.abs(b[1]))+latPad)*Math.PI/180))
      out.push({a,b,west:Math.min(a[0],b[0])-lonPad,east:Math.max(a[0],b[0])+lonPad,south:Math.min(a[1],b[1])-latPad,north:Math.max(a[1],b[1])+latPad})
    }
  }
  return out
}
export function isNearCorridor(point: Point, segments: readonly CorridorSegment[], radiusM=8000): boolean {
  return segments.some(s=>point[0]>=s.west&&point[0]<=s.east&&point[1]>=s.south&&point[1]<=s.north&&pointToSegmentDistanceM(point,s.a,s.b).distanceM<=radiusM)
}

/** Precompute physical segment fractions once for an ahead-overlay scan. */
export interface ProjectionSegment extends CorridorSegment {edgeIndex:number; startFraction:number; endFraction:number}
export function buildRouteProjectionIndex(edges: readonly OfflineEdge[], radiusM=8000): ProjectionSegment[] {
  const out: ProjectionSegment[]=[]
  edges.forEach((edge,edgeIndex)=>{
    const segments=buildCorridorSegments([edge],radiusM)
    const lengths=segments.map(s=>geodesicDistanceM(...s.a,...s.b))
    const total=lengths.reduce((a,b)=>a+b,0)
    let prefix=0
    segments.forEach((s,i)=>{
      if (lengths[i]>0 && total>0) out.push({...s,edgeIndex,startFraction:prefix/total,endFraction:(prefix+lengths[i])/total})
      prefix+=lengths[i]
    })
  })
  return out
}
/** Nearest projection on the complete route must lie ahead. Ambiguous loops are excluded.
 * This is a geographic overlay, not road-access verification. */
export function isAheadOnRoute(point: Point, segments: readonly ProjectionSegment[], edgeIndex: number, edgeFraction: number, radiusM=8000): boolean {
  let before=Infinity, after=Infinity
  for (const s of segments) {
    if (point[0]<s.west||point[0]>s.east||point[1]<s.south||point[1]>s.north) continue
    const hit=pointToSegmentDistanceM(point,s.a,s.b)
    const fraction=s.startFraction+(s.endFraction-s.startFraction)*hit.t
    if (s.edgeIndex>edgeIndex || (s.edgeIndex===edgeIndex && fraction>=edgeFraction)) after=Math.min(after,hit.distanceM)
    else before=Math.min(before,hit.distanceM)
  }
  return after<=radiusM && after+5<before
}

/** Geographic offset from represented polyline, not road travel distance. */
export function distanceFromRouteM(point: Point, edges: readonly OfflineEdge[]): number {
  let nearest = Infinity;
  for (const edge of edges) for (let i=1;i<edge.coords.length;i++) nearest=Math.min(nearest,pointToSegmentDistanceM(point,edge.coords[i-1],edge.coords[i]).distanceM);
  return nearest;
}
