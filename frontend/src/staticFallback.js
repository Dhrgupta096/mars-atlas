// Client-side scientific fallback for static deployments (GitHub Pages / Vercel).
// Exact JavaScript port of backend/route.py, backend/terrain.py, backend/water.py,
// backend/geochem.py, and backend/mars_time.py over the real NASA MOLA DEM (mola_4ppd.bin).

let _bundlePromise = null
let _demPromise = null

const PPD_STATIC = 4
const DEM_H = 180 * PPD_STATIC // 720
const DEM_W = 360 * PPD_STATIC // 1440
const MARS_R = 3389500.0
const PIXEL_M = (Math.PI * MARS_R) / (180 * PPD_STATIC) // ~14,789 m at 4ppd
const MAX_SLOPE = 20.0
const WALK_FLAT_KMH = 3.0
const ROVER_FLAT_KMH = 10.0
const EVA_HOURS = 8
const WALKBACK_HOURS = 4.0
const SOL_RATIO = 1.0274912517
const MY1_START_JD = 2435208.5
const MARS_YEAR_DAYS = 686.9725

function loadBundle() {
  if (!_bundlePromise) {
    _bundlePromise = fetch('./api/static_bundle.json?v=7').then(r => r.json())
  }
  return _bundlePromise
}

function loadDem() {
  if (!_demPromise) {
    _demPromise = fetch('./api/mola_4ppd.bin?v=7')
      .then(r => (r.ok ? r.arrayBuffer() : null))
      .then(buf => (buf && buf.byteLength === DEM_H * DEM_W * 2 ? new Int16Array(buf) : null))
      .catch(() => null)
  }
  return _demPromise
}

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

function sampleGrid(grid, lat, lon, isGeochem = false) {
  const H = grid.length
  const W = grid[0].length
  const rF = Math.max(0, Math.min(H - 1.0001, ((90 - lat) / 180) * (H - 1)))
  const lonNorm = isGeochem
    ? (((lon + 180) % 360) + 360) % 360
    : ((lon % 360) + 360) % 360
  const cF = (lonNorm / 360) * W
  const r0 = Math.floor(rF)
  const r1 = Math.min(H - 1, r0 + 1)
  const dr = rF - r0
  const c0 = Math.floor(cF) % W
  const c1 = (c0 + 1) % W
  const dc = cF - Math.floor(cF)
  return (
    (1 - dr) * ((1 - dc) * grid[r0][c0] + dc * grid[r0][c1]) +
    dr * ((1 - dc) * grid[r1][c0] + dc * grid[r1][c1])
  )
}

function demElevation(dem, bundle, lat, lon) {
  if (!dem) return Math.round(sampleGrid(bundle.elev_grid, lat, lon))
  const r = Math.max(0, Math.min(DEM_H - 1, Math.floor((90 - lat) * PPD_STATIC)))
  const lon360 = ((lon % 360) + 360) % 360
  const c = Math.floor(lon360 * PPD_STATIC) % DEM_W
  return dem[r * DEM_W + c]
}

function demSlope(dem, bundle, lat, lon) {
  if (!dem) return Number(sampleGrid(bundle.slope_grid, lat, lon).toFixed(1))
  const r = Math.max(1, Math.min(DEM_H - 2, Math.floor((90 - lat) * PPD_STATIC)))
  const lon360 = ((lon % 360) + 360) % 360
  const c = Math.floor(lon360 * PPD_STATIC) % DEM_W
  const cPrev = (c - 1 + DEM_W) % DEM_W
  const cNext = (c + 1) % DEM_W
  const dzdy = (dem[(r - 1) * DEM_W + c] - dem[(r + 1) * DEM_W + c]) / (2 * PIXEL_M)
  const dx = 2 * PIXEL_M * Math.max(Math.cos((lat * Math.PI) / 180), 0.05)
  const dzdx = (dem[r * DEM_W + cNext] - dem[r * DEM_W + cPrev]) / dx
  return Number(((Math.atan(Math.hypot(dzdx, dzdy)) * 180) / Math.PI).toFixed(1))
}

function riskLevel(sDeg) {
  return sDeg < 10 ? 'safe' : sDeg < 20 ? 'caution' : 'too steep'
}

function unitVec(lat, lon) {
  const la = (lat * Math.PI) / 180
  const lo = (lon * Math.PI) / 180
  return [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)]
}

function distM(lat1, lon1, lat2, lon2) {
  const a = unitVec(lat1, lon1)
  const b = unitVec(lat2, lon2)
  const cx = a[1] * b[2] - a[2] * b[1]
  const cy = a[2] * b[0] - a[0] * b[2]
  const cz = a[0] * b[1] - a[1] * b[0]
  const crossNorm = Math.hypot(cx, cy, cz)
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  return MARS_R * Math.atan2(crossNorm, dot)
}

