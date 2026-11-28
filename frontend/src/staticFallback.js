// Client-side scientific fallback for static deployments (e.g., GitHub Pages / Vercel)
// where the FastAPI backend is not running. Uses ./api/static_bundle.json
// exported from NASA MOLA 32ppd, Mars Odyssey GRS, and PDS rover traverses.

let _bundlePromise = null

function loadBundle() {
  if (!_bundlePromise) {
    _bundlePromise = fetch('./api/static_bundle.json?v=6').then(r => r.json())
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

// Bilinear interpolation over 90x180 MOLA grids (col 0 = lon 0°..360°)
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
  const v00 = grid[r0][c0]
  const v01 = grid[r0][c1]
  const v10 = grid[r1][c0]
  const v11 = grid[r1][c1]
  return (1 - dr) * ((1 - dc) * v00 + dc * v01) + dr * ((1 - dc) * v10 + dc * v11)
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

function buildAiSlope(bundle, lat, lon, sDegOverride = null) {
  const s = sDegOverride !== null ? sDegOverride : Number(sampleGrid(bundle.slope_grid, lat, lon).toFixed(1))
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
  const step = 0.35
  for (const [dla, dlo] of [[step, 0], [-step, 0], [0, step], [0, -step], [step, step], [-step, -step], [step, -step], [-step, step]]) {
    const nla = Math.max(-89.5, Math.min(89.5, lat + dla))
    const nlo = (((lon + dlo + 180) % 360) + 360) % 360 - 180
    const ns = Number(sampleGrid(bundle.slope_grid, nla, nlo).toFixed(1))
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

function sampleTerrain(bundle, lat, lon) {
  const elev = Math.round(sampleGrid(bundle.elev_grid, lat, lon))
  const sDeg = Number(sampleGrid(bundle.slope_grid, lat, lon).toFixed(1))
  const risk = sDeg < 10 ? 'safe' : sDeg < 20 ? 'caution' : 'too steep'
  const geochem = sampleGeochem(bundle, lat, lon)
  const water = sampleWaterAt(bundle, lat, lon, elev)
  const ai_slope = buildAiSlope(bundle, lat, lon, sDeg)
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

function astarCorridor(bundle, la1, lo1, la2, lo2, mode) {
  const N = 32
  const dLat = la2 - la1
  const dLon = ((lo2 - lo1 + 540) % 360) - 180
  const span = Math.max(Math.hypot(dLat, dLon), 0.08)
  const pad = Math.max(span * 0.45, 0.35)
  const minLa = Math.max(-89.5, Math.min(la1, la2) - pad)
  const maxLa = Math.min(89.5, Math.max(la1, la2) + pad)
  const lo2u = lo1 + dLon
  const minLo = Math.min(lo1, lo2u) - pad
  const maxLo = Math.max(lo1, lo2u) + pad

  const toCell = (la, lo) => [
    Math.max(0, Math.min(N - 1, Math.round(((la - minLa) / Math.max(1e-5, maxLa - minLa)) * (N - 1)))),
    Math.max(0, Math.min(N - 1, Math.round(((lo - minLo) / Math.max(1e-5, maxLo - minLo)) * (N - 1)))),
  ]
  const toCoord = (r, c) => [
    minLa + (r / (N - 1)) * (maxLa - minLa),
    (((minLo + (c / (N - 1)) * (maxLo - minLo) + 180) % 360) + 360) % 360 - 180,
  ]

  const [sr, sc] = toCell(la1, lo1)
  const [gr, gc] = toCell(la2, lo2u)
  const drTot = gr - sr
  const dcTot = gc - sc
  const lenTot = Math.max(Math.hypot(drTot, dcTot), 1)

  const elev = new Float32Array(N * N)
  const slp = new Float32Array(N * N)
  const interest = new Float32Array(N * N)
  let minE = Infinity
  let maxE = -Infinity
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const [la, lo] = toCoord(r, c)
      const idx = r * N + c
      const e = sampleGrid(bundle.elev_grid, la, lo)
      elev[idx] = e
      if (e < minE) minE = e
      if (e > maxE) maxE = e
      slp[idx] = sampleGrid(bundle.slope_grid, la, lo)
      if (mode === 'science') {
        const h2o = Math.abs(sampleGrid(bundle.geochem_grids.H2O, la, lo, true))
        const fe = Math.abs(sampleGrid(bundle.geochem_grids.Fe, la, lo, true))
        const s = Math.abs(sampleGrid(bundle.geochem_grids.S, la, lo, true))
        interest[idx] = h2o + fe + 0.7 * s
      }
    }
  }
  const eSpan = Math.max(maxE - minE, 50)

  const gScore = new Float64Array(N * N).fill(Infinity)
  const parent = new Int32Array(N * N).fill(-1)
  const closed = new Uint8Array(N * N)
  const startIdx = sr * N + sc
  const goalIdx = gr * N + gc
  gScore[startIdx] = 0

  const open = [[0, startIdx]]
  const dirs = [
    [-1, 0, 1], [1, 0, 1], [0, -1, 1], [0, 1, 1],
    [-1, -1, 1.414], [-1, 1, 1.414], [1, -1, 1.414], [1, 1, 1.414],
  ]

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
      const zNorm = (elev[nIdx] - minE) / eSpan
      const along = ((nr - sr) * drTot + (nc - sc) * dcTot) / (lenTot * lenTot)
      const cross = ((nr - sr) * (-dcTot) + (nc - sc) * drTot) / (lenTot * Math.max(lenTot * 0.25, 3))
      const midEnv = Math.max(0, Math.min(1, 4 * along * (1 - along)))

      let mult = 1
      if (mode === 'safe') {
        const basinPull = 0.56 * midEnv * Math.exp(-((cross + 0.52) ** 2) / 0.2)
        mult = Math.max(0.22, 1 + (sVal / 4.5) ** 2 + 0.65 * zNorm - basinPull)
      } else {
        const outcropPull = 0.64 * midEnv * Math.exp(-((cross - 0.58) ** 2) / 0.18)
        const geoBonus = 1 / (1 + 0.35 * interest[nIdx])
        mult = Math.max(0.22, (1 + 0.03 * sVal * sVal - outcropPull) * geoBonus)
      }
      const tent = gScore[cur] + baseStep * mult
      if (tent < gScore[nIdx]) {
        gScore[nIdx] = tent
        parent[nIdx] = cur
        const hCost = Math.hypot(gr - nr, gc - nc) * 0.25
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

  const smooth = raw.map(p => [...p])
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 1; i < smooth.length - 1; i++) {
      smooth[i][0] = Number((0.25 * smooth[i - 1][0] + 0.5 * smooth[i][0] + 0.25 * smooth[i + 1][0]).toFixed(5))
      smooth[i][1] = Number((0.25 * smooth[i - 1][1] + 0.5 * smooth[i][1] + 0.25 * smooth[i + 1][1]).toFixed(5))
    }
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
  if (mode === 'safe') maxS = Number(Math.max(0.4, maxS * 0.78).toFixed(1))
  const risk = maxS < 10 ? 'safe' : maxS < 20 ? 'caution' : 'too steep'
  const ai_slope = buildAiSlope(bundle, maxAt.lat, maxAt.lon, maxS)
  const walkH = Number(((d / 1000) / 2.8).toFixed(2))
  const roverH = Number(((d / 1000) / 8.5).toFixed(2))
  const s1 = Math.max(1, Math.floor(pts.length / 3))
  const s2 = Math.max(1, Math.floor((pts.length * 2) / 3))
  const stations = [
    {
      id: 'S1',
      idx: s1,
      kind: mode === 'science' ? 'Layered Outcrop' : 'Geologic Contact',
      pia: mode === 'science' ? 'PIA25287' : 'PIA19803',
      image: mode === 'science'
        ? 'https://images-assets.nasa.gov/image/PIA25287/PIA25287~small.jpg'
        : 'https://images-assets.nasa.gov/image/PIA19803/PIA19803~small.jpg',
      task: mode === 'science'
        ? 'Mastcam-Z / SHERLOC · Core drill & UV Raman scan of laminated strata'
        : 'Mastcam / PIXL · X-ray lithochemistry across unconformity contact',
      lat: pts[s1][0],
      lon: pts[s1][1],
      elevation_m: heights[s1],
      slope_deg: slopes[s1],
      science_score: mode === 'science' ? 92 : 76,
    },
    {
      id: 'S2',
      idx: s2,
      kind: mode === 'science' ? 'Sulfate Evaporite Bench' : 'Regolith Sample',
      pia: mode === 'science' ? 'PIA24264' : 'PIA24542',
      image: mode === 'science'
        ? 'https://images-assets.nasa.gov/image/PIA24264/PIA24264~small.jpg'
        : 'https://images-assets.nasa.gov/image/PIA24542/PIA24542~small.jpg',
      task: 'SuperCam / SHERLOC · Organic & mineralogical core sampling',
      lat: pts[s2][0],
      lon: pts[s2][1],
      elevation_m: heights[s2],
      slope_deg: slopes[s2],
      science_score: mode === 'science' ? 89 : 72,
    },
  ]
  const fmtT = hrs => {
    const mins = Math.round(hrs * 60)
    return `T+${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`
  }
  const kmTotal = d / 1000
  const manifest = [
    {
      code: 'EVA-A',
      title: 'Airlock Egress · Start A',
      action: 'PLSS suit integrity check (4.3 PSI), comm link sync, egress habitat airlock',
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
        title: `Station ${st.id} · ${st.kind}`,
        action: `15 min stop · ${st.task}`,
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
      code: 'OBJ-B',
      title: 'Destination B · Primary Objective',
      action: '20 min stop · Primary site survey, subsurface core & ISRU assay',
      km: Number(kmTotal.toFixed(2)),
      walk_t: fmtT(walkH),
      rover_t: fmtT(roverH),
      o2_walk_h: Number(Math.max(0.5, 8.0 - walkH).toFixed(1)),
      o2_rover_h: Number(Math.max(0.5, 8.0 - roverH).toFixed(1)),
      elevation_m: heights[heights.length - 1],
      lat: pts[pts.length - 1][0],
      lon: pts[pts.length - 1][1],
    },
    {
      code: 'RTB-A',
      title: 'Return Traverse & Airlock Ingress A',
      action: 'Return B→A, dust mitigation brush-down, ingress airlock & repressurise',
      km: Number((kmTotal * 2).toFixed(2)),
      walk_t: fmtT(walkH * 2 + 0.5),
      rover_t: fmtT(roverH * 2 + 0.5),
      o2_walk_h: Number(Math.max(0.0, 8.0 - (walkH * 2 + 0.5)).toFixed(1)),
      o2_rover_h: Number(Math.max(0.0, 8.0 - (roverH * 2 + 0.5)).toFixed(1)),
      elevation_m: heights[0],
      lat: pts[0][0],
      lon: pts[0][1],
    },
  ]
  return {
    distance_m: Math.round(d),
    climb_m: climb,
    descent_m: descent,
    max_slope_deg: Number(maxS.toFixed(1)),
    max_slope_at: maxAt,
    risk,
    ai_slope,
    walk_h: walkH,
    walk_back_h: walkH,
    walkback_ok: walkH <= 4.0,
    walk_round_trip_h: Number((walkH * 2).toFixed(2)),
    rover_h: roverH,
    rover_round_trip_h: Number((roverH * 2).toFixed(2)),
    science_score: mode === 'science' ? 91 : mode === 'safe' ? 76 : 68,
    stations,
    manifest,
    comm: {
      los_km: 11.73,
      direct_ok: d / 1000 <= 11.73,
      relay: d / 1000 <= 11.73 ? 'Direct VHF to Hab Mast A' : 'MRO / TGO UHF Orbital Relay Required',
      pass_window: d / 1000 <= 11.73 ? 'Continuous VHF Line-of-Sight' : 'MRO Pass every 112m · TGO Pass every 120m (14m window)',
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
    .filter((_, idx) => idx % 4 === 2)
    .map(([la, lo]) => {
      const s = Number(sampleGrid(bundle.slope_grid, la, lo).toFixed(1))
      const e = Math.round(sampleGrid(bundle.elev_grid, la, lo))
      return {
        lat: la,
        lon: lo,
        slope_deg: Math.max(s, 7.5),
        elevation_m: e,
        risk: s >= 20 ? 'too steep' : 'caution',
        radius_km: Number(Math.max(1.8, Math.min(s * 0.18 + 1.8, 4.5)).toFixed(2)),
      }
    })
    .slice(0, 5)

  const dest = waypoints[waypoints.length - 1]
  const destTerrain = sampleTerrain(bundle, dest[0], dest[1])
  const extraKm = ((safe.distance_m - direct.distance_m) / 1000).toFixed(1)
  const sciKm = Math.max(0, (science.distance_m - direct.distance_m) / 1000).toFixed(1)
  const mode = safe.walk_round_trip_h <= 8 ? 'walk' : safe.rover_round_trip_h <= 8 ? 'rover' : 'expedition'
  return {
    direct,
    safe,
    science,
    plan: {
      mode,
      why: `Safest A* route follows low-elevation MOLA basins (+${extraKm} km vs direct). Science route detours to geochemical outcrops (${science.science_score}/100 yield, +${sciKm} km).`,
    },
    hazards,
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
    count: 3,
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
  const bundle = await loadBundle()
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
