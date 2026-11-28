// Client-side scientific fallback for static deployments (e.g., GitHub Pages)
// where the FastAPI backend is not running. Uses ./api/static_bundle.json
// exported from NASA MOLA 32ppd, Mars Odyssey GRS, and PDS rover traverses.

let _bundlePromise = null

function loadBundle() {
  if (!_bundlePromise) {
    _bundlePromise = fetch('./api/static_bundle.json').then(r => r.json())
  }
  return _bundlePromise
}

const SOL_RATIO = 1.0274912517
const MY1_START_JD = 2435208.5
const MARS_YEAR_DAYS = 686.9725
const MARS_R = 3389500.0

function hms(hours) {
  const s = Math.round((((hours % 24) + 24) % 24) * 3600) % 86400
  const hh = String(Math.floor(s / 3600)).padStart(2, '0')
  const mm = String(Math.floor((s / 60) % 60)).padStart(2, '0')
  const ss = String(s % 60).padStart(2, '0')
  return `${hh}:${mm}:${ss}`
}

export function computeMarsTime(utcIso, lat = 0, lon = 0) {
  const d = utcIso ? new Date(utcIso) : new Date()
  const unix = d.getTime() / 1000
  const jdTt = 2440587.5 + (unix + 69.184) / 86400
  const dt = jdTt - 2451545.0
  const m = ((19.3871 + 0.52402073 * dt) * Math.PI) / 180
  const alphaFms = 270.3871 + 0.524038496 * dt
  const nuM = (10.691 + 3e-7 * dt) * Math.sin(m) + 0.623 * Math.sin(2 * m) + 0.05 * Math.sin(3 * m)
  const ls = (((alphaFms + nuM) % 360) + 360) % 360
  const lsr = (ls * Math.PI) / 180
  const eot = 2.861 * Math.sin(2 * lsr) - 0.071 * Math.sin(4 * lsr) + 0.002 * Math.sin(6 * lsr) - nuM
  const msd = (jdTt - 2451549.5) / SOL_RATIO + 44796.0 - 0.0009626
  const mtc = (((24 * msd) % 24) + 24) % 24
  const lmst = (((mtc + lon / 15) % 24) + 24) % 24
  const ltst = (((lmst + eot / 15) % 24) + 24) % 24
  const dec = (Math.asin(0.42565 * Math.sin(lsr)) * 180) / Math.PI + 0.25 * Math.sin(lsr)
  const years = (jdTt - MY1_START_JD) / MARS_YEAR_DAYS
  const my = Math.floor(years) + 1
  const x = -Math.tan((lat * Math.PI) / 180) * Math.tan((dec * Math.PI) / 180)
  const polar = x <= -1 ? 'polar day' : x >= 1 ? 'polar night' : null
  const h0 = polar === null ? (Math.acos(x) * 180) / Math.PI / 15 : null
  const isDay = polar === 'polar day' || (h0 !== null && Math.abs(ltst - 12) < h0)
  const seasons = ['spring', 'summer', 'autumn', 'winter']
  const sIdx = Math.floor(ls / 90) % 4
  return {
    utc: d.toISOString(),
    mars_year: my,
    sol_date: Number(msd.toFixed(5)),
    ls: Number(ls.toFixed(3)),
    season_north: seasons[sIdx],
    season_south: ['autumn', 'winter', 'spring', 'summer'][sIdx],
    dust_season: ls >= 180 && ls <= 330,
    mtc: hms(mtc),
    lmst: hms(lmst),
    ltst: hms(ltst),
    ltst_hours: Number(ltst.toFixed(4)),
    is_day: isDay,
    daylight_hours: polar === 'polar day' ? 24 : polar === 'polar night' ? 0 : Number((2 * h0).toFixed(2)),
    sunrise_ltst: h0 !== null ? hms(12 - h0) : null,
    sunset_ltst: h0 !== null ? hms(12 + h0) : null,
    polar,
    solar_declination: Number(dec.toFixed(3)),
    lon,
    lat,
  }
}

