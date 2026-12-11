import { useEffect, useState } from 'react'
import { isFleetFrame, isHeartbeat, type FleetFrame } from './api'

const FRAME_TIMEOUT_MS = 20_000

export function useTelematics() {
  const [frame, setFrame] = useState<FleetFrame | null>(null)
  const [status, setStatus] = useState<'connecting' | 'live' | 'reconnecting'>('connecting')
  useEffect(() => {
    let stopped = false
    let active: WebSocket | null = null
    let timer = 0
    let delay = 500
    let lastFrameAt = performance.now()
    const disconnect = (socket: WebSocket) => {
      if (active !== socket || stopped) return
      active = null
      setFrame(null)
      setStatus('reconnecting')
      socket.close()
      timer = window.setTimeout(connect, delay)
      delay = Math.min(delay * 2, 12_000)
    }
    function connect() {
      if (stopped) return
      const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
      const socket = new WebSocket(`${protocol}//${location.host}/ws/telematics`)
      active = socket
      lastFrameAt = performance.now()
      socket.onmessage = (event: MessageEvent<string>) => {
        if (stopped || active !== socket) return
        try {
          const data: unknown = JSON.parse(event.data)
          if (isHeartbeat(data)) return
          if (!isFleetFrame(data)) throw new Error('Invalid fleet frame')
          lastFrameAt = performance.now()
          delay = 500
          setFrame(data)
          setStatus('live')
        } catch { disconnect(socket) }
      }
      socket.onerror = () => disconnect(socket)
      socket.onclose = () => disconnect(socket)
    }
    connect()
    const watchdog = window.setInterval(() => {
      if (active && performance.now() - lastFrameAt >= FRAME_TIMEOUT_MS) disconnect(active)
    }, 1000)
    return () => {
      stopped = true
      clearInterval(watchdog)
      clearTimeout(timer)
      active?.close()
    }
  }, [])
  return { frame, status }
}
