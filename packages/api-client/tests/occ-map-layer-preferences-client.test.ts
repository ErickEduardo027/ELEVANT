import { describe, expect, it } from "vitest";
import {
  createElevantApiClient,
  ElevantApiError,
  isOccMapLayerKey,
  isOccMapLayerPreferences,
  isOccMapLayerVersion,
  normalizedOccMapLayerPreferencesSave,
  OCC_MAP_LAYER_SCREENS,
  type SaveOccMapLayerPreferencesCommand,
} from "../src";

// «Capas» of the OCC maps kept in the account (10 December 2026, ADR-0043): GET and PUT
// api/v1/me/preferences/occ-map-layers, always of the session's own account.
const key = "a0000000-0000-7000-8000-000000000010";
const path = "/api/v1/me/preferences/occ-map-layers";
const version = "AAAAAAAAB9E=";
const empty = { general: {}, screens: {}, version: null, updatedAt: null };
const saved = {
  general: { "traffic.labels": true, weather: false },
  screens: { monitoreo: { "references.airports": false }, panorama: { "weather.radar": true } },
  version,
  updatedAt: "2026-12-10T15:51:17.123+00:00",
};
const problem = (status: number, body: Record<string, unknown>) =>
  Response.json({ title: "x", status, ...body }, { status, headers: { "content-type": "application/problem+json" } });

type Call = { url: string; method: string; headers: Headers; body: string };

function client(answers: Response[], calls: Call[] = []) {
  return createElevantApiClient({ baseUrl: "https://api.example.test", getAccessToken: () => "token",
    fetch: async (input, init) => {
      calls.push({ url: String(input).replace("https://api.example.test", ""), method: init?.method ?? "GET",
        headers: new Headers(init?.headers), body: String(init?.body ?? "") });
      return answers.shift()!;
    } });
}