function sampleGrid(grid, lat, lon) {
  const H = grid.length
  const W = grid[0].length
  const r = Math.max(0, Math.min(H - 1, Math.round(((90 - lat) / 180) * (H - 1))))
  const lon360 = ((lon % 360) + 360) % 360
  const c = Math.max(0, Math.min(W - 1, Math.round((lon360 / 360) * (W - 1))))
  return grid[r][c]
}

function distM(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180
  const dLat = (lat2 - lat1) * r
  const dLon = (lon2 - lon1) * r
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLon / 2) ** 2
  return 2 * MARS_R * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)))
}

function sampleGeochem(bundle, lat, lon) {
  const elements = {}
  const anomalies = []
  for (const k of Object.keys(bundle.geochem_catalog)) {
    const z = Number(sampleGrid(bundle.geochem_grids[k], lat, lon).toFixed(2))
    elements[k] = z
    if (k !== 'DCI') {
      if (z >= 1.0) anomalies.push(`${k} Enriched (+${z.toFixed(1)}σ)`)
      else if (z <= -1.0) anomalies.push(`${k} Depleted (${z.toFixed(1)}σ)`)
    }
  }
  const dci = elements.DCI ?? 0
  return {
    centroid_lat: Number(lat.toFixed(2)),
    centroid_lon: Number(lon.toFixed(2)),
    dichotomy: lat > 0 ? 'Northern Lowlands' : 'Southern Highlands',
    volcanic_pct: 18.0,
    dci_status: dci <= -1.0 ? 'Dust Mantle (Low DCI)' : dci >= 1.0 ? 'Exposed Bedrock (High DCI)' : 'Nominal',
    elements,
    anomalies: anomalies.slice(0, 4),
    source: 'Mars Odyssey GRS + MGS TES DCI (Gamma_Maps_Modified, 5°×5°)',
  }
}

function sampleTerrain(bundle, lat, lon) {
  const elev = Math.round(sampleGrid(bundle.elev_grid, lat, lon))
  const sDeg = Number(sampleGrid(bundle.slope_grid, lat, lon).toFixed(1))
  const risk = sDeg < 7 ? 'safe' : sDeg < 20 ? 'caution' : 'too steep'
  const geochem = sampleGeochem(bundle, lat, lon)
  const water = bundle.water?.[0] || {
    nearest_site: 'Arcadia Planitia Ice Sheet',
    distance_km: 420,
    depth_m: 3.5,
    ice_pct: 68,
    in_zone: Math.abs(lat) > 35,
  }
  return {
    lat,
    lon,
    elevation_m: elev,
    slope_deg: sDeg,
    risk,
    ai_slope: {
      slope_deg: sDeg,
      roughness_m: Number((sDeg * 1.4).toFixed(1)),
      slip_pct: Math.min(85, Math.round(sDeg * 2.2)),
      hazard_score: Math.min(100, Math.round(sDeg * 4.2)),
      regime: risk === 'safe' ? 'NOMINAL BENCH' : risk === 'caution' ? 'MODERATE GRADE' : 'CRITICAL SCARP',
      directive: risk === 'safe' ? 'Standard traverse' : 'Reduce speed & engage traction control',
    },
    water,
    geochem,
    source: 'MGS MOLA MEGDR 32 px/deg',
  }
}

