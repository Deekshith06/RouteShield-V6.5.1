import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  ArrowLeft,
  Camera,
  Check,
  CloudUpload,
  Crosshair,
  Download,
  LocateFixed,
  MapPin,
  TriangleAlert,
  Wifi,
  WifiOff,
} from 'lucide-react'
import { useLiveQuery } from 'dexie-react-hooks'
import Map, { Marker, NavigationControl } from 'react-map-gl/maplibre'
import {
  bounds,
  loginOperator,
  logoutOperator,
  type Hazard,
  type LocationSource,
  type Passability,
} from './api'
import {
  clearAuthSession,
  getAuthSession,
  onAuthSessionChange,
  setAuthSession,
  type OperatorSession,
} from './authSession'
import {
  checkTiles,
  clearSentReports,
  db,
  downloadTiles,
  enqueue,
  flushReports,
  getBrowserOfflineCapabilities,
  type MapPack,
} from './db'
import { corridorStyle } from './MapCanvas'
import { useTheme } from './theme/ThemeProvider'
import { Button, MapBoundary, StatusTag } from './ui'

const hazards: Record<Hazard, string> = {
  landslide: 'Landslide',
  road_washout: 'Road or bridge washout',
  flash_flood: 'Flash flood',
  road_subsidence: 'Road subsidence',
  pothole: 'Major pothole / surface failure',
  blockage: 'Debris / fallen tree blockage',
}

const passabilities: Record<Passability, string> = {
  blocked: 'Completely blocked',
  single_lane: 'Single lane only',
  passable: 'Passable with caution',
}

const formPoint = (lon: string, lat: string) =>
  lon.trim() && lat.trim() && Number.isFinite(Number(lon)) && Number.isFinite(Number(lat))
    ? { lon: Number(lon), lat: Number(lat) }
    : null

async function compressPhoto(file: File): Promise<Blob> {
  if (file.size > 30_000_000) throw new Error('Choose an image smaller than 30 MB.')
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 1200 / Math.max(image.naturalWidth, image.naturalHeight))
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Photo processing is unavailable on this device.')
    context.fillStyle = 'white'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    for (const quality of [0.82, 0.65, 0.46]) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
      if (blob && blob.size <= 900_000) return blob
    }
    throw new Error('The photograph could not be compressed below 900 KB.')
  } finally {
    URL.revokeObjectURL(url)
  }
}