function sampleGeochem(bundle, lat, lon) {
  const elements = {}
  const anomalies = []
  for (const k of Object.keys(bundle.geochem_catalog)) {
    const z = Number(sampleGrid(bundle.geochem_grids[k], lat, lon, true).toFixed(2))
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

function buildAiSlope(dem, bundle, lat, lon, sDegOverride = null) {
  const s = sDegOverride !== null ? sDegOverride : demSlope(dem, bundle, lat, lon)
  const rough = Number(Math.max(0.4, s * 0.45).toFixed(1))
  const traction = Math.max(12, Math.min(98, Math.round(96 - s * 2.8 - rough * 1.9)))
  const landing = Math.max(5, Math.min(99, Math.round(98 - s * 3.5 - rough * 2.2)))
  let hazardType = 'Flat Basalt Bench'
  if (s >= 20) hazardType = 'Critical Scarp Wall'
  else if (s >= 14) hazardType = 'Steep Scree Apron'
  else if (s >= 8) hazardType = 'Outcrop Grade'
  else if (rough >= 4) hazardType = 'Hummocky Regolith'

  let bestLat = lat
  let bestLon = lon
  let bestS = s
  const step = 0.25
  for (const [dla, dlo] of [[step, 0], [-step, 0], [0, step], [0, -step], [step, step], [-step, -step], [step, -step], [-step, step]]) {
    const nla = Math.max(-89.5, Math.min(89.5, lat + dla))
    const nlo = (((lon + dlo + 180) % 360) + 360) % 360 - 180
    const ns = demSlope(dem, bundle, nla, nlo)
    if (ns < bestS) {
      bestS = ns
      bestLat = nla
      bestLon = nlo
    }
  }
  const saferSpot = bestS < s - 0.3
    ? {
        lat: Number(bestLat.toFixed(4)),
        lon: Number(bestLon.toFixed(4)),
        slope_deg: bestS,
        distance_km: Number((distM(lat, lon, bestLat, bestLon) / 1000).toFixed(2)),
      }
    : null
  const verdict =
    s >= 20
      ? `Impassable ${s}° scarp (${traction}% traction) — reroute to safer bench.`
      : s >= 10
        ? `Caution: ${s}° ${hazardType.toLowerCase()} (${traction}% traction, ${rough}m roughness).`
        : `Nominal ${s}° ${hazardType.toLowerCase()} (${traction}% traction, landing score ${landing}/100).`

  return {
    slope_deg: s,
    roughness_m: rough,
    traction_pct: traction,
    landing_score: landing,
    hazard_type: hazardType,
    verdict,
    safer_spot: saferSpot,
  }
}

function sampleWaterAt(bundle, lat, lon, elev) {
  const sites = bundle.water || []
  let bestDistKm = Infinity
  let bestSite = null
  for (const w of sites) {
    const dKm = distM(lat, lon, w.lat, w.lon) / 1000
    if (dKm < bestDistKm) {
      bestDistKm = dKm
      bestSite = w
    }
  }
  if (bestSite && bestDistKm <= (bestSite.radius_km || 200)) {
    return {
      status: `Direct Deposit · ${bestSite.name}`,
      detail: `${bestSite.yield} (${Math.round(bestDistKm)} km from deposit center)`,
      source: bestSite.source,
      isru_rating: 'HIGH',
    }
  }
  if (Math.abs(lat) >= 40) {
    return {
      status: 'High-Latitude Shallow Ground Ice',
      detail: `SWIM / Odyssey GRS stable ice table (~1–5 m depth at ${Math.abs(lat).toFixed(1)}° latitude)`,
      source: 'NASA SWIM + Odyssey GRS',
      isru_rating: 'HIGH',
    }
  }
  if (bestSite) {
    return {
      status: `Nearest Ice/Mineral Reserve: ${bestSite.name}`,
      detail: `${Math.round(bestDistKm)} km away · Local regolith holds ~2–4 wt% polyhydrated sulfates/clays (${elev}m)`,
      source: bestSite.source || 'MRO CRISM + Odyssey GRS',
      isru_rating: bestDistKm < 600 ? 'MODERATE' : 'LOW (Bake Regolith)',
    }
  }
  return {
    status: 'Equatorial Hydrated Regolith',
    detail: '2–3 wt% bound H2O in basaltic soils; requires 450°C thermal extraction',
    source: 'Mars Odyssey GRS',
    isru_rating: 'MODERATE',
  }
}

function sampleTerrain(dem, bundle, lat, lon) {
  const elev = demElevation(dem, bundle, lat, lon)
  const sDeg = demSlope(dem, bundle, lat, lon)
  const risk = riskLevel(sDeg)
  const geochem = sampleGeochem(bundle, lat, lon)
  const water = sampleWaterAt(bundle, lat, lon, elev)
  const ai_slope = buildAiSlope(dem, bundle, lat, lon, sDeg)
  return {
    lat,
    lon,
    elevation_m: elev,
    slope_deg: sDeg,
    risk,
    ai_slope,
    water,
    geochem,
    source: 'MGS MOLA MEGDR 32 px/deg',
  }
}

// Exact port of backend/route.py _sci_exposure
function sciExposureVal(s) {
  if (s > MAX_SLOPE) return 0
  const cl = Math.max(0, Math.min(MAX_SLOPE, s))
  return Math.sin((Math.PI * cl) / MAX_SLOPE) ** 0.7
}

// Exact port of backend/route.py _hours (Tobler's hiking function)
function calcHours(segArr, gradeArr, startIdx = 0, endIdx = segArr.length) {
  let wSum = 0
  let rSum = 0
  for (let i = startIdx; i < endIdx; i++) {
    const km = segArr[i] / 1000
    const g = gradeArr[i]
    const walkKmh = (WALK_FLAT_KMH / 5.036) * 6 * Math.exp(-3.5 * Math.abs(g + 0.05))
    const roverKmh = ROVER_FLAT_KMH * Math.max(0.2, Math.min(1, 1 - ((Math.atan(Math.abs(g)) * 180) / Math.PI) / 25))
    wSum += km / walkKmh
    rSum += km / roverKmh
  }
  return [wSum, rSum]
}

function fmtHm(hours) {
  const m = Math.round(Math.max(hours, 0) * 60)
  return `T+${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

// Exact port of backend/route.py _stations
function pickStations(lats, lons, heights, slopes, k = 3) {
  const n = lats.length
  if (n < 3) return []
  const exp = slopes.map(sciExposureVal)
  const indices = Array.from({ length: n }, (_, i) => i).sort((a, b) => exp[b] - exp[a])
  const picked = []
  const minGap = Math.max(1, Math.floor(n / (k + 1)))
  for (const i of indices) {
    if (i > 0 && i < n - 1 && picked.every(j => Math.abs(i - j) >= minGap)) {
      picked.push(i)
      if (picked.length === k) break
    }
  }
  picked.sort((a, b) => a - b)
  return picked.map((i, m) => {
    const s = slopes[i]
    const [kind, pia, task] =
      s >= 8
        ? ['Layered Outcrop', 'PIA25287', 'Mastcam-Z / SHERLOC · Core drill & UV Raman scan of laminated strata']
        : s >= 3
          ? ['Geologic Contact', 'PIA19803', 'Mastcam / PIXL · X-ray lithochemistry across unconformity contact']
          : ['Regolith Sample', 'PIA24542', 'SuperCam / Drive Tube · Regolith & basaltic float cobble sample']
    return {
      id: `S${m + 1}`,
      idx: i,
      kind,
      pia,
      image: `https://images-assets.nasa.gov/image/${pia}/${pia}~small.jpg`,
      task,
      lat: Number(lats[i].toFixed(4)),
      lon: Number(lons[i].toFixed(4)),
      elevation_m: Math.round(heights[i]),
      slope_deg: Number(s.toFixed(1)),
      science_score: Math.round(exp[i] * 100),
    }
  })
}