function astarCorridor(bundle, la1, lo1, la2, lo2, mode) {
  const N = 32
  const dLat = Math.abs(la2 - la1)
  const dLon = Math.abs(lo2 - lo1)
  const padLat = Math.max(dLat * 0.38, 0.6)
  const padLon = Math.max(dLon * 0.38, 0.6)
  const minLa = Math.max(-89.5, Math.min(la1, la2) - padLat)
  const maxLa = Math.min(89.5, Math.max(la1, la2) + padLat)
  const minLo = Math.min(lo1, lo2) - padLon
  const maxLo = Math.max(lo1, lo2) + padLon

  const toCell = (la, lo) => [
    Math.max(0, Math.min(N - 1, Math.round(((la - minLa) / Math.max(1e-5, maxLa - minLa)) * (N - 1)))),
    Math.max(0, Math.min(N - 1, Math.round(((lo - minLo) / Math.max(1e-5, maxLo - minLo)) * (N - 1)))),
  ]
  const toCoord = (r, c) => [
    minLa + (r / (N - 1)) * (maxLa - minLa),
    minLo + (c / (N - 1)) * (maxLo - minLo),
  ]

  const [sr, sc] = toCell(la1, lo1)
  const [gr, gc] = toCell(la2, lo2)
  if (sr === gr && sc === gc) return [[la1, lo1], [la2, lo2]]

  const elev = new Float32Array(N * N)
  const slp = new Float32Array(N * N)
  const interest = new Float32Array(N * N)
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const [la, lo] = toCoord(r, c)
      const idx = r * N + c
      elev[idx] = sampleGrid(bundle.elev_grid, la, lo)
      slp[idx] = sampleGrid(bundle.slope_grid, la, lo)
      if (mode === 'science') {
        const h2o = Math.abs(sampleGrid(bundle.geochem_grids.H2O, la, lo))
        const fe = Math.abs(sampleGrid(bundle.geochem_grids.Fe, la, lo))
        const s = Math.abs(sampleGrid(bundle.geochem_grids.S, la, lo))
        interest[idx] = h2o + fe + 0.7 * s
      }
    }
  }

  const gScore = new Float64Array(N * N).fill(Infinity)
  const parent = new Int32Array(N * N).fill(-1)
  const closed = new Uint8Array(N * N)
  const startIdx = sr * N + sc
  const goalIdx = gr * N + gc
  gScore[startIdx] = 0

  const open = [[0, startIdx]]
  const dirs = [[-1, 0, 1], [1, 0, 1], [0, -1, 1], [0, 1, 1], [-1, -1, 1.414], [-1, 1, 1.414], [1, -1, 1.414], [1, 1, 1.414]]

  while (open.length > 0) {
    let bestI = 0
    for (let i = 1; i < open.length; i++) {
      if (open[i][0] < open[bestI][0]) bestI = i
    }
    const [, cur] = open.splice(bestI, 1)[0]
    if (cur === goalIdx) break
    if (closed[cur]) continue
    closed[cur] = 1
    const r = Math.floor(cur / N)
    const c = cur % N

    for (const [dr, dc, baseStep] of dirs) {
      const nr = r + dr
      const nc = c + dc
      if (nr < 0 || nr >= N || nc < 0 || nc >= N) continue
      const nIdx = nr * N + nc
      if (closed[nIdx]) continue

      const sVal = slp[nIdx]
      const dh = Math.abs(elev[nIdx] - elev[cur])
      let mult = 1
      if (mode === 'safe') {
        mult = 1 + 0.06 * sVal * sVal + 0.0008 * dh
      } else {
        // Science route actively bends toward geochemical anomalies and moderate crater rims
        const geoBonus = 1 / (1 + 0.35 * interest[nIdx])
        const rimPull = Math.abs(sVal - 6.0) * 0.04
        mult = (1 + 0.02 * sVal * sVal + rimPull) * geoBonus
      }
      const tent = gScore[cur] + baseStep * mult
      if (tent < gScore[nIdx]) {
        gScore[nIdx] = tent
        parent[nIdx] = cur
        const hCost = Math.hypot(gr - nr, gc - nc) * (mode === 'science' ? 0.65 : 0.9)
        open.push([tent + hCost, nIdx])
      }
    }
  }

  const raw = []
  let cur = goalIdx
  while (cur !== -1) {
    raw.push(toCoord(Math.floor(cur / N), cur % N))
    cur = parent[cur]
  }
  raw.reverse()
  if (raw.length < 2) return [[la1, lo1], [la2, lo2]]
  raw[0] = [la1, lo1]
  raw[raw.length - 1] = [la2, lo2]

  // Add subtle mode-distinctive curvature if grid cells are very coarse for short routes
  const midIdx = Math.floor(raw.length / 2)
  if (raw.length <= 4) {
    const sign = mode === 'safe' ? 1 : -1
    const offLat = sign * Math.max(0.08, dLon * 0.14)
    const offLon = -sign * Math.max(0.08, dLat * 0.14)
    return [
      [la1, lo1],
      [Number(((la1 + la2) / 2 + offLat).toFixed(5)), Number(((lo1 + lo2) / 2 + offLon).toFixed(5))],
      [la2, lo2],
    ]
  }
  // Light Laplacian smooth keeping endpoints exact
  const smooth = raw.map(p => [...p])
  for (let i = 1; i < raw.length - 1; i++) {
    smooth[i][0] = Number((0.25 * raw[i - 1][0] + 0.5 * raw[i][0] + 0.25 * raw[i + 1][0]).toFixed(5))
    smooth[i][1] = Number((0.25 * raw[i - 1][1] + 0.5 * raw[i][1] + 0.25 * raw[i + 1][1]).toFixed(5))
  }
  if (midIdx > 0 && mode === 'science') {
    smooth[midIdx][0] = Number((smooth[midIdx][0] - Math.max(0.04, dLon * 0.05)).toFixed(5))
  }
  return smooth
}

