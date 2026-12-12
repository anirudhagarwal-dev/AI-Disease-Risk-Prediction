import type { VercelRequest, VercelResponse } from '@vercel/node';

async function fetchNearbyFromOSM(
  latNum: number,
  lngNum: number,
  radiusNum: number,
  type: string,
  keyword?: string
) {
  const amenityMap: Record<string, string> = {
    doctor: 'doctors|clinic|hospital',
    hospital: 'hospital',
    clinic: 'clinic|doctors',
    pharmacy: 'pharmacy',
  };
  const amenityFilter = amenityMap[type.toLowerCase()] || 'hospital|clinic|doctors|pharmacy';
  const clampedRadius = Math.min(Math.max(radiusNum, 500), 25000);

  try {
    const query = `[out:json][timeout:10];(node["amenity"~"${amenityFilter}"](around:${clampedRadius},${latNum},${lngNum});way["amenity"~"${amenityFilter}"](around:${clampedRadius},${latNum},${lngNum}););out center 25;`;
    const r = await fetch('https://overpass.private.coffee/api/interpreter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ data: query }).toString(),
    });
    if (r.ok) {
      const osm = (await r.json()) as {
        elements?: Array<{
          id: number;
          type: string;
          lat?: number;
          lon?: number;
          center?: { lat: number; lon: number };
          tags?: Record<string, string>;
        }>;
      };
      const results = (osm.elements || [])
        .map((el) => {
          const elLat = el.lat ?? el.center?.lat;
          const elLng = el.lon ?? el.center?.lon;
          const tags = el.tags || {};
          const name = tags.name || tags['name:en'] || `${(tags.amenity || type).replace('_', ' ')} Facility`;
          if (!elLat || !elLng) return null;
          if (keyword && !`${name} ${tags.amenity || ''} ${tags.healthcare || ''}`.toLowerCase().includes(keyword.toLowerCase())) {
            return null;
          }
          const addrParts = [tags['addr:housenumber'], tags['addr:street'], tags['addr:suburb'] || tags['addr:city'], tags['addr:state']].filter(Boolean);
          return {
            place_id: `osm_${el.type}_${el.id}`,
            name,
            vicinity: addrParts.length > 0 ? addrParts.join(', ') : (tags['addr:full'] || `${Number(elLat).toFixed(4)}, ${Number(elLng).toFixed(4)}`),
            geometry: { location: { lat: Number(elLat), lng: Number(elLng) } },
            types: [tags.amenity || type],
            formatted_phone_number: tags.phone || tags['contact:phone'] || undefined,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);
      if (results.length > 0) {
        return { status: 'OK', source: 'openstreetmap-overpass', results: results.slice(0, 20) };
      }
    }
  } catch (err) {
    console.warn('Overpass fallback failed:', err);
  }

  const searchTerm = keyword || (type === 'doctor' ? 'clinic' : type || 'hospital');
  const deltaLat = clampedRadius / 111320;
  const deltaLng = clampedRadius / (111320 * Math.max(0.2, Math.cos((latNum * Math.PI) / 180)));
  const viewbox = `${(lngNum - deltaLng).toFixed(5)},${(latNum + deltaLat).toFixed(5)},${(lngNum + deltaLng).toFixed(5)},${(latNum - deltaLat).toFixed(5)}`;
  const nomUrl = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(searchTerm)}&format=json&limit=20&viewbox=${encodeURIComponent(viewbox)}&bounded=1`;
  const nomRes = await fetch(nomUrl, { headers: { 'User-Agent': 'HealthPredictAI/1.0' } });
  const nomData = (await nomRes.json()) as Array<{ place_id: number; name?: string; display_name?: string; lat: string; lon: string; type?: string }>;
  const results = (Array.isArray(nomData) ? nomData : []).map((item) => ({
    place_id: `nom_${item.place_id}`,
    name: item.name || String(item.display_name || '').split(',')[0] || 'Healthcare Center',
    vicinity: item.display_name || '',
    geometry: { location: { lat: Number(item.lat), lng: Number(item.lon) } },
    types: [item.type || type],
  }));
  return { status: results.length > 0 ? 'OK' : 'ZERO_RESULTS', source: 'openstreetmap-nominatim', results };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const GOOGLE_MAPS_API_KEY = process.env.GOOGLE_MAPS_API_KEY || process.env.GOOGLE_API_KEY;
    const { lat, lng, radius = '5000', type = 'doctor', keyword } = req.query;

    if (!lat || !lng) {
      return res.status(400).json({ error: 'lat,lng required' });
    }

    const latNum = Number(lat);
    const lngNum = Number(lng);
    const radiusNum = Number(radius) || 5000;
    const typeStr = String(type);
    const keywordStr = keyword ? String(keyword) : undefined;

    if (GOOGLE_MAPS_API_KEY) {
      try {
        const qs = new URLSearchParams({
          location: `${latNum},${lngNum}`,
          radius: String(radiusNum),
          type: typeStr,
          key: GOOGLE_MAPS_API_KEY,
        });
        if (keywordStr) qs.set('keyword', keywordStr);
        const url = `https://maps.googleapis.com/maps/api/place/nearbysearch/json?${qs.toString()}`;
        const response = await fetch(url);
        const data = (await response.json()) as { status?: string };
        if (data?.status === 'OK' || data?.status === 'ZERO_RESULTS') {
          return res.status(200).json(data);
        }
      } catch (googleErr) {
        console.warn('Google Places failed, falling back to OSM:', googleErr);
      }
    }

    const osmData = await fetchNearbyFromOSM(latNum, lngNum, radiusNum, typeStr, keywordStr);
    return res.status(200).json(osmData);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Places proxy failed';
    return res.status(500).json({ error: message });
  }
}