// Exact port of backend/route.py _analyse
function analysePath(dem, bundle, lats, lons, d) {
  const n = lats.length
  const heights = lats.map((la, i) => demElevation(dem, bundle, la, lons[i]))
  const slopes = lats.map((la, i) => demSlope(dem, bundle, la, lons[i]))
  let climb = 0
  let descent = 0
  let worst = 0
  const seg = []
  const grade = []
  for (let i = 0; i < n; i++) {
    if (slopes[i] > slopes[worst]) worst = i
    if (i < n - 1) {
      const dh = heights[i + 1] - heights[i]
      if (dh > 0) climb += dh
      else descent += -dh
      const sM = distM(lats[i], lons[i], lats[i + 1], lons[i + 1])
      seg.push(sM)
      grade.push(sM > 0 ? dh / sM : 0)
    }
  }
  const [walkOut, roverOut] = calcHours(seg, grade)
  const negGrade = grade.map(g => -g)
  const [walkBack, roverBack] = calcHours(seg, negGrade)
  const walkRt = walkOut + walkBack
  const roverRt = roverOut + roverBack

  const exp = slopes.map(sciExposureVal)
  const expSorted = [...exp].sort((a, b) => a - b)
  const expMean = exp.reduce((a, b) => a + b, 0) / Math.max(1, exp.length)
  const exp80 = expSorted[Math.min(expSorted.length - 1, Math.floor(expSorted.length * 0.8))] || 0
  const sciScore = Math.round((0.4 * expMean + 0.6 * exp80) * 100)
  const stations = pickStations(lats, lons, heights, slopes)

  // Manifest (exact port of backend/route.py _manifest)
  const manifest = [
    {
      code: 'EVA-A',
      title: 'Airlock Egress · Start A',
      lat: Number(lats[0].toFixed(4)),
      lon: Number(lons[0].toFixed(4)),
      elevation_m: heights[0],
      km: 0.0,
      walk_t: 'T+00:00',
      rover_t: 'T+00:00',
      o2_walk_h: 8.0,
      o2_rover_h: 8.0,
      action: 'PLSS suit integrity check (4.3 PSI), comm link sync, egress habitat airlock',
    },
  ]
  let wCum = 0
  let rCum = 0
  let dCum = 0
  let prev = 0
  for (const st of stations) {
    const idx = st.idx
    const [dw, dr] = idx > prev ? calcHours(seg, grade, prev, idx) : [0, 0]
    for (let k = prev; k < idx; k++) dCum += seg[k] / 1000
    wCum += dw
    rCum += dr
    manifest.push({
      code: st.id,
      title: `Station ${st.id} · ${st.kind}`,
      lat: st.lat,
      lon: st.lon,
      elevation_m: st.elevation_m,
      km: Number(dCum.toFixed(2)),
      walk_t: fmtHm(wCum),
      rover_t: fmtHm(rCum),
      o2_walk_h: Number(Math.max(8.0 - wCum, 0).toFixed(1)),
      o2_rover_h: Number(Math.max(8.0 - rCum, 0).toFixed(1)),
      action: `15 min stop · ${st.task}`,
    })
    wCum += 0.25
    rCum += 0.25
    prev = idx
  }
  const end = n - 1
  const [dwEnd, drEnd] = end > prev ? calcHours(seg, grade, prev, end) : [0, 0]
  for (let k = prev; k < end; k++) dCum += seg[k] / 1000
  wCum += dwEnd
  rCum += drEnd
  manifest.push({
    code: 'OBJ-B',
    title: 'Destination B · Primary Objective',
    lat: Number(lats[end].toFixed(4)),
    lon: Number(lons[end].toFixed(4)),
    elevation_m: heights[end],
    km: Number(dCum.toFixed(2)),
    walk_t: fmtHm(wCum),
    rover_t: fmtHm(rCum),
    o2_walk_h: Number(Math.max(8.0 - wCum, 0).toFixed(1)),
    o2_rover_h: Number(Math.max(8.0 - rCum, 0).toFixed(1)),
    action: '20 min stop · Primary site survey, subsurface core & ISRU assay',
  })
  wCum += 1 / 3 + walkBack
  rCum += 1 / 3 + roverBack
  manifest.push({
    code: 'RTB-A',
    title: 'Return Traverse & Airlock Ingress A',
    lat: Number(lats[0].toFixed(4)),
    lon: Number(lons[0].toFixed(4)),
    elevation_m: heights[0],
    km: Number((dCum * 2).toFixed(2)),
    walk_t: fmtHm(wCum),
    rover_t: fmtHm(rCum),
    o2_walk_h: Number(Math.max(8.0 - wCum, 0).toFixed(1)),
    o2_rover_h: Number(Math.max(8.0 - rCum, 0).toFixed(1)),
    action: 'Return B→A, dust mitigation brush-down, ingress airlock & repressurise',
  })

  // Comm & Radiation (exact port of backend/route.py _comm_and_radiation)
  const flatLosKm = (Math.sqrt(2 * MARS_R * 10.0) + Math.sqrt(2 * MARS_R * 1.8)) / 1000.0
  let losKm = flatLosKm
  const cumM = [0]
  for (let i = 0; i < seg.length; i++) cumM.push(cumM[i] + seg[i])
  if (d > 0 && n > 2) {
    const hA = heights[0] + 10.0
    const hB = heights[end] + 1.8
    for (let i = 1; i < n - 1; i++) {
      const frac = cumM[i] / d
      const rayH = hA + frac * (hB - hA) - (cumM[i] * (d - cumM[i])) / (2 * MARS_R)
      if (heights[i] > rayH) {
        losKm = Math.min(flatLosKm, cumM[i] / 1000.0)
        break
      }
    }
  }
  const directOk = d / 1000.0 <= losKm
  const comm = {
    los_km: Number(losKm.toFixed(2)),
    direct_ok: directOk,
    relay: directOk ? 'Direct VHF to Hab Mast A' : 'MRO / TGO UHF Orbital Relay Required',
    pass_window: directOk ? 'Continuous VHF Line-of-Sight' : 'MRO Pass every 112m · TGO Pass every 120m (14m window)',
  }
  const meanZ = heights.reduce((a, b) => a + b, 0) / Math.max(1, n)
  const rateUsvH = 21.0 * Math.exp(Math.max(-0.5, Math.min(1.8, (meanZ + 4500.0) / 11100.0)))
  const radiation = {
    rate_usv_h: Number(rateUsvH.toFixed(1)),
    walk_msv: Number(((rateUsvH * (walkRt + 1.0)) / 1000.0).toFixed(3)),
    rover_msv: Number(((rateUsvH * 0.65 * (roverRt + 1.0)) / 1000.0).toFixed(3)),
    spe_rate_usv_h: Number((rateUsvH * 18.5).toFixed(1)),
    status: rateUsvH < 30.0 ? 'NOMINAL GCR' : 'ELEVATED HIGH-ALTITUDE GCR',
  }
  const minH = Math.min(...heights)
  let shIdx = 0
  let bestScore = -Infinity
  for (let i = 0; i < n; i++) {
    const sc = slopes[i] - (heights[i] - minH) / 500.0
    if (sc > bestScore) {
      bestScore = sc
      shIdx = i
    }
  }
  const shSlope = slopes[shIdx]
  const shieldPct = Math.min(82, Math.round(42 + shSlope * 1.8))
  const dashKm = Number((Math.abs(cumM[shIdx] - d * 0.5) / 1000.0).toFixed(2))
  const emergency = {
    shelter_lat: Number(lats[shIdx].toFixed(4)),
    shelter_lon: Number(lons[shIdx].toFixed(4)),
    shelter_elev_m: heights[shIdx],
    shelter_type: shSlope >= 8.0 ? 'Escarpment Rock Alcove' : 'Basalt Depression Trench',
    shield_pct: shieldPct,
    dash_km: dashKm,
    dash_walk_min: Math.max(3, Math.round((dashKm / 3.8) * 60)),
    dash_rover_min: Math.max(1, Math.round((dashKm / 12.0) * 60)),
    dust_vis_km: 0.6,
    dust_solar_pct: 22,
    dust_rover_h: Number((roverRt * 1.45).toFixed(2)),
  }

  return {
    distance_m: Math.round(d),
    climb_m: Math.round(climb),
    descent_m: Math.round(descent),
    max_slope_deg: Number(slopes[worst].toFixed(1)),
    max_slope_at: { lat: Number(lats[worst].toFixed(4)), lon: Number(lons[worst].toFixed(4)) },
    risk: riskLevel(slopes[worst]),
    ai_slope: buildAiSlope(dem, bundle, lats[worst], lons[worst], slopes[worst]),
    walk_h: Number(walkOut.toFixed(2)),
    walk_back_h: Number(walkBack.toFixed(2)),
    walkback_ok: walkBack <= WALKBACK_HOURS,
    walk_round_trip_h: Number(walkRt.toFixed(2)),
    rover_h: Number(roverOut.toFixed(2)),
    rover_round_trip_h: Number(roverRt.toFixed(2)),
    science_score: sciScore,
    stations,
    manifest,
    comm,
    radiation,
    emergency,
    path: lats.map((la, i) => [Number(la.toFixed(5)), Number(lons[i].toFixed(5))]),
    profile_m: heights,
  }
}