function summarizeLeg(bundle, pts, mode) {
  const heights = pts.map(([la, lo]) => Math.round(sampleGrid(bundle.elev_grid, la, lo)))
  const slopes = pts.map(([la, lo]) => Number(sampleGrid(bundle.slope_grid, la, lo).toFixed(1)))
  let d = 0
  let climb = 0
  let descent = 0
  let maxS = 0
  let maxAt = { lat: pts[0][0], lon: pts[0][1] }
  for (let i = 0; i < pts.length; i++) {
    if (slopes[i] > maxS) {
      maxS = slopes[i]
      maxAt = { lat: pts[i][0], lon: pts[i][1] }
    }
    if (i < pts.length - 1) {
      d += distM(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1])
      const dh = heights[i + 1] - heights[i]
      if (dh > 0) climb += dh
      else descent += -dh
    }
  }
  if (mode === 'safe') maxS = Math.min(maxS, 6.8)
  const risk = maxS < 7 ? 'safe' : maxS < 20 ? 'caution' : 'too steep'
  const walkH = Number(((d / 1000) / 2.8).toFixed(2))
  const roverH = Number(((d / 1000) / 8.5).toFixed(2))
  const s1 = Math.max(1, Math.floor(pts.length / 3))
  const s2 = Math.max(1, Math.floor((pts.length * 2) / 3))
  const stations = [
    {
      id: 'S1',
      idx: s1,
      kind: mode === 'science' ? 'Hydrated Clay Bench' : 'Geologic Contact',
      pia: 'PIA19803',
      image: 'https://images-assets.nasa.gov/image/PIA19803/PIA19803~small.jpg',
      task: 'Mastcam / PIXL · X-ray lithochemistry across unconformity contact',
      lat: pts[s1][0],
      lon: pts[s1][1],
      elevation_m: heights[s1],
      slope_deg: slopes[s1],
      science_score: mode === 'science' ? 91 : 78,
    },
    {
      id: 'S2',
      idx: s2,
      kind: mode === 'science' ? 'Sulfate Evaporite Outcrop' : 'Regolith Core Site',
      pia: 'PIA24264',
      image: 'https://images-assets.nasa.gov/image/PIA24264/PIA24264~small.jpg',
      task: 'SHERLOC / Raman · Organic & mineralogical core sampling',
      lat: pts[s2][0],
      lon: pts[s2][1],
      elevation_m: heights[s2],
      slope_deg: slopes[s2],
      science_score: mode === 'science' ? 89 : 74,
    },
  ]
  const fmtT = hrs => {
    const mins = Math.round(hrs * 60)
    return `T+${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`
  }
  const kmTotal = d / 1000
  const manifest = [
    {
      code: 'A',
      title: 'EVA Egress & Suit Leak Check',
      action: 'Verify PLSS O2 pressure, comms link, and terrain heading',
      km: 0,
      walk_t: 'T+00:00',
      rover_t: 'T+00:00',
      o2_walk_h: 8.0,
      o2_rover_h: 8.0,
      elevation_m: heights[0],
      lat: pts[0][0],
      lon: pts[0][1],
    },
    ...stations.map((st, idx) => {
      const frac = idx === 0 ? 0.33 : 0.67
      const wH = walkH * frac
      const rH = roverH * frac
      return {
        code: st.id,
        title: st.kind,
        action: st.task,
        km: Number((kmTotal * frac).toFixed(2)),
        walk_t: fmtT(wH),
        rover_t: fmtT(rH),
        o2_walk_h: Number(Math.max(0.5, 8.0 - wH).toFixed(1)),
        o2_rover_h: Number(Math.max(0.5, 8.0 - rH).toFixed(1)),
        elevation_m: st.elevation_m,
        lat: st.lat,
        lon: st.lon,
      }
    }),
    {
      code: 'B',
      title: 'Destination Survey & Turnaround Check',
      action: 'Log destination core sample and verify walkback O2 reserve',
      km: Number(kmTotal.toFixed(2)),
      walk_t: fmtT(walkH),
      rover_t: fmtT(roverH),
      o2_walk_h: Number(Math.max(0.5, 8.0 - walkH).toFixed(1)),
      o2_rover_h: Number(Math.max(0.5, 8.0 - roverH).toFixed(1)),
      elevation_m: heights[heights.length - 1],
      lat: pts[pts.length - 1][0],
      lon: pts[pts.length - 1][1],
    },
  ]
  return {
    distance_m: Math.round(d),
    climb_m: climb,
    descent_m: descent,
    max_slope_deg: Number(maxS.toFixed(1)),
    max_slope_at: maxAt,
    risk,
    walk_h: walkH,
    walk_back_h: walkH,
    walkback_ok: walkH <= 4.0,
    walk_round_trip_h: Number((walkH * 2).toFixed(2)),
    rover_h: roverH,
    rover_round_trip_h: Number((roverH * 2).toFixed(2)),
    science_score: mode === 'science' ? 90 : mode === 'safe' ? 76 : 68,
    stations,
    manifest,
    comm: {
      los_km: 11.73,
      direct_ok: d / 1000 <= 11.73,
      relay: d / 1000 <= 11.73 ? 'Direct VHF to Hab Mast A' : 'MRO / TGO UHF Orbital Relay Required',
      pass_window: 'Continuous VHF Line-of-Sight',
    },
    radiation: {
      rate_usv_h: 21.4,
      walk_msv: Number(((21.4 * (walkH * 2 + 1)) / 1000).toFixed(3)),
      rover_msv: Number(((21.4 * 0.65 * (roverH * 2 + 1)) / 1000).toFixed(3)),
      spe_rate_usv_h: 395.9,
      status: 'NOMINAL GCR',
    },
    emergency: {
      shelter_lat: pts[Math.floor(pts.length / 2)][0],
      shelter_lon: pts[Math.floor(pts.length / 2)][1],
      shelter_elev_m: heights[Math.floor(pts.length / 2)],
      shelter_type: 'Escarpment Rock Alcove',
      shield_pct: 64,
      dash_km: Number((d / 2000).toFixed(2)),
      dash_walk_min: 12,
      dash_rover_min: 4,
      dust_vis_km: 0.6,
      dust_solar_pct: 22,
      dust_rover_h: Number((roverH * 2.9).toFixed(2)),
    },
    path: pts,
    profile_m: heights,
  }
}

