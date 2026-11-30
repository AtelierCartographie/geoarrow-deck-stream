import { describe, it, expect } from "vitest";
import { geoMercator, geoPath, type GeoStream } from "d3-geo";
import { createRewindStream } from "../rewind.js";

type Ring = [number, number][];

// Val de San Lorenzo (ES, INE 24185): the enclave hole shares its first vertex with the exterior.
const exterior: Ring = [[-6.159284,42.447988],[-6.167022,42.431214],[-6.206767,42.399681],[-6.214889,42.378634],[-6.176014,42.356522],[-6.155131,42.36695],[-6.146526,42.376516],[-6.136416,42.373245],[-6.100588,42.399831],[-6.107255,42.421424],[-6.086842,42.441337],[-6.143056,42.452459],[-6.159284,42.447988]];
const hole: Ring = [[-6.146526,42.376516],[-6.187681,42.39418],[-6.149268,42.413595],[-6.126391,42.40247],[-6.146526,42.376516]];

function rewoundBounds(rings: Ring[]) {
  const projection = geoMercator();
  const bounds = geoPath().bounds; // planar bounds of the projected output
  const collected: Ring[] = [];
  let current: Ring = [];
  const sink = {
    point(x: number, y: number) { current.push([x, y]); },
    lineStart() { current = []; },
    lineEnd() { current.push(current[0]); collected.push(current); },
    polygonStart() {}, polygonEnd() {}, sphere() {},
  } as GeoStream;
  const stream = createRewindStream(true).stream(projection.stream(sink));
  stream.polygonStart();
  for (const r of rings) { stream.lineStart(); for (const [x, y] of r) stream.point(x, y); stream.lineEnd(); }
  stream.polygonEnd();
  return bounds({ type: "MultiLineString", coordinates: collected });
}

describe("createRewindStream", () => {
  it.each([
    ["RFC 7946 winding", [exterior, hole]],
    ["d3 winding", [[...exterior].reverse(), [...hole].reverse()]],
  ] as const)("keeps a polygon whose hole touches the exterior small (%s)", (_, rings) => {
    const [[x0, y0], [x1, y1]] = rewoundBounds(rings as unknown as Ring[]);
    expect(x1 - x0).toBeLessThan(5);
    expect(y1 - y0).toBeLessThan(5);
  });
});