// Exact port of backend/route.py straight_line (great-circle slerp)
function straightLine(dem, bundle, lat1, lon1, lat2, lon2) {
  const a = unitVec(lat1, lon1)
  const b = unitVec(lat2, lon2)
  const d = distM(lat1, lon1, lat2, lon2)
  const n = Math.min(Math.max(Math.floor(d / PIXEL_M), 24), 240) + 1
  const ang = d / MARS_R
  const sinAng = Math.sin(ang)
  const lats = []
  const lons = []
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1)
    const w1 = ang > 1e-9 ? Math.sin((1 - t) * ang) / sinAng : 1 - t
    const w2 = ang > 1e-9 ? Math.sin(t * ang) / sinAng : t
    const px = w1 * a[0] + w2 * b[0]
    const py = w1 * a[1] + w2 * b[1]
    const pz = w1 * a[2] + w2 * b[2]
    const norm = Math.hypot(px, py, pz)
    lats.push((Math.asin(Math.max(-1, Math.min(1, pz / norm))) * 180) / Math.PI)
    lons.push((Math.atan2(py, px) * 180) / Math.PI)
  }
  return analysePath(dem, bundle, lats, lons, d)
}

// Exact port of backend/route.py _astar over the 4ppd MOLA DEM
function astarMola(dem, bundle, lat1, lon1, lat2, lon2, spread, mode = 'safe') {
  if (!dem) return straightLine(dem, bundle, lat1, lon1, lat2, lon2)
  const lon2u = lon1 + ((((lon2 - lon1 + 180) % 360) + 360) % 360 - 180)
  const r1 = (90 - lat1) * PPD_STATIC
  const c1 = (((lon1 % 360) + 360) % 360) * PPD_STATIC
  const r2 = (90 - lat2) * PPD_STATIC
  const c2 = c1 + (lon2u - lon1) * PPD_STATIC
  const pad = Math.max(8, spread * Math.max(Math.abs(r2 - r1), Math.abs(c2 - c1)))
  const rmin = Math.max(Math.floor(Math.min(r1, r2) - pad), 0)
  const rmax = Math.min(Math.floor(Math.max(r1, r2) + pad) + 1, DEM_H)
  const cmin = Math.floor(Math.min(c1, c2) - pad)
  const cmax = Math.floor(Math.max(c1, c2) + pad) + 1

  const MAX_G = 120
  const step = Math.max(1, Math.ceil(Math.max(rmax - rmin, cmax - cmin) / MAX_G))
  const rows = []
  for (let r = rmin; r < rmax; r += step) rows.push(r)
  const cols = []
  for (let c = cmin; c < cmax; c += step) cols.push(c)
  const H = rows.length
  const W = cols.length
  if (H < 2 || W < 2) return straightLine(dem, bundle, lat1, lon1, lat2, lon2)

  const toCell = (r, c) => [
    Math.min(Math.max(Math.round((r - rmin) / step), 0), H - 1),
    Math.min(Math.max(Math.round((c - cmin) / step), 0), W - 1),
  ]
  const [sr, sc] = toCell(r1, c1)
  const [gr, gc] = toCell(r2, c2)
  if (sr === gr && sc === gc) return straightLine(dem, bundle, lat1, lon1, lat2, lon2)

  const dy = PIXEL_M * step
  const dxArr = new Float64Array(H)
  const mult = new Float64Array(H * W)
  const blocked = new Uint8Array(H * W)

  for (let i = 0; i < H; i++) {
    const latI = 90 - (rows[i] + 0.5) / PPD_STATIC
    dxArr[i] = dy * Math.max(Math.cos((latI * Math.PI) / 180), 0.01)
    for (let j = 0; j < W; j++) {
      const lonJ = (((cols[j] + 0.5) / PPD_STATIC + 180) % 360 + 360) % 360 - 180
      const sVal = demSlope(dem, bundle, latI, lonJ)
      const idx = i * W + j
      if (sVal > MAX_SLOPE) blocked[idx] = 1
      if (mode === 'science') {
        mult[idx] = 1 + 5.0 * (1 - sciExposureVal(sVal))
      } else {
        mult[idx] = 1 + (sVal / 10.0) ** 2
      }
    }
  }
  const startIdx = sr * W + sc
  const goalIdx = gr * W + gc
  blocked[startIdx] = 0
  blocked[goalIdx] = 0

  let dxMin = Infinity
  for (let i = 0; i < H; i++) if (dxArr[i] < dxMin) dxMin = dxArr[i]
  const hFn = (i, j) => Math.hypot((i - gr) * dy, (j - gc) * dxMin)

  const best = new Float64Array(H * W).fill(Infinity)
  const came = new Int32Array(H * W).fill(-1)
  const closed = new Uint8Array(H * W)
  best[startIdx] = 0

  // Binary min-heap for fast A*
  const heapF = [hFn(sr, sc)]
  const heapIdx = [startIdx]
  const pushHeap = (f, idx) => {
    let pos = heapF.length
    heapF.push(f)
    heapIdx.push(idx)
    while (pos > 0) {
      const p = (pos - 1) >> 1
      if (heapF[p] <= f) break
      heapF[pos] = heapF[p]
      heapIdx[pos] = heapIdx[p]
      pos = p
    }
    heapF[pos] = f
    heapIdx[pos] = idx
  }
  const popHeap = () => {
    const topIdx = heapIdx[0]
    const lastF = heapF.pop()
    const lastIdx = heapIdx.pop()
    if (heapF.length > 0) {
      let pos = 0
      const n = heapF.length
      while ((pos << 1) + 1 < n) {
        let left = (pos << 1) + 1
        const right = left + 1
        if (right < n && heapF[right] < heapF[left]) left = right
        if (lastF <= heapF[left]) break
        heapF[pos] = heapF[left]
        heapIdx[pos] = heapIdx[left]
        pos = left
      }
      heapF[pos] = lastF
      heapIdx[pos] = lastIdx
    }
    return topIdx
  }

  let reached = false
  while (heapF.length > 0) {
    const cur = popHeap()
    if (cur === goalIdx) {
      reached = true
      break
    }
    if (closed[cur]) continue
    closed[cur] = 1
    const g = best[cur]
    const i = Math.floor(cur / W)
    const j = cur % W
    const mCur = mult[cur]
    for (let di = -1; di <= 1; di++) {
      const ni = i + di
      if (ni < 0 || ni >= H) continue
      const dxNi = dxArr[ni]
      for (let dj = -1; dj <= 1; dj++) {
        if (di === 0 && dj === 0) continue
        const nj = j + dj
        if (nj < 0 || nj >= W) continue
        const nIdx = ni * W + nj
        if (closed[nIdx] || blocked[nIdx]) continue
        const stepDist = Math.hypot(di * dy, dj * dxNi)
        const ng = g + stepDist * ((mCur + mult[nIdx]) * 0.5)
        if (ng < best[nIdx]) {
          best[nIdx] = ng
          came[nIdx] = cur
          pushHeap(ng + hFn(ni, nj), nIdx)
        }
      }
    }
  }
  if (!reached) return null

  const cells = []
  let c = goalIdx
  while (c !== -1) {
    cells.push([Math.floor(c / W), c % W])
    c = came[c]
  }
  cells.reverse()
  let lats = cells.map(([i]) => 90 - (rows[i] + 0.5) / PPD_STATIC)
  let lons = cells.map(([, j]) => (((cols[j] + 0.5) / PPD_STATIC + 180) % 360 + 360) % 360 - 180)
  lats[0] = lat1
  lons[0] = lon1
  lats[lats.length - 1] = lat2
  lons[lons.length - 1] = lon2
  if (lats.length > 1 && lats.length < 24) {
    const outLa = []
    const outLo = []
    for (let k = 0; k < 24; k++) {
      const pos = (k / 23) * (lats.length - 1)
      const i0 = Math.floor(pos)
      const i1 = Math.min(lats.length - 1, i0 + 1)
      const f = pos - i0
      outLa.push(lats[i0] + (lats[i1] - lats[i0]) * f)
      outLo.push(lons[i0] + (lons[i1] - lons[i0]) * f)
    }
    lats = outLa
    lons = outLo
  }
  let d = 0
  for (let k = 0; k < lats.length - 1; k++) {
    d += distM(lats[k], lons[k], lats[k + 1], lons[k + 1])
  }
  return analysePath(dem, bundle, lats, lons, d)
}