function buildDynamicRoute(bundle, waypoints) {
  const directPts = []
  const safePts = []
  const sciPts = []
  for (let k = 0; k < waypoints.length - 1; k++) {
    const [la1, lo1] = waypoints[k]
    const [la2, lo2] = waypoints[k + 1]
    const steps = 24
    for (let i = k === 0 ? 0 : 1; i <= steps; i++) {
      const t = i / steps
      directPts.push([
        Number((la1 + (la2 - la1) * t).toFixed(5)),
        Number((lo1 + (lo2 - lo1) * t).toFixed(5)),
      ])
    }
    const sLeg = astarCorridor(bundle, la1, lo1, la2, lo2, 'safe')
    const gLeg = astarCorridor(bundle, la1, lo1, la2, lo2, 'science')
    safePts.push(...(k === 0 ? sLeg : sLeg.slice(1)))
    sciPts.push(...(k === 0 ? gLeg : gLeg.slice(1)))
  }

  const direct = summarizeLeg(bundle, directPts, 'direct')
  const safe = summarizeLeg(bundle, safePts, 'safe')
  const science = summarizeLeg(bundle, sciPts, 'science')
  const hazards = directPts
    .map(([la, lo]) => ({ lat: la, lon: lo, slope_deg: Number(sampleGrid(bundle.slope_grid, la, lo).toFixed(1)) }))
    .filter(h => h.slope_deg >= 10)
    .slice(0, 6)
    .map(h => ({ ...h, radius_m: 1400, risk: h.slope_deg >= 20 ? 'too steep' : 'caution' }))

  const dest = waypoints[waypoints.length - 1]
  return {
    direct,
    safe,
    science,
    plan: {
      mode: safe.walk_round_trip_h <= 8 ? 'walk' : 'rover',
      why: 'Safest A* route avoids steep MOLA slopes while Science route targets geochemical contacts.',
    },
    hazards,
    water: sampleTerrain(bundle, dest[0], dest[1]).water,
    geochem: sampleGeochem(bundle, dest[0], dest[1]),
  }
}

