import '@testing-library/jest-dom/vitest'
import 'fake-indexeddb/auto'
import { vi } from 'vitest'

// fake-indexeddb's structuredClone strips jsdom's private Blob brand; re-wrap Blob values on FormData.set in jsdom tests.
const OriginalFormData = window.FormData
class TestFormData extends OriginalFormData {
  override set(name: string, value: string | Blob, fileName?: string): void {
    if (typeof value === 'object' && value !== null && !(value instanceof window.Blob) && 'type' in value) {
      const rewrapped = new window.Blob([], { type: (value as Blob).type || 'application/octet-stream' })
      super.set(name, rewrapped, fileName)
      return
    }
    if (fileName !== undefined && value instanceof window.Blob) {
      super.set(name, value, fileName)
    } else {
      super.set(name, value as string)
    }
  }
}
vi.stubGlobal('FormData', TestFormData)

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
})