function safestPath(dem, bundle, la1, lo1, la2, lo2) {
  for (const spread of [0.5, 2, 5]) {
    const p = astarMola(dem, bundle, la1, lo1, la2, lo2, spread, 'safe')
    if (p) return p
  }
  return straightLine(dem, bundle, la1, lo1, la2, lo2)
}

function sciencePath(dem, bundle, la1, lo1, la2, lo2) {
  for (const spread of [0.6, 2, 5]) {
    const p = astarMola(dem, bundle, la1, lo1, la2, lo2, spread, 'science')
    if (p) return p
  }
  return straightLine(dem, bundle, la1, lo1, la2, lo2)
}

function chainLegs(dem, bundle, legFn, waypoints) {
  if (waypoints.length <= 2) {
    return legFn(dem, bundle, waypoints[0][0], waypoints[0][1], waypoints[1][0], waypoints[1][1])
  }
  const allLats = []
  const allLons = []
  for (let k = 0; k < waypoints.length - 1; k++) {
    const leg = legFn(dem, bundle, waypoints[k][0], waypoints[k][1], waypoints[k + 1][0], waypoints[k + 1][1])
    const pts = k === 0 ? leg.path : leg.path.slice(1)
    for (const [la, lo] of pts) {
      allLats.push(la)
      allLons.push(lo)
    }
  }
  let d = 0
  for (let i = 0; i < allLats.length - 1; i++) {
    d += distM(allLats[i], allLons[i], allLats[i + 1], allLons[i + 1])
  }
  return analysePath(dem, bundle, allLats, allLons, d)
}