describe("OCC map layers kept in the account", () => {
  it("reads the set of the session's account: empty until the first save, then with its version", async () => {
    const calls: Call[] = [];
    const api = client([Response.json(empty), Response.json(saved)], calls);
    await expect(api.getOccMapLayerPreferences()).resolves.toEqual(empty);
    await expect(api.getOccMapLayerPreferences()).resolves.toEqual(saved);
    expect(calls[0]).toMatchObject({ method: "GET", url: path });
    expect(calls[0]!.headers.get("authorization")).toBe("Bearer token");
    // A null screen (OpenAPI nullable) and the keys left out read the same.
    expect(isOccMapLayerPreferences({ ...saved, screens: { ...saved.screens, posiciones: null } })).toBe(true);
    expect(isOccMapLayerPreferences({ general: {}, screens: {} })).toBe(true);
  });

  it("refuses an answer that is not exactly the contract", async () => {
    const api = client([Response.json({ ...saved, extra: 1 })]);
    await expect(api.getOccMapLayerPreferences()).rejects.toMatchObject({ kind: "malformed-response", status: 200 });
    const manyLayers = Object.fromEntries(Array.from({ length: 49 }, (_, index) => [`layer${index}`, true]));
    for (const answer of [
      { ...saved, screens: { mapa: { traffic: true } } },
      { ...saved, general: { Traffic: true } },
      { ...saved, general: { "a.b.c.d.e": true } },
      { ...saved, general: { traffic: "true" } },
      { ...saved, general: manyLayers },
      { ...saved, screens: [] },
      { ...saved, version: "AB==" },
      { ...saved, updatedAt: "ayer" },
      // Version and date come together, and nothing is chosen while nothing is saved.
      { ...saved, updatedAt: null },
      { ...empty, version },
      { ...empty, general: { traffic: true } },
      { ...empty, screens: { panorama: { traffic: true } } },
    ]) expect(isOccMapLayerPreferences(answer)).toBe(false);
  });

  it("answers 404 from an older API, so the web keeps its local copy", async () => {
    const api = client([new Response(null, { status: 404 })]);
    const error = await api.getOccMapLayerPreferences().catch(failure => failure);
    expect(error).toBeInstanceOf(ElevantApiError);
    expect(error).toMatchObject({ kind: "http", status: 404 });
  });

  it("saves the whole set with the key, the version read and a canonical body", async () => {
    const calls: Call[] = [];
    const api = client([Response.json(saved), Response.json(saved)], calls);
    const command: SaveOccMapLayerPreferencesCommand = {
      expectedVersion: version,
      general: { weather: false, "traffic.labels": true },
      screens: { panorama: { "weather.radar": true }, monitoreo: { "references.airports": false }, posiciones: {},
        planificacion: null },
    };
    await expect(api.saveOccMapLayerPreferences(command, key)).resolves.toEqual(saved);
    expect(calls[0]).toMatchObject({ method: "PUT", url: path });
    expect(calls[0]!.headers.get("idempotency-key")).toBe(key);
    expect(calls[0]!.headers.get("content-type")).toBe("application/json");
    // Keys in ordinal order and the screens without choices left out: the same choices always give the same body.
    expect(calls[0]!.body).toBe(JSON.stringify({ expectedVersion: version,
      general: { "traffic.labels": true, weather: false },
      screens: { monitoreo: { "references.airports": false }, panorama: { "weather.radar": true } } }));
    // A retry of the same intent sends the same key and the same body.
    await api.saveOccMapLayerPreferences({ ...command, screens: { monitoreo: { "references.airports": false },
      panorama: { "weather.radar": true } } }, key);
    expect(calls[1]!.body).toBe(calls[0]!.body);
    expect(calls[1]!.headers.get("idempotency-key")).toBe(key);
  });

  it("sends the first save without a version and clears a scope with an empty one", () => {
    expect(normalizedOccMapLayerPreferencesSave({ expectedVersion: null, general: {}, screens: {} }))
      .toEqual({ expectedVersion: null, general: {}, screens: {} });
    const { expectedVersion: _left, ...withoutVersion } = { expectedVersion: null, general: { traffic: true },
      screens: {} };
    expect(normalizedOccMapLayerPreferencesSave(withoutVersion as unknown as SaveOccMapLayerPreferencesCommand))
      .toEqual({ expectedVersion: null, general: { traffic: true }, screens: {} });
  });

  it("refuses a save answer without the version of the next one", async () => {
    const api = client([Response.json(empty)]);
    await expect(api.saveOccMapLayerPreferences({ expectedVersion: null, general: {}, screens: {} }, key))
      .rejects.toMatchObject({ kind: "malformed-response", status: 200 });
  });

  it("explains a refusal by its code and the reasons it knows", async () => {
    const api = client([
      problem(409, { code: "version_conflict" }),
      problem(400, { code: "invalid_preferences", reasons: ["invalid_layer_key", "too_many_layers", "otra_cosa"] }),
      problem(409, { code: "idempotency_conflict" }),
      problem(403, { code: "forbidden" }),
    ]);
    const command = { expectedVersion: version, general: { traffic: true }, screens: {} };
    await expect(api.saveOccMapLayerPreferences(command, key)).rejects.toMatchObject({ status: 409,
      code: "version_conflict" });
    const invalid = await api.saveOccMapLayerPreferences(command, key).catch(failure => failure);
    expect(invalid).toBeInstanceOf(ElevantApiError);
    expect(invalid).toMatchObject({ status: 400, code: "invalid_preferences",
      reasons: ["invalid_layer_key", "too_many_layers"] });
    await expect(api.saveOccMapLayerPreferences(command, key)).rejects.toMatchObject({ status: 409,
      code: "idempotency_conflict" });
    await expect(api.getOccMapLayerPreferences()).rejects.toMatchObject({ status: 403, code: "forbidden" });
  });

  it("refuses a malformed command before calling the API", async () => {
    const calls: Call[] = [];
    const api = client([], calls);
    const valid = { expectedVersion: null, general: { traffic: true }, screens: {} };
    const tooMany = Object.fromEntries(Array.from({ length: 49 }, (_, index) => [`layer${index}`, true]));
    for (const command of [
      { ...valid, extra: true },
      { ...valid, expectedVersion: "AB==" },
      { ...valid, expectedVersion: " AAAAAAAAB9E=" },
      { ...valid, expectedVersion: "x".repeat(68) },
      { expectedVersion: null, screens: {} },
      { expectedVersion: null, general: {} },
      { ...valid, general: { "Traffic": true } },
      { ...valid, general: { "traffic..labels": true } },
      { ...valid, general: { [`a${"b".repeat(40)}`]: true } },
      { ...valid, general: { traffic: 1 } },
      { ...valid, general: tooMany },
      { ...valid, screens: { mapa: { traffic: true } } },
      { ...valid, screens: { monitoreo: { traffic: null } } },
      { ...valid, screens: { monitoreo: [] } },
    ]) {
      expect(() => normalizedOccMapLayerPreferencesSave(command as unknown as SaveOccMapLayerPreferencesCommand))
        .toThrow(TypeError);
    }
    await expect(api.saveOccMapLayerPreferences(valid, "no-es-una-clave")).rejects.toThrow(TypeError);
    expect(calls).toHaveLength(0);
  });

  it("names the screens, the keys and the versions the API keeps", () => {
    expect(OCC_MAP_LAYER_SCREENS).toEqual(["panorama", "monitoreo", "posiciones", "planificacion"]);
    for (const layer of ["traffic", "traffic.labels", "weather.radar", "a.b.c.d", "layer48", "x".repeat(40)])
      expect(isOccMapLayerKey(layer)).toBe(true);
    for (const layer of ["", "Traffic", "1traffic", "traffic.", ".traffic", "a.b.c.d.e", "traffic-labels",
      "x".repeat(41), 7]) expect(isOccMapLayerKey(layer)).toBe(false);
    for (const value of [version, "AA==", "AAA=", "AAAA"]) expect(isOccMapLayerVersion(value)).toBe(true);
    for (const value of ["", "AB==", "AAB=", "AAAAA", "AA", "AA=", "AAAAAAAAB9E", `${"AAAA".repeat(16)}AA==`, null])
      expect(isOccMapLayerVersion(value)).toBe(false);
  });
});
