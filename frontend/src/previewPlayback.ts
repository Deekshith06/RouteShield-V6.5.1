import { geodesicDistanceM, type OfflineEdge } from './offlineRouter'
import type { TurnStep } from './turnByTurn'

export interface PreviewPosition {
  coordinates: [number, number]
  travelledM: number
  remainingM: number
  remainingSec: number
  edgeIndex: number
  edgeFraction: number
}

/** Sample the actual polyline by physical length, never by coordinate count. */
export function samplePolyline(coords: readonly [number, number][], fraction: number): [number, number] | null {
  if (!coords.length) return null
  const f = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0
  if (f === 0) return coords[0]
  if (f === 1) return coords[coords.length - 1]
  const lengths = coords.slice(1).map((p, i) => geodesicDistanceM(...coords[i], ...p))
  const total = lengths.reduce((a, b) => a + b, 0)
  if (!total) return coords[0]
  let target = total * f
  for (let i = 0; i < lengths.length; i++) {
    if (lengths[i] <= 0) continue
    if (target <= lengths[i]) {
      const t = target / lengths[i]
      return [coords[i][0] + (coords[i + 1][0] - coords[i][0]) * t, coords[i][1] + (coords[i + 1][1] - coords[i][1]) * t]
    }
    target -= lengths[i]
  }
  return coords[coords.length - 1]
}

/** Fractional preview cursor uses accelerated per-maneuver playback, not real GPS. */
export function samplePreview(edges: readonly OfflineEdge[], steps: readonly TurnStep[], cursor: number): PreviewPosition | null {
  if (!edges.length || !steps.length) return null
  const c = Number.isFinite(cursor) ? Math.max(0, Math.min(steps.length - 1, cursor)) : 0
  const idx = Math.floor(c)
  const step = steps[idx]
  const totalM = edges.reduce((a, e) => a + e.lengthM, 0)
  const totalSec = edges.reduce((a, e) => a + e.travelSec, 0)
  if (step.kind === 'arrive') return { coordinates: step.maneuverPoint, travelledM: totalM, remainingM: 0, remainingSec: 0, edgeIndex: edges.length - 1, edgeFraction: 1 }
  const start = Math.max(0, step.startEdgeIndex)
  const end = Math.min(edges.length - 1, step.endEdgeIndex)
  if (start > end) return null
  const group = edges.slice(start, end + 1)
  const groupSec = group.reduce((a, e) => a + e.travelSec, 0)
  const groupM = group.reduce((a, e) => a + e.lengthM, 0)
  const byTime = groupSec > 0
  let target = (c - idx) * (byTime ? groupSec : groupM)
  let travelledM = edges.slice(0, start).reduce((a, e) => a + e.lengthM, 0)
  let elapsedSec = edges.slice(0, start).reduce((a, e) => a + e.travelSec, 0)
  for (let i = start; i <= end; i++) {
    const e = edges[i]
    const weight = byTime ? e.travelSec : e.lengthM
    if (target <= weight || i === end) {
      const f = weight > 0 ? Math.max(0, Math.min(1, target / weight)) : 0
      travelledM += e.lengthM * f
      elapsedSec += e.travelSec * f
      const coordinates = samplePolyline(e.coords, f)
      return coordinates ? { coordinates, travelledM, remainingM: Math.max(0, totalM - travelledM), remainingSec: Math.max(0, totalSec - elapsedSec), edgeIndex: i, edgeFraction: f } : null
    }
    travelledM += e.lengthM
    elapsedSec += e.travelSec
    target -= weight
  }
  return null
}

/** Split one route edge by physical polyline length, retaining the shared boundary. */
export function splitEdge(edge: OfflineEdge, fraction: number): [OfflineEdge, OfflineEdge] {
  const f = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0
  const coords = edge.coords
  const total = coords.slice(1).reduce((sum,p,i) => sum + geodesicDistanceM(...coords[i],...p),0)
  const point = samplePolyline(coords,f)
  let i = 0, travelled = 0
  while (i+1 < coords.length-1 && travelled + geodesicDistanceM(...coords[i],...coords[i+1]) < total*f) {
    travelled += geodesicDistanceM(...coords[i],...coords[i+1]); i++
  }
  const left = f === 0 || !point ? [] : f === 1 ? coords : [...coords.slice(0,i+1),point]
  const right = f === 1 || !point ? [] : f === 0 ? coords : [point,...coords.slice(i+1)]
  return [{...edge,coords:left,lengthM:edge.lengthM*f,travelSec:edge.travelSec*f}, {...edge,coords:right,lengthM:edge.lengthM*(1-f),travelSec:edge.travelSec*(1-f)}]
}
export function splitJourney(edges: readonly OfflineEdge[], index: number, fraction: number): { completed: OfflineEdge[]; remaining: OfflineEdge[] } {
  const i = Math.max(0,Math.min(edges.length,Math.floor(Number.isFinite(index)?index:0)))
  if (i === edges.length) return {completed:[...edges],remaining:[]}
  const [before,after] = splitEdge(edges[i],fraction)
  return {completed:[...edges.slice(0,i),...(before.coords.length >= 2 ? [before] : [])], remaining:[...(after.coords.length >= 2 ? [after] : []),...edges.slice(i+1)]}
}

/** Weather checkpoints derive from remaining edge duration, not the original journey. */
export function remainingWeatherCheckpoints(edges: readonly OfflineEdge[], progress: {edgeIndex:number;fraction:number;arrived:boolean}|null, originLabel:string, destinationLabel:string): {label:string;lon:number;lat:number;eta_offset_sec:number}[] {
  if (!edges.length) return []
  const remaining=progress?splitJourney(edges,progress.arrived?edges.length:progress.edgeIndex,progress.fraction).remaining:[...edges]
  const last=edges[edges.length-1].coords.at(-1)
  const first=remaining[0]?.coords[0]??last
  if(!first||!last)return []
  const result=[{label:progress?'Current route position':`${originLabel} / Planned start`,lon:first[0],lat:first[1],eta_offset_sec:0}]
  for(const fraction of [.35,.7]){
    const i=Math.floor(remaining.length*fraction),point=remaining[i]?.coords[0]
    if(i>0&&point&&!result.some(p=>p.lon===point[0]&&p.lat===point[1]))result.push({label:`Upcoming corridor ${Math.round(fraction*100)}%`,lon:point[0],lat:point[1],eta_offset_sec:Math.round(remaining.slice(0,i).reduce((a,e)=>a+e.travelSec,0))})
  }
  if(remaining.length)result.push({label:destinationLabel,lon:last[0],lat:last[1],eta_offset_sec:Math.round(remaining.reduce((a,e)=>a+e.travelSec,0))})
  return result
}