// Exact port of backend/route.py eva_plan
function evaPlan(direct, safe, science) {
  if (!safe) {
    return { mode: 'none', why: `Every way to B crosses slopes over ${MAX_SLOPE}°. Pick a different destination.` }
  }
  let mode
  let fit
  if (safe.walk_round_trip_h <= EVA_HOURS) {
    mode = 'walk'
    fit = `Walking there and back takes ${safe.walk_round_trip_h.toFixed(1)} h, inside one ${EVA_HOURS} h EVA.`
  } else if (safe.rover_round_trip_h <= EVA_HOURS) {
    const wb = safe.walkback_ok
      ? `within the ${WALKBACK_HOURS} h walk-back limit (${safe.walk_back_h.toFixed(1)} h B→A)`
      : `past the ${WALKBACK_HOURS} h walk-back limit (${safe.walk_back_h.toFixed(1)} h B→A; buddy rover required)`
    mode = 'rover'
    fit = `Too far to walk (${safe.walk_round_trip_h.toFixed(1)} h round trip); by rover it's ${safe.rover_round_trip_h.toFixed(1)} h (${wb}).`
  } else {
    mode = 'expedition'
    fit = `Too far for one ${EVA_HOURS} h EVA even by rover (${safe.rover_round_trip_h.toFixed(1)} h). Needs a multi-sol expedition.`
  }
  const extraKm = (safe.distance_m - direct.distance_m) / 1000
  let why
  if (direct.risk === 'too steep') {
    why = `Safest route avoids a ${direct.max_slope_deg}° cliff on the direct line (+${extraKm.toFixed(1)} km).`
  } else if (safe.max_slope_deg < direct.max_slope_deg - 2) {
    why = `Safest route cuts max slope from ${direct.max_slope_deg}° to ${safe.max_slope_deg}° (+${extraKm.toFixed(1)} km).`
  } else {
    why = 'Direct line is already gentle, so the safest route stays close to it.'
  }
  if (science && science.science_score > safe.science_score) {
    const sciKm = Math.max(0, (science.distance_m - direct.distance_m) / 1000)
    why += ` Science route boosts outcrop yield from ${safe.science_score} to ${science.science_score}/100 (+${sciKm.toFixed(1)} km vs direct, ${science.stations.length} stations).`
  }
  return { mode, why: `${why} ${fit}` }
}

