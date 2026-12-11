import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  isDistricts,
  isFleetFrame,
  isHeartbeat,
  isReceipt,
  isRoads,
  isRoute,
  isStatus,
  isTileManifest,
} from '../api'
import { db, enqueue, flushReports } from '../db'

vi.mock('react-map-gl/maplibre', () => ({
  default: ({ children }: { children?: React.ReactNode }) => <div data-testid="mock-map">{children}</div>,
  MapProvider: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Layer: () => null,
  Source: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Marker: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  NavigationControl: () => null,
  useMap: () => ({ operations: undefined }),
}))

import Dashboard from '../Dashboard'
import FieldReporterPWA from '../FieldReporterPWA'

describe('api runtime validators', () => {
  it('validates well-formed status, fleet frame, and tile manifest payloads', () => {
    expect(isHeartbeat({ type: 'heartbeat' })).toBe(true)
    expect(isHeartbeat({ type: 'other' })).toBe(false)
    expect(
      isStatus({
        revision: 1,
        geography_generation: 1,
        edges: 10,
        closed_edges: 1,
        elevated_edges: 2,
        scored_edges: 9,
        risk_alert: 0.7,
        weather_at: '2026-11-26T10:00:00Z',
        model_loaded: true,
        weather_fresh: true,
        scenario_available: true,
        hubs: { Guwahati: [91.7458, 26.1445] },
      }),
    ).toBe(true)
    expect(
      isFleetFrame({
        simulated: true,
        revision: 1,
        vehicles: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            code: 'NER-01',
            cargo: 'Medical',
            position: { lon: 91.74, lat: 26.14 },
            status: 'moving',
          },
        ],
        alerts: [],
      }),
    ).toBe(true)
    expect(
      isFleetFrame({
        simulated: false,
        revision: 1,
        vehicles: [],
        alerts: [],
      }),
    ).toBe(false)
    expect(
      isTileManifest({
        generation: 1,
        bounds: [90.9, 23.2, 94.65, 26.65],
        urls: ['/api/v1/tiles/6/48/27.pbf'],
      }),
    ).toBe(true)
    expect(
      isTileManifest({
        generation: 1,
        bounds: [90.9, 23.2, 94.65, 26.65],
        urls: ['https://evil.example/tile.pbf'],
      }),
    ).toBe(false)
    expect(
      isReceipt({
        id: '11111111-1111-4111-8111-111111111111',
        matched: true,
        verified: false,
        revision: 2,
      }),
    ).toBe(true)
    expect(isRoute(null)).toBe(false)
    expect(isRoads({ truncated: false, revision: 1, roads: { type: 'FeatureCollection', features: [] } })).toBe(true)
    expect(isDistricts([{ district_id: 'D1', district: 'Kamrup', percent: 95.5, mapped_km: 120.2 }])).toBe(true)
  })
})

describe('IndexedDB field report outbox', () => {
  beforeEach(async () => {
    await db.reports.clear()
    await db.mapPacks.clear()
    vi.stubGlobal('navigator', { ...navigator, onLine: false })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    cleanup()
  })

  it('persists offline report, retries transient 503, and marks sent on 200 receipt', async () => {
    const id = '22222222-2222-4222-8222-222222222222'
    await enqueue(
      {
        id,
        position: { lon: 91.7458, lat: 26.1445 },
        incident_type: 'landslide',
        severity: 4,
        passability: 'blocked',
        reported_at: '2026-11-26T10:00:00Z',
      },
      new Blob(['jpeg-bytes'], { type: 'image/jpeg' }),
    )
    const saved = await db.reports.get(id)
    expect(saved?.state).toBe('pending')
    expect(saved?.photo).not.toBeNull()

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: 'Transient outage' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id, matched: true, verified: false, revision: 9 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
    vi.stubGlobal('fetch', fetchMock)

    const doneFirst = await flushReports(true)
    expect(doneFirst).toBe(false)
    expect((await db.reports.get(id))?.state).toBe('pending')

    const doneSecond = await flushReports(true)
    expect(doneSecond).toBe(true)
    const synced = await db.reports.get(id)
    expect(synced?.state).toBe('sent')
    expect(synced?.matched).toBe(true)
    expect(synced?.photo).toBeNull()
  })

  it('marks 409 payload conflict as failed and allows atomic replaceId correction', async () => {
    const id1 = '33333333-3333-4333-8333-333333333333'
    const id2 = '44444444-4444-4444-8444-444444444444'
    await enqueue(
      {
        id: id1,
        position: { lon: 91.74, lat: 26.14 },
        incident_type: 'flash_flood',
        severity: 3,
        passability: 'single_lane',
        reported_at: '2026-11-26T10:00:00Z',
      },
      null,
    )
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ detail: 'Conflict' }), {
          status: 409,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    )
    await flushReports(true)
    expect((await db.reports.get(id1))?.state).toBe('failed')

    await enqueue(
      {
        id: id2,
        position: { lon: 91.74, lat: 26.14 },
        incident_type: 'flash_flood',
        severity: 4,
        passability: 'blocked',
        reported_at: '2026-11-26T10:05:00Z',
      },
      null,
      id1,
    )
    expect(await db.reports.get(id1)).toBeUndefined()
    expect((await db.reports.get(id2))?.state).toBe('pending')
  })
})

describe('Dashboard and FieldReporterPWA baseline components', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    cleanup()
  })

  it('renders Dashboard with explicit SIMULATED fleet label and corridor controls', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ detail: 'Offline in unit test' }), { status: 503 }),
      ),
    )
    class MockWS {
      close() {}
    }
    vi.stubGlobal('WebSocket', MockWS)
    render(<Dashboard />)
    expect(screen.getByText('Route options')).toBeInTheDocument()
    expect(screen.getByText('SIMULATED')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByText('Route comparison')).toBeInTheDocument())
  })

  it('renders FieldReporterPWA and rejects out-of-bounds pin coordinates', async () => {
    await db.reports.clear()
    render(<FieldReporterPWA />)
    expect(screen.getByText('Report a road incident')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Latitude'), { target: { value: '10.0' } })
    fireEvent.change(screen.getByLabelText('Longitude'), { target: { value: '75.0' } })
    fireEvent.click(screen.getByRole('button', { name: /save incident report/i }))
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(/outside|within the mapped/i),
    )
  })
})
