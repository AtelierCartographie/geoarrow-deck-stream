import { geoTransform, geoArea, type GeoStream } from 'd3-geo';

const HEMISPHERE = 2 * Math.PI;
const SPHERE = 4 * Math.PI;

// Spherical area (steradians) below which a ring is a sliver: zero-area holes come out of
// geoArea as ±1e-17 noise, so their winding cannot be decided, and they cover nothing
// (1e-15 sr is about 0.04 m² on Earth). Such rings are dropped.
const DEGENERATE_AREA = 1e-15;

/**
 * Rewinds polygon rings to d3-geo's convention: the exterior encloses less than a hemisphere,
 * and each hole is wound as the complement of the small area it cuts out.
 *
 * Each ring's winding is decided from its own spherical area, never from the other rings:
 * a hole that touches its exterior (enclaves) or has no area would otherwise flip the
 * exterior and turn the polygon into the whole sphere. Polygons larger than a hemisphere
 * are therefore not supported.
 */
export function createRewindStream(): { stream: (s: GeoStream) => GeoStream } {
  let ring: [number, number][] = [];
  let polygon: [number, number][][] | null = null;

  return geoTransform({
    polygonStart() {
      // @ts-ignore
      this.stream.polygonStart();
      polygon = [];
    },
    lineStart() {
      if (polygon) {
        ring = [];
        polygon.push(ring);
      } else {
        // @ts-ignore
        this.stream.lineStart();
      }
    },
    lineEnd() {
      if (!polygon) {
        // @ts-ignore
        this.stream.lineEnd();
      }
    },
    point(x, y) {
      if (polygon) {
        // geoArea needs GeoJSON rings, so every vertex is buffered as a pair.
        ring.push([x, y]);
      } else {
        // @ts-ignore
        this.stream.point(x, y);
      }
    },
    polygonEnd() {
      const rings = polygon ?? [];
      polygon = null;
      ring = [];

      for (let i = 0; i < rings.length; i++) {
        const current = rings[i];
        const start = current[0];
        const end = current[current.length - 1];
        // GeoJSON rings for d3 analysis must be closed; the closing vertex is not streamed.
        if (start && (start[0] !== end[0] || start[1] !== end[1])) {
          current.push([start[0], start[1]]);
        }

        const area = current.length < 4 ? 0 : geoArea({ type: 'Polygon', coordinates: [current] });
        const outward = area > HEMISPHERE;
        if (Math.min(area, SPHERE - area) < DEGENERATE_AREA) {
          // A degenerate exterior leaves nothing for its holes to cut: drop the whole polygon.
          if (i === 0) {
            rings.length = 0;
            break;
          }
          rings.splice(i--, 1);
          continue;
        }
        // Exterior: small side inward. Hole: d3 reads it as the complement, so the wide side.
        if (i === 0 ? outward : !outward) current.reverse();
      }

      for (const r of rings) {
        // @ts-ignore
        this.stream.lineStart();
        // Rings are closed above; lineEnd closes them again for d3.
        for (let j = 0; j < r.length - 1; j++) {
          // @ts-ignore
          this.stream.point(r[j][0], r[j][1]);
        }
        // @ts-ignore
        this.stream.lineEnd();
      }

      // @ts-ignore
      this.stream.polygonEnd();
    }
  });
}
