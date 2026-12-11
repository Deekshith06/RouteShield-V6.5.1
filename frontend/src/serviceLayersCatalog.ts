import type { EssentialPlaceRecord } from './landmarkNavigation'

export type ServiceLayerKey =
  | 'hospital'
  | 'clinic'
  | 'pharmacy'
  | 'fuel'
  | 'charging_station'
  | 'telephone'
  | 'emergency_phone'
  | 'police'
  | 'fire_station'
  | 'ambulance_station'
  | 'restaurant'
  | 'hotel'
  | 'car_repair'
  | 'tyres'
  | 'toilets'
  | 'drinking_water'
  | 'rest_area'
  | 'traffic_signals'

export type ServiceLayerScope = 'along_route' | 'ahead' | 'near_destination' | 'nearby' | 'viewport'

export interface ServiceLayerSpec {
  key: ServiceLayerKey
  label: string
  shortLabel: string
  quickGroup: 'hospitals' | 'fuel' | 'emergency' | 'phone' | 'food' | 'stay' | 'repair' | 'more'
  markerColor: string
  matchPlace?: (p: EssentialPlaceRecord) => boolean
  matchJunction?: boolean
}

export const SERVICE_LAYER_CATALOG: ReadonlyArray<ServiceLayerSpec> = [
  { key: 'hospital', label: 'Hospitals', shortLabel: 'Hospitals', quickGroup: 'hospitals', markerColor: '#DC2626', matchPlace: (p) => p.subcategory === 'hospital' },
  { key: 'clinic', label: 'Clinics', shortLabel: 'Clinics', quickGroup: 'more', markerColor: '#E11D48', matchPlace: (p) => p.subcategory === 'clinic' || p.subcategory === 'doctors' },
  { key: 'pharmacy', label: 'Pharmacies', shortLabel: 'Pharmacy', quickGroup: 'more', markerColor: '#DB2777', matchPlace: (p) => p.subcategory === 'pharmacy' },
  { key: 'fuel', label: 'Petrol & diesel stations', shortLabel: 'Fuel', quickGroup: 'fuel', markerColor: '#0284C7', matchPlace: (p) => p.subcategory === 'fuel' },
  { key: 'charging_station', label: 'EV charging stations', shortLabel: 'EV', quickGroup: 'more', markerColor: '#0EA5E9', matchPlace: (p) => p.subcategory === 'charging_station' },
  { key: 'telephone', label: 'Public telephones', shortLabel: 'Phone', quickGroup: 'phone', markerColor: '#7C3AED', matchPlace: (p) => p.subcategory === 'telephone' },
  { key: 'emergency_phone', label: 'Emergency telephones', shortLabel: 'SOS Phone', quickGroup: 'phone', markerColor: '#9333EA', matchPlace: (p) => p.subcategory === 'emergency_phone' },
  { key: 'police', label: 'Police stations', shortLabel: 'Police', quickGroup: 'emergency', markerColor: '#B91C1C', matchPlace: (p) => p.subcategory === 'police' },
  { key: 'fire_station', label: 'Fire stations', shortLabel: 'Fire', quickGroup: 'emergency', markerColor: '#EA580C', matchPlace: (p) => p.subcategory === 'fire_station' },
  { key: 'ambulance_station', label: 'Ambulance & rescue', shortLabel: 'Ambulance', quickGroup: 'emergency', markerColor: '#EF4444', matchPlace: (p) => p.subcategory === 'ambulance_station' },
  { key: 'restaurant', label: 'Restaurants & food', shortLabel: 'Food', quickGroup: 'food', markerColor: '#0D9488', matchPlace: (p) => p.subcategory === 'restaurant' || p.subcategory === 'cafe' || p.subcategory === 'fast_food' },
  { key: 'hotel', label: 'Hotels & accommodation', shortLabel: 'Stay', quickGroup: 'stay', markerColor: '#0F766E', matchPlace: (p) => p.subcategory === 'hotel' || p.subcategory === 'guest_house' || p.subcategory === 'hostel' || p.subcategory === 'motel' || p.subcategory === 'camp_site' },
  { key: 'car_repair', label: 'Vehicle repair shops', shortLabel: 'Repair', quickGroup: 'repair', markerColor: '#2563EB', matchPlace: (p) => p.subcategory === 'car_repair' || p.subcategory === 'motorcycle_repair' },
  { key: 'tyres', label: 'Tyre repair shops', shortLabel: 'Tyres', quickGroup: 'repair', markerColor: '#1D4ED8', matchPlace: (p) => p.subcategory === 'tyres' },
  { key: 'toilets', label: 'Public toilets', shortLabel: 'Toilets', quickGroup: 'more', markerColor: '#475569', matchPlace: (p) => p.subcategory === 'toilets' },
  { key: 'drinking_water', label: 'Drinking water', shortLabel: 'Water', quickGroup: 'more', markerColor: '#0891B2', matchPlace: (p) => p.subcategory === 'drinking_water' },
  { key: 'rest_area', label: 'Rest areas', shortLabel: 'Rest area', quickGroup: 'more', markerColor: '#64748B', matchPlace: (p) => p.subcategory === 'rest_area' },
  { key: 'traffic_signals', label: 'Traffic signals & stops', shortLabel: 'Signals', quickGroup: 'more', markerColor: '#F59E0B', matchJunction: true },
]

export const SERVICE_LAYER_KEYS: ReadonlyArray<ServiceLayerKey> = SERVICE_LAYER_CATALOG.map((c) => c.key)

export const DEFAULT_SERVICE_LAYERS: Record<ServiceLayerKey, boolean> = Object.fromEntries(
  SERVICE_LAYER_CATALOG.map((c) => [c.key, false]),
) as Record<ServiceLayerKey, boolean>

export const QUICK_SERVICE_GROUPS: ReadonlyArray<{
  id: 'hospitals' | 'fuel' | 'emergency' | 'phone' | 'food' | 'stay' | 'repair'
  label: string
  keys: ServiceLayerKey[]
}> = [
  { id: 'hospitals', label: 'Hospitals', keys: ['hospital'] },
  { id: 'fuel', label: 'Fuel', keys: ['fuel'] },
  { id: 'emergency', label: 'Emergency', keys: ['police', 'fire_station', 'ambulance_station'] },
  { id: 'phone', label: 'Phone', keys: ['telephone', 'emergency_phone'] },
  { id: 'food', label: 'Food', keys: ['restaurant'] },
  { id: 'stay', label: 'Stay', keys: ['hotel'] },
  { id: 'repair', label: 'Repair', keys: ['car_repair', 'tyres'] },
]

export function matchPlaceToServiceLayer(p: EssentialPlaceRecord): ServiceLayerSpec | undefined {
  return SERVICE_LAYER_CATALOG.find((c) => c.matchPlace?.(p))
}
