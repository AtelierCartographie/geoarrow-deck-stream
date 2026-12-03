import { describe, it, expect } from "vitest";
import { geoArea, geoMercator, geoPath, type GeoStream } from "d3-geo";
import { createRewindStream } from "../rewind.js";

type Ring = [number, number][];

// Real basemap polygons, as stored (RFC 7946: exterior counterclockwise, holes clockwise).
const FIXTURES: Record<string, Ring[]> = {
  // Val de San Lorenzo (ES, INE 24185): the enclave hole shares its first vertex with the exterior.
  "an enclave hole touching the exterior (ES 24185)": [
    [[-6.159284,42.447988],[-6.167022,42.431214],[-6.206767,42.399681],[-6.214889,42.378634],[-6.176014,42.356522],[-6.155131,42.36695],[-6.146526,42.376516],[-6.136416,42.373245],[-6.100588,42.399831],[-6.107255,42.421424],[-6.086842,42.441337],[-6.143056,42.452459],[-6.159284,42.447988]],
    [[-6.146526,42.376516],[-6.187681,42.39418],[-6.149268,42.413595],[-6.126391,42.40247],[-6.146526,42.376516]],
  ],
  // ES 31046: a triangular hole touching the exterior — half its vertices sit on the boundary.
  "a triangular hole touching the exterior (ES 31046)": [
    [[-2.145594,42.583406],[-2.147707,42.58126],[-2.16562,42.573098],[-2.158175,42.559517],[-2.144725,42.556977],[-2.127029,42.582014],[-2.090276,42.607052],[-2.134754,42.591754],[-2.145594,42.583406]],
    [[-2.147707,42.58126],[-2.141818,42.573453],[-2.153378,42.571054],[-2.147707,42.58126]],
  ],
  // CA 4710003: the first hole touches the exterior, the second does not.
  "a first hole touching the exterior, a second one inside (CA 4710003)": [
    [[-103.270157,51.121987],[-103.280202,51.387014],[-103.704285,51.387291],[-103.690523,51.12173],[-103.363797,51.121708],[-103.270157,51.121987]],
    [[-103.363797,51.121708],[-103.3814,51.128512],[-103.363792,51.13329],[-103.363797,51.121708]],
    [[-103.495286,51.161396],[-103.504511,51.166228],[-103.504434,51.174179],[-103.480869,51.173422],[-103.480938,51.166239],[-103.492785,51.167894],[-103.495286,51.161396]],
  ],
};

// IRIS 914710103 (2026, before khartis-basemaps#18): a zero-area hole lying on the exterior.
const ZERO_AREA_HOLE: Ring[] = [
  [[2.176024789,48.696671501],[2.176022788,48.696659129],[2.176004232,48.696544404],[2.175971089,48.696339494],[2.175937946,48.696134584],[2.175904804,48.695929674],[2.175871661,48.695724764],[2.175860968,48.695658656],[2.175816681,48.695384841],[2.175343873,48.692461645],[2.178270753,48.692011409],[2.180624346,48.691987124],[2.18793757,48.692979816],[2.192673859,48.693866491],[2.192356492,48.696907334],[2.192431955,48.698794981],[2.190519115,48.698768523],[2.187873796,48.699008696],[2.187394115,48.698397372],[2.184969492,48.698165851],[2.184719111,48.698362928],[2.182989955,48.697800606],[2.176024789,48.696671501]],
  [[2.175816681,48.695384841],[2.1759189,48.69538998],[2.17606595,48.695397371],[2.175816681,48.695384841]],
];

const reversed = (rings: Ring[]): Ring[] => rings.map((r) => [...r].reverse());
const relativeError = (actual: number, expected: number) => Math.abs(actual - expected) / expected;
const smallArea = (r: Ring) => {
  const a = geoArea({ type: "Polygon", coordinates: [r] });
  return Math.min(a, 4 * Math.PI - a);
};

function rewind(rings: Ring[], downstream: (sink: GeoStream) => GeoStream = (s) => s): Ring[] {
  const collected: Ring[] = [];
  let current: Ring = [];
  const sink = {
    point(x: number, y: number) { current.push([x, y]); },
    lineStart() { current = []; },
    lineEnd() { current.push(current[0]); collected.push(current); },
    polygonStart() {}, polygonEnd() {}, sphere() {},
  } as GeoStream;
  const stream = createRewindStream().stream(downstream(sink));
  stream.polygonStart();
  for (const r of rings) { stream.lineStart(); for (const [x, y] of r) stream.point(x, y); stream.lineEnd(); }
  stream.polygonEnd();
  return collected;
}

const windings = (rings: Ring[]) => [
  ["RFC 7946 winding", rings],
  ["d3 winding", reversed(rings)],
] as const;

describe("createRewindStream", () => {
  describe.each(Object.entries(FIXTURES))("%s", (_, rings) => {
    it.each(windings(rings))("keeps the polygon minus its holes (%s)", (_, input) => {
      const out = rewind(input as Ring[]);
      expect(out).toHaveLength(rings.length);
      const expected = smallArea(rings[0]) - rings.slice(1).reduce((s, r) => s + smallArea(r), 0);
      expect(relativeError(geoArea({ type: "Polygon", coordinates: out }), expected)).toBeLessThan(1e-6);
    });

    it.each(windings(rings))("stays small once projected (%s)", (_, input) => {
      const projection = geoMercator();
      const out = rewind(input as Ring[], (sink) => projection.stream(sink));
      const [[x0, y0], [x1, y1]] = geoPath().bounds({ type: "MultiLineString", coordinates: out });
      expect(x1 - x0).toBeLessThan(5);
      expect(y1 - y0).toBeLessThan(5);
    });
  });

  it.each(windings(ZERO_AREA_HOLE))("drops a zero-area hole and keeps the exterior small (%s)", (_, input) => {
    const out = rewind(input as Ring[]);
    expect(out).toHaveLength(1);
    expect(relativeError(geoArea({ type: "Polygon", coordinates: out }), smallArea(ZERO_AREA_HOLE[0]))).toBeLessThan(1e-6);
  });

  it("drops a polygon whose exterior has no area", () => {
    // Three vertices on one meridian, a great circle: the ring encloses nothing.
    const sliver: Ring = [[2, 48], [2, 48.1], [2, 48.2], [2, 48]];
    expect(rewind([sliver])).toHaveLength(0);
  });
});
