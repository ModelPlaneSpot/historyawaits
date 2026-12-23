import geoIndex from '@/data/generated/geoIndex.json'

export interface Admin0Feature extends GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> {
  id?: string | number
  properties: { name: string }
}

const CCN3_TO_ENTITY: Record<string, string> = geoIndex.byCcn3
const NAME_TO_ENTITY: Record<string, string> = geoIndex.byName

/** The game entity a Natural Earth country outline belongs to. */
export function resolveEntityIdForAdmin0(f: Admin0Feature): string | null {
  if (f.id !== undefined && CCN3_TO_ENTITY[String(f.id)]) return CCN3_TO_ENTITY[String(f.id)]
  if (NAME_TO_ENTITY[f.properties.name]) return NAME_TO_ENTITY[f.properties.name]
  return null
}