export default function FieldReporterPWA({ embedded = false }: { embedded?: boolean }) {
  const { resolvedTheme } = useTheme()
  const [online, setOnline] = useState(navigator.onLine)
  const [lon, setLon] = useState('')
  const [lat, setLat] = useState('')
  const [accuracy, setAccuracy] = useState<number | null>(null)
  const [locationSource, setLocationSource] = useState<LocationSource>('manual')
  const [positionTimestamp, setPositionTimestamp] = useState<string | null>(null)
  const [hazard, setHazard] = useState<Hazard>('landslide')
  const [severity, setSeverity] = useState(3)
  const [passability, setPassability] = useState<Passability>('blocked')
  const [description, setDescription] = useState('')
  const [reporterName, setReporterName] = useState('field-operator')
  const [photo, setPhoto] = useState<Blob | null>(null)
  const [photoName, setPhotoName] = useState('')
  const [photoBusy, setPhotoBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [pack, setPack] = useState<MapPack>()
  const mapReady = Boolean(pack)
  const fieldBounds = pack?.bounds ?? bounds
  const fieldStyle = useMemo(() => corridorStyle(fieldBounds, resolvedTheme), [fieldBounds, resolvedTheme])
  const fileInput = useRef<HTMLInputElement>(null)
  const locationRequest = useRef(0)
  const savingRequest = useRef(false)
  const mapRequest = useRef(0)
  const [download, setDownload] = useState<{ done: number; total: number } | null>(null)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [locating, setLocating] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const [session, setSession] = useState<OperatorSession | null>(() => getAuthSession())
  const [loginUser, setLoginUser] = useState('')
  const [loginPass, setLoginPass] = useState('')
  const [loginError, setLoginError] = useState('')
  const browserCaps = useMemo(() => getBrowserOfflineCapabilities(), [])

  const allRecords = useLiveQuery(() => db.reports.orderBy('createdAt').reverse().toArray(), [], [])
  const records = useMemo(
    () => allRecords.filter((r) => !r.ownerUsername || r.ownerUsername === session?.username),
    [allRecords, session?.username],
  )
  const pending = records.filter((report) => report.state === 'pending').length
  const current = formPoint(lon, lat)

  useEffect(() => onAuthSessionChange(() => setSession(getAuthSession())), [])

  async function handleOperatorLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setLoginError('')
    try {
      const signedIn = await loginOperator(loginUser.trim(), loginPass)
      setAuthSession(signedIn)
      setSession(signedIn)
      setLoginPass('')
      setReporterName(signedIn.username)
      if (navigator.onLine) {
        await flushReports(true).catch(() => false)
      }
    } catch {
      setLoginError('Invalid operator credentials or suspended account.')
    }
  }

  async function handleOperatorLogout() {
    clearAuthSession()
    setSession(null)
    setNotice('Signed out locally. Unsynced drafts remain saved on this device for your next sign-in.')
    if (session) await logoutOperator(session.access_token)
  }

  useEffect(() => {
    const connection = () => setOnline(navigator.onLine)
    window.addEventListener('online', connection)
    window.addEventListener('offline', connection)
    let mounted = true
    const request = mapRequest.current
    void checkTiles()
      .then((found) => {
        if (mounted && request === mapRequest.current) setPack(found)
      })
      .catch(() => {
        if (mounted && request === mapRequest.current) setPack(undefined)
      })
    return () => {
      mounted = false
      window.removeEventListener('online', connection)
      window.removeEventListener('offline', connection)
    }
  }, [])

  const gps = useCallback(() => {
    setError('')
    if (!navigator.geolocation) {
      setError('Location unavailable. Tap the map or enter coordinates.')
      return
    }
    const request = ++locationRequest.current
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (request !== locationRequest.current) return
        setLon(position.coords.longitude.toFixed(6))
        setLat(position.coords.latitude.toFixed(6))
        setAccuracy(Math.round(position.coords.accuracy))
        setLocationSource('browser_geolocation')
        setPositionTimestamp(new Date(position.timestamp || Date.now()).toISOString())
        setLocating(false)
      },
      () => {
        if (request !== locationRequest.current) return
        setError('Could not read GPS fix. Tap the map to place a pin or enter coordinates.')
        setLocating(false)
      },
      { enableHighAccuracy: true, maximumAge: 15_000, timeout: 12_000 },
    )
  }, [])

  useEffect(() => {
    const request = locationRequest.current
    let mounted = true
    void navigator.permissions
      ?.query({ name: 'geolocation' })
      .then((permission) => {
        if (mounted && request === locationRequest.current && permission.state === 'granted') gps()
      })
      .catch(() => {})
    return () => {
      mounted = false
      ++locationRequest.current
    }
  }, [gps])

  const manualPoint = (nextLon: string, nextLat: string) => {
    ++locationRequest.current
    setLocating(false)
    setLon(nextLon)
    setLat(nextLat)
    setAccuracy(null)
    setLocationSource('manual')
    setPositionTimestamp(new Date().toISOString())
  }

  const clearPhoto = () => {
    setPhoto(null)
    setPhotoName('')
    if (fileInput.current) fileInput.current.value = ''
  }

  async function cacheMap() {
    ++mapRequest.current
    setError('')
    setDownload({ done: 0, total: 0 })
    try {
      setPack(await downloadTiles((done, total) => setDownload({ done, total })))
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Offline map could not be saved.')
      await checkTiles().then(setPack).catch(() => {})
    } finally {
      setDownload(null)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (savingRequest.current || photoBusy) return
    setError('')
    setNotice('')
    if (
      !current ||
      current.lon < fieldBounds[0] ||
      current.lon > fieldBounds[2] ||
      current.lat < fieldBounds[1] ||
      current.lat > fieldBounds[3]
    ) {
      setError('Place a pin within the mapped North Eastern Region corridor area.')
      return
    }
    savingRequest.current = true
    setSaving(true)
    try {
      await enqueue(
        {
          id: crypto.randomUUID(),
          position: current,
          incident_type: hazard,
          severity,
          passability,
          reported_at: new Date().toISOString(),
          location_source: locationSource,
          position_accuracy_m: accuracy,
          position_timestamp: positionTimestamp,
          description: description.trim(),
          reporter_name: reporterName.trim() || 'field-operator',
        },
        photo,
        editId ?? undefined,
      )
      clearPhoto()
      setEditId(null)
      setDescription('')
      setNotice('Saved offline on this device. Outbox syncs when online and signed in.')
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The device could not save this report.')
    } finally {
      savingRequest.current = false
      setSaving(false)
    }
  }

  async function retry() {
    setRetrying(true)
    setError('')
    try {
      if (!(await flushReports(true))) {
        setError('Reports remain queued; verify connection and operator sign-in.')
      }
    } catch {
      setError('Outbox temporarily unavailable.')
    } finally {
      setRetrying(false)
    }
  }

  const content = (
    <div className="flex flex-col min-h-full">
      {/* Top Reporting Header & Account-Scoped Sync Strip */}
      <div className="border-b border-[var(--border)] bg-[var(--surface)] px-4 py-4 md:px-6">
        <div className="mx-auto max-w-7xl space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-[22px] font-semibold tracking-tight">Report a road incident</h1>
              <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
                Submit hazards when stopped safely. Drafts queue locally until online and signed in.
              </p>
            </div>
            <StatusTag tone={online ? 'safe' : 'warning'}>
              {online ? <Wifi size={14} strokeWidth={1.5} /> : <WifiOff size={14} strokeWidth={1.5} />}
              {online ? 'Online' : 'Offline'}
            </StatusTag>
          </div>

          <div className="border-t border-[var(--border)] pt-3">
            {session ? (
              <div className="flex flex-wrap items-center justify-between gap-3 text-[13px]">
                <StatusTag tone="safe">
                  Signed in: <strong>{session.username}</strong> ({session.role})
                </StatusTag>
                <Button type="button" variant="outline" className="min-h-8 text-[12px]" onClick={() => void handleOperatorLogout()}>
                  Sign out
                </Button>
              </div>
            ) : (
              <form onSubmit={(e) => void handleOperatorLogin(e)} className="flex flex-wrap items-end gap-2.5">
                <label className="text-[12px] font-medium text-[var(--text-secondary)]">
                  Operator ID
                  <input
                    type="text"
                    placeholder="e.g. field"
                    value={loginUser}
                    onChange={(e) => setLoginUser(e.target.value)}
                    className="mt-1 block h-9 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 text-[13px] text-[var(--text-primary)]"
                  />
                </label>
                <label className="text-[12px] font-medium text-[var(--text-secondary)]">
                  Password
                  <input
                    type="password"
                    value={loginPass}
                    onChange={(e) => setLoginPass(e.target.value)}
                    className="mt-1 block h-9 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 text-[13px] text-[var(--text-primary)]"
                  />
                </label>
                <Button type="submit" variant="primary" className="h-9">
                  Sign in to sync reports
                </Button>
                {loginError && (
                  <span role="alert" className="text-[12px] text-[var(--status-danger)]">
                    {loginError}
                  </span>
                )}
              </form>
            )}
            <p className="mt-2 text-[12px] text-[var(--text-secondary)]">
              DPDP Act 2023 Notice: Reports remain scoped to the signed-in account and are never lost if a session expires.
              {!browserCaps.backgroundSync && ' Background Sync unsupported here; foreground outbox retries automatically when online.'}
            </p>
          </div>
        </div>
      </div>

      {/* Main Split Guided Form (Left) + Outbox Queue (Right) */}
      <div className="mx-auto grid w-full max-w-7xl flex-1 grid-cols-1 lg:grid-cols-12">
        <form onSubmit={(e) => void submit(e)} className="lg:col-span-8 bg-[var(--surface)] border-b lg:border-b-0 lg:border-r border-[var(--border)] divide-y divide-[var(--border)]">
          {/* Step 1 & 3: Select Incident, Severity & Passability */}
          <section className="p-4 md:p-6 space-y-4">
            <div className="flex items-center gap-2 text-[15px] font-semibold">
              <TriangleAlert size={16} strokeWidth={1.5} className="text-[var(--primary)]" />
              <span>1. Incident type, severity &amp; passability</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="text-[12px] font-medium text-[var(--text-secondary)]">
                Incident type
                <select
                  value={hazard}
                  onChange={(e) => setHazard(e.target.value as Hazard)}
                  className="mt-1 h-10 w-full rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 text-[13px] text-[var(--text-primary)]"
                >
                  {Object.entries(hazards).map(([key, name]) => (
                    <option key={key} value={key}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-[12px] font-medium text-[var(--text-secondary)]">
                Road passability
                <select
                  value={passability}
                  onChange={(e) => setPassability(e.target.value as Passability)}
                  className="mt-1 h-10 w-full rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 text-[13px] text-[var(--text-primary)]"
                >
                  {Object.entries(passabilities).map(([key, name]) => (
                    <option key={key} value={key}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <fieldset>
              <legend className="text-[12px] font-medium text-[var(--text-secondary)] mb-1.5">Severity (1 to 5)</legend>
              <div className="grid grid-cols-5 gap-2">
                {[1, 2, 3, 4, 5].map((level) => (
                  <Button
                    key={level}
                    type="button"
                    variant={severity === level ? 'primary' : 'outline'}
                    aria-pressed={severity === level}
                    aria-label={`Severity ${level}`}
                    className="min-h-10"
                    onClick={() => setSeverity(level)}
                  >
                    {level}
                  </Button>
                ))}
              </div>
            </fieldset>
          </section>

          {/* Step 2: Confirm Location */}
          <section className="p-4 md:p-6 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[15px] font-semibold">
                <MapPin size={16} strokeWidth={1.5} className="text-[var(--location-selected)]" />
                <span>2. Confirm location</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" onClick={gps} disabled={locating} className="min-h-9 text-[12px]">
                  <LocateFixed size={14} strokeWidth={1.5} /> {locating ? 'Locating' : 'Use GPS'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!online || download !== null}
                  onClick={() => void cacheMap()}
                  className="min-h-9 text-[12px]"
                >
                  <Download size={14} strokeWidth={1.5} />{' '}
                  {download ? `${download.done}/${download.total || '...'}` : mapReady ? 'Refresh offline map' : 'Download map'}
                </Button>
              </div>
            </div>

            <div className="relative h-56 overflow-hidden rounded-md border border-[var(--border)]">
              <MapBoundary
                fallback={<p className="p-4 text-[13px] text-[var(--text-secondary)]">Use GPS or enter coordinates below.</p>}
              >
                <Map
                  reuseMaps
                  initialViewState={{ longitude: 92.56, latitude: 25.05, zoom: 6.2 }}
                  mapStyle={fieldStyle}
                  minZoom={5}
                  maxZoom={15}
                  canvasContextAttributes={{ preserveDrawingBuffer: true, antialias: true }}
                  onClick={(event) => manualPoint(event.lngLat.lng.toFixed(6), event.lngLat.lat.toFixed(6))}
                >
                  <NavigationControl position="bottom-right" showCompass={false} />
                  {current && Math.abs(current.lon) <= 180 && Math.abs(current.lat) <= 90 && (
                    <Marker longitude={current.lon} latitude={current.lat} anchor="bottom">
                      <MapPin size={28} className="text-[var(--location-selected)]" />
                    </Marker>
                  )}
                </Map>
                <span className="pointer-events-none absolute left-2 top-2 inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface-translucent)] px-2 py-1 text-[11px] font-medium">
                  <Crosshair size={12} /> Tap map to place pin
                </span>
              </MapBoundary>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="text-[12px] font-medium text-[var(--text-secondary)]">
                Latitude
                <input
                  inputMode="decimal"
                  type="number"
                  step="any"
                  value={lat}
                  onChange={(e) => manualPoint(lon, e.target.value)}
                  className="mt-1 h-10 w-full rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 font-mono text-[13px] tabular-nums text-[var(--text-primary)]"
                />
              </label>
              <label className="text-[12px] font-medium text-[var(--text-secondary)]">
                Longitude
                <input
                  inputMode="decimal"
                  type="number"
                  step="any"
                  value={lon}
                  onChange={(e) => manualPoint(e.target.value, lat)}
                  className="mt-1 h-10 w-full rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 font-mono text-[13px] tabular-nums text-[var(--text-primary)]"
                />
              </label>
            </div>
            <p className="text-[12px] text-[var(--text-secondary)]">
              {mapReady ? 'Corridor tiles cached locally' : 'Enter coordinates or tap map'}
              {accuracy !== null ? ` (GPS accuracy ±${accuracy} m)` : ''}
            </p>
          </section>

          {/* Step 4 & 5: Optional Evidence + Save */}
          <section className="p-4 md:p-6 space-y-4">
            <h2 className="text-[15px] font-semibold">3. Optional photograph &amp; notes</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="text-[12px] font-medium text-[var(--text-secondary)]">
                Field notes / landmark
                <textarea
                  rows={2}
                  maxLength={400}
                  placeholder="e.g., km 14 culvert washed out near steep cut"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-2 text-[13px] text-[var(--text-primary)]"
                />
              </label>
              <label className="text-[12px] font-medium text-[var(--text-secondary)]">
                Reporter callsign
                <input
                  type="text"
                  maxLength={80}
                  value={reporterName}
                  onChange={(e) => setReporterName(e.target.value)}
                  className="mt-1 h-10 w-full rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 text-[13px] text-[var(--text-primary)]"
                />
              </label>
            </div>

            <label className="block text-[12px] font-medium text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-1.5">
                <Camera size={15} /> Optional photograph (compressed locally &lt; 900 KB)
              </span>
              <input
                ref={fileInput}
                type="file"
                accept="image/*"
                capture="environment"
                disabled={photoBusy || saving}
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  if (!file) return
                  setPhotoBusy(true)
                  setError('')
                  void compressPhoto(file)
                    .then((blob) => {
                      setPhoto(blob)
                      setPhotoName(file.name)
                    })
                    .catch(() => {
                      clearPhoto()
                      setError('The photograph could not be attached.')
                    })
                    .finally(() => setPhotoBusy(false))
                }}
                className="mt-1.5 block w-full text-[13px]"
              />
            </label>
            {photo && (
              <div className="flex items-center justify-between rounded border border-[var(--status-safe-border)] bg-[var(--status-safe-bg)] px-3 py-2 text-[12px] text-[var(--status-safe)]">
                <span className="inline-flex items-center gap-1.5">
                  <Check size={14} /> {photoName || 'Attached photo'}
                </span>
                <Button type="button" variant="ghost" disabled={photoBusy || saving} onClick={clearPhoto}>
                  Remove
                </Button>
              </div>
            )}

            {error && (
              <p
                role="alert"
                className="rounded-md border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] p-3 text-[13px] text-[var(--status-danger)]"
              >
                {error}
              </p>
            )}
            {notice && (
              <p
                role="status"
                className="rounded-md border border-[var(--status-safe-border)] bg-[var(--status-safe-bg)] p-3 text-[13px] text-[var(--status-safe)]"
              >
                {notice}
              </p>
            )}

            <Button type="submit" variant="primary" disabled={saving || photoBusy} className="w-full min-h-11">
              <CloudUpload size={17} />
              {saving ? 'Saving...' : editId ? 'Save corrected report' : 'Save incident report'}
            </Button>
          </section>
        </form>

        {/* Right Pending Report Outbox Rail */}
        <aside className="lg:col-span-4 bg-[var(--background)] p-4 md:p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
            <h2 className="text-[16px] font-semibold">Report outbox</h2>
            <StatusTag tone={pending > 0 ? 'warning' : 'neutral'}>{pending}</StatusTag>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={!online || pending === 0 || retrying}
              onClick={() => void retry()}
            >
              {retrying ? 'Synchronizing...' : 'Sync pending reports'}
            </Button>
            {records.some((r) => r.state === 'sent') && (
              <Button type="button" variant="ghost" onClick={() => void clearSentReports(session?.username)}>
                Clear synced
              </Button>
            )}
          </div>

          {!records.length && (
            <p className="text-[13px] text-[var(--text-secondary)]">Reports saved on this device appear here.</p>
          )}

          <ul className="divide-y divide-[var(--border)] rounded-md border border-[var(--border)] bg-[var(--surface)] max-h-[32rem] overflow-y-auto" tabIndex={0}>
            {records.map((record) => {
              const statusLabel =
                record.state === 'pending'
                  ? !online
                    ? 'Pending Sync (waiting for connection)'
                    : !session
                      ? 'Pending Sync (sign-in required)'
                      : 'Pending Sync'
                  : record.state === 'failed'
                    ? 'Retry required'
                    : record.matched
                      ? 'Synced'
                      : 'Synced (no road match)'
              return (
                <li key={record.id} data-report-id={record.id} className="px-3.5 py-3 space-y-1 text-[12px]">
                  <div className="flex items-center justify-between gap-2">
                    <strong className="text-[13px]">{hazards[record.input.incident_type]}</strong>
                    <StatusTag
                      tone={
                        record.state === 'sent'
                          ? 'safe'
                          : record.state === 'failed'
                            ? 'danger'
                            : 'warning'
                      }
                    >
                      {statusLabel}
                    </StatusTag>
                  </div>
                  <div className="text-[var(--text-secondary)] tabular-nums">
                    {new Date(record.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                  </div>
                  {record.error && <p className="text-[var(--status-danger)] overflow-wrap-anywhere">{record.error}</p>}
                  {record.state === 'failed' && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={photoBusy || saving}
                      onClick={() => {
                        setEditId(record.id)
                        manualPoint(String(record.input.position.lon), String(record.input.position.lat))
                        setHazard(record.input.incident_type)
                        setSeverity(record.input.severity)
                        setPassability(record.input.passability)
                        clearPhoto()
                        setPhoto(record.photo)
                        window.scrollTo({ top: 0, behavior: 'smooth' })
                      }}
                    >
                      Edit report
                    </Button>
                  )}
                </li>
              )
            })}
          </ul>
        </aside>
      </div>
    </div>
  )

  if (embedded) {
    return <div className="h-full overflow-y-auto bg-[var(--background)]">{content}</div>
  }

  return (
    <div className="min-h-screen bg-[var(--background)] text-[var(--text-primary)]">
      <header className="flex h-12 items-center justify-between border-b border-[var(--border)] bg-[var(--surface)] px-4">
        <a href="/" className="font-semibold text-[15px] text-[var(--text-primary)] no-underline">
          RouteShield NER
        </a>
        <div className="flex gap-2">
          <Button asChild variant="outline">
            <a href="/offline-map">Offline maps</a>
          </Button>
          <Button asChild variant="outline">
            <a href="/" aria-label="Back to map">
              <ArrowLeft size={15} /> Map
            </a>
          </Button>
        </div>
      </header>
      <main>{content}</main>
    </div>
  )
}