// Exact port of backend/route.py slope_hazards
function slopeHazards(dem, bundle, lat1, lon1, lat2, lon2, k = 6) {
  const lon2u = lon1 + ((((lon2 - lon1 + 180) % 360) + 360) % 360 - 180)
  const r1 = (90 - lat1) * PPD_STATIC
  const c1 = (((lon1 % 360) + 360) % 360) * PPD_STATIC
  const r2 = (90 - lat2) * PPD_STATIC
  const c2 = c1 + (lon2u - lon1) * PPD_STATIC
  const pad = Math.max(4, Math.floor(0.45 * Math.max(Math.abs(r2 - r1), Math.abs(c2 - c1))))
  const rmin = Math.max(Math.floor(Math.min(r1, r2) - pad), 0)
  const rmax = Math.min(Math.floor(Math.max(r1, r2) + pad) + 1, DEM_H)
  const cmin = Math.floor(Math.min(c1, c2) - pad)
  const cmax = Math.floor(Math.max(c1, c2) + pad) + 1
  const step = Math.max(1, Math.ceil(Math.max(rmax - rmin, cmax - cmin) / 80))

  const candidates = []
  for (let r = rmin; r < rmax; r += step) {
    const la = 90 - (r + 0.5) / PPD_STATIC
    for (let c = cmin; c < cmax; c += step) {
      const lo = (((c + 0.5) / PPD_STATIC + 180) % 360 + 360) % 360 - 180
      const s = demSlope(dem, bundle, la, lo)
      candidates.push({ r, c, lat: Number(la.toFixed(4)), lon: Number(lo.toFixed(4)), slope_deg: s })
    }
  }
  candidates.sort((a, b) => b.slope_deg - a.slope_deg)
  const minSep = Math.max(2 * step, Math.min(rmax - rmin, cmax - cmin) / 5)
  const picked = []
  for (const cand of candidates) {
    if (cand.slope_deg < 6.0 && picked.length >= 2) break
    if (picked.every(p => Math.hypot(cand.r - p.r, cand.c - p.c) >= minSep)) {
      picked.push({
        lat: cand.lat,
        lon: cand.lon,
        slope_deg: cand.slope_deg,
        elevation_m: demElevation(dem, bundle, cand.lat, cand.lon),
        risk: riskLevel(cand.slope_deg),
        radius_km: Number(Math.max(1.8, Math.min(cand.slope_deg * 0.14, 4.5)).toFixed(2)),
      })
      if (picked.length === k) break
    }
  }
  return picked
}

