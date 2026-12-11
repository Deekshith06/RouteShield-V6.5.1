import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.mock('react-map-gl/maplibre', () => ({
  default: ({ children }: { children?: React.ReactNode }) => <div data-testid="mock-map">{children}</div>,
  MapProvider: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Layer: () => null,
  Source: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Marker: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  NavigationControl: () => null,
  useMap: () => ({ operations: undefined }),
}))

import Dashboard from './Dashboard'

describe('V4 Complete UI Reconstruction Workflows', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/')
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    cleanup()
  })

  function stubOfflineApi() {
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
  }

  it('renders horizontal desktop navigation without the rejected 240px left sidebar', async () => {
    stubOfflineApi()
    render(<Dashboard />)
    const primaryNav = screen.getByRole('navigation', { name: 'Primary navigation' })
    expect(primaryNav).toBeInTheDocument()
    for (const label of ['Explore', 'Directions', 'Offline maps', 'Tracking', 'Reports', 'Operations', 'Settings']) {
      expect(primaryNav).toHaveTextContent(label)
    }
    // Rejected sidebar collapse button must not exist
    expect(screen.queryByRole('button', { name: /collapse sidebar/i })).not.toBeInTheDocument()
    // Mobile 5-tab bar present with expected tabs
    const mobileNav = screen.getByRole('navigation', { name: 'Mobile navigation' })
    for (const label of ['Map', 'Offline', 'Track', 'Report', 'More']) {
      expect(mobileNav).toHaveTextContent(label)
    }
  })

  it('navigates across Offline map library, Satellite status, Operations workbench, and Settings cleanly', async () => {
    stubOfflineApi()
    render(<Dashboard />)

    fireEvent.click(screen.getByRole('button', { name: 'Offline maps' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Download all Northeast maps' })).toBeInTheDocument())
    expect(screen.getByRole('img', { name: /Northeast India state coverage selector/i })).toBeInTheDocument()

    // Open Download All confirmation dialog
    fireEvent.click(screen.getByRole('button', { name: 'Download all Northeast maps' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Close confirmation' }))

    // Switch to Tracking -> Satellite status
    fireEvent.click(screen.getByRole('button', { name: 'Tracking' }))
    await waitFor(() => expect(screen.getByText(/My location & track recorder/i)).toBeInTheDocument())
    fireEvent.click(screen.getByRole('tab', { name: 'Satellite status' }))
    expect(screen.getByText(/Browser only \(raw GNSS unavailable\)/i)).toBeInTheDocument()

    // Switch to Operations workbench
    fireEvent.click(screen.getByRole('button', { name: 'Operations' }))
    await waitFor(() => expect(screen.getByText('Operations workbench')).toBeInTheDocument())
    expect(screen.getByText('Network telemetry summary')).toBeInTheDocument()

    // Switch to Settings ledger
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Settings' })).toBeInTheDocument())
    expect(screen.getByText(/DPDP Act 2023/i)).toBeInTheDocument()
  })

  it('supports mobile bottom sheet expand, collapse, and dismiss interactions', async () => {
    stubOfflineApi()
    render(<Dashboard />)
    const expandBtn = screen.getByRole('button', { name: /Expand route sheet/i })
    fireEvent.click(expandBtn)
    expect(screen.getByRole('button', { name: /Collapse route sheet/i })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Dismiss route sheet/i }))
    expect(screen.queryByRole('button', { name: /Dismiss route sheet/i })).not.toBeInTheDocument()
  })
})