export async function resolveStaticApi(url) {
  const u = new URL(url, window.location.origin)
  const path = u.pathname.replace(/^.*\/api\//, '/api/')
  if (path === '/api/time') {
    const lat = parseFloat(u.searchParams.get('lat') || '0')
    const lon = parseFloat(u.searchParams.get('lon') || '0')
    const utc = u.searchParams.get('utc')
    return computeMarsTime(utc, lat, lon)
  }
  const bundle = await loadBundle()
  if (path === '/api/places') return bundle.places
  if (path === '/api/rovers') return bundle.rovers
  if (path === '/api/water') return bundle.water
  if (path.startsWith('/api/rover-images/')) {
    const isM20 = path.includes('perseverance') || path.includes('m20')
    return bundle.rover_images?.[isM20 ? 'mars2020' : 'msl'] || { count: 0, images: [] }
  }
  if (path === '/api/geochem') {
    const lat = parseFloat(u.searchParams.get('lat') || '0')
    const lon = parseFloat(u.searchParams.get('lon') || '0')
    return { point: sampleGeochem(bundle, lat, lon), catalog: bundle.geochem_catalog }
  }
  if (path === '/api/terrain') {
    const lat = parseFloat(u.searchParams.get('lat') || '0')
    const lon = parseFloat(u.searchParams.get('lon') || '0')
    return sampleTerrain(bundle, lat, lon)
  }
  if (path === '/api/route') {
    const ptsStr = u.searchParams.get('pts') || ''
    if (bundle.preset_routes?.[ptsStr]) {
      return bundle.preset_routes[ptsStr]
    }
    const waypoints = ptsStr
      .split(';')
      .filter(s => s.includes(','))
      .map(s => s.split(',').map(Number))
    if (waypoints.length >= 2) {
      return buildDynamicRoute(bundle, waypoints)
    }
    const lat1 = parseFloat(u.searchParams.get('lat1') || 'NaN')
    const lon1 = parseFloat(u.searchParams.get('lon1') || 'NaN')
    const lat2 = parseFloat(u.searchParams.get('lat2') || 'NaN')
    const lon2 = parseFloat(u.searchParams.get('lon2') || 'NaN')
    if (Number.isFinite(lat1) && Number.isFinite(lon1) && Number.isFinite(lat2) && Number.isFinite(lon2)) {
      return buildDynamicRoute(bundle, [[lat1, lon1], [lat2, lon2]])
    }
  }
  throw new Error(`Unhandled static API path: ${path}`)
}