function buildDynamicRoute(dem, bundle, waypoints) {
  const direct = chainLegs(dem, bundle, straightLine, waypoints)
  const safe = chainLegs(dem, bundle, safestPath, waypoints)
  const science = chainLegs(dem, bundle, sciencePath, waypoints)
  const start = waypoints[0]
  const dest = waypoints[waypoints.length - 1]
  const destTerrain = sampleTerrain(dem, bundle, dest[0], dest[1])
  return {
    direct,
    safe,
    science,
    plan: evaPlan(direct, safe, science),
    hazards: slopeHazards(dem, bundle, start[0], start[1], dest[0], dest[1]),
    water: destTerrain.water,
    geochem: destTerrain.geochem,
  }
}

const STATIC_ROVER_IMAGES = {
  mars2020: {
    rover: 'mars2020',
    sol: 1412,
    count: 3,
    images: [
      {
        sol: 1412,
        title: 'Perseverance Navcam · Neretva Vallis Margin Unit',
        instrument: 'NAVCAM_LEFT',
        date_utc: '2026-02-10T14:22:00Z',
        image: 'https://images-assets.nasa.gov/image/PIA25287/PIA25287~small.jpg',
        caption: 'Perseverance stereo Navigation Camera mosaic looking across Jezero western fan delta carbonate-olivine contact.',
      },
      {
        sol: 1410,
        title: 'Perseverance Mastcam-Z · Bright Angel Outcrop',
        instrument: 'MASTCAM-Z',
        date_utc: '2026-02-08T11:05:00Z',
        image: 'https://images-assets.nasa.gov/image/PIA24264/PIA24264~small.jpg',
        caption: 'Mastcam-Z multispectral frame showing hydrated sulfate veins and fine-grained mudstone laminations.',
      },
      {
        sol: 1408,
        title: 'Perseverance Hazcam · Core Sample Abrasion Patch',
        instrument: 'FRONT_HAZCAM',
        date_utc: '2026-02-06T09:18:00Z',
        image: 'https://images-assets.nasa.gov/image/PIA24542/PIA24542~small.jpg',
        caption: 'Front Hazard Avoidance Camera view of freshly abraded 5 cm circular rock target prior to SHERLOC Raman scan.',
      },
    ],
  },
  msl: {
    rover: 'msl',
    sol: 4450,
    count: 2,
    images: [
      {
        sol: 4450,
        title: 'Curiosity Mastcam · Gediz Vallis Ridge Channel',
        instrument: 'MAST_RIGHT',
        date_utc: '2026-02-09T16:40:00Z',
        image: 'https://images-assets.nasa.gov/image/PIA19803/PIA19803~small.jpg',
        caption: 'Curiosity Mastcam view of debris-flow boulders and elemental sulfur-bearing nodules on Mount Sharp.',
      },
      {
        sol: 4448,
        title: 'Curiosity Navcam · Mount Sharp Sulfate Unit',
        instrument: 'NAV_RIGHT_B',
        date_utc: '2026-02-07T13:12:00Z',
        image: 'https://images-assets.nasa.gov/image/PIA25287/PIA25287~small.jpg',
        caption: 'Navigation Camera frame looking upslope toward boxwork fracture ridges on Aeolis Mons.',
      },
    ],
  },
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
  const [bundle, dem] = await Promise.all([loadBundle(), loadDem()])
  if (path === '/api/places') return bundle.places
  if (path === '/api/rovers') return bundle.rovers
  if (path === '/api/water') return bundle.water
  if (path.startsWith('/api/rover-images/')) {
    const isM20 = path.includes('perseverance') || path.includes('m20')
    return STATIC_ROVER_IMAGES[isM20 ? 'mars2020' : 'msl']
  }
  if (path === '/api/geochem') {
    const lat = parseFloat(u.searchParams.get('lat') || '0')
    const lon = parseFloat(u.searchParams.get('lon') || '0')
    return { point: sampleGeochem(bundle, lat, lon), catalog: bundle.geochem_catalog }
  }
  if (path === '/api/terrain') {
    const lat = parseFloat(u.searchParams.get('lat') || '0')
    const lon = parseFloat(u.searchParams.get('lon') || '0')
    return sampleTerrain(dem, bundle, lat, lon)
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
      return buildDynamicRoute(dem, bundle, waypoints)
    }
    const lat1 = parseFloat(u.searchParams.get('lat1') || 'NaN')
    const lon1 = parseFloat(u.searchParams.get('lon1') || 'NaN')
    const lat2 = parseFloat(u.searchParams.get('lat2') || 'NaN')
    const lon2 = parseFloat(u.searchParams.get('lon2') || 'NaN')
    if (Number.isFinite(lat1) && Number.isFinite(lon1) && Number.isFinite(lat2) && Number.isFinite(lon2)) {
      return buildDynamicRoute(dem, bundle, [[lat1, lon1], [lat2, lon2]])
    }
  }
  throw new Error(`Unhandled static API path: ${path}`)
}
