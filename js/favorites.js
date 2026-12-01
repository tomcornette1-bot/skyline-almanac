/* Favorite places, shared by Weather Field and Skyline Almanac.
 *
 * A favorite is { name, region, country, countryCode?, zip?, lat?, lon? }: a ZIP code or a
 * searched place such as "Salem, South Carolina". The list is kept in this
 * browser's storage and, when the app runs inside the Personal Hub and the
 * owner is signed in, also on the hub (/api/weather/favorites). The hub copy
 * is what makes favorites survive a cleared browser and show up on every
 * device. The same file lives in both app repos; keep the copies identical.
 */
(function () {
  "use strict";
  const API = "/api/weather/favorites";
  const LOCAL_KEY = "weather-favorites";
  const MERGED_KEY = "weather-favorites-merged";
  const PENDING_KEY = "weather-favorites-pending";
  const DEFAULTS = [
    { name: "Winchester", region: "Virginia", country: "United States", zip: "22601" },
    { name: "Washington, DC", region: "District of Columbia", country: "United States", zip: "20001" },
  ];

  function read(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; }
  }
  function write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; }
  }

  function clean(f) {
    if (!f || typeof f !== "object") return null;
    const name = typeof f.name === "string" ? f.name.trim() : "";
    const zip = /^\d{5}$/.test(f.zip) ? f.zip : "";
    const lat = Number(f.lat), lon = Number(f.lon);
    const coords = f.lat != null && f.lon != null && Number.isFinite(lat) && Number.isFinite(lon);
    if (!name || (!zip && !coords)) return null;
    const out = { name, region: typeof f.region === "string" ? f.region : "", country: typeof f.country === "string" ? f.country : "" };
    if (zip) out.zip = zip;
    if (/^[A-Za-z]{2}$/.test(f.countryCode)) out.countryCode = f.countryCode.toUpperCase();
    if (coords) { out.lat = Math.round(lat * 1e4) / 1e4; out.lon = Math.round(lon * 1e4) / 1e4; }
    return out;
  }
  function idOf(p) {
    if (!p) return "";
    if (/^\d{5}$/.test(p.zip)) return p.zip;
    const lat = Number(p.lat), lon = Number(p.lon);
    return Number.isFinite(lat) && Number.isFinite(lon) ? lat.toFixed(2) + "," + lon.toFixed(2) : "";
  }
  function cleanList(list) {
    const seen = new Set(), out = [];
    (Array.isArray(list) ? list : []).forEach((f) => {
      const c = clean(f), id = idOf(c);
      if (c && id && !seen.has(id)) { seen.add(id); out.push(c); }
    });
    return out;
  }

  // Lists saved by earlier versions: Weather Field kept [{zip, name}],
  // Skyline Almanac kept [{zip, label: "Winchester, VA"}].
  function legacy() {
    const wf = read("weather-field-favorite-zips"), sky = read("skyline:favorites");
    if (!Array.isArray(wf) && !Array.isArray(sky)) return null;
    const fromSky = (Array.isArray(sky) ? sky : []).map((f) => {
      const parts = String((f && f.label) || "").split(",").map((s) => s.trim());
      return { zip: f && f.zip, name: parts[0], region: parts.slice(1).join(", ") };
    });
    return (Array.isArray(wf) ? wf : []).concat(fromSky);
  }

  /* opts: { onChange: (list, note) => void } */
  function create(opts) {
    opts = opts || {};
    let list, onlyDefaults = false;
    if (Array.isArray(read(LOCAL_KEY))) list = cleanList(read(LOCAL_KEY));
    else { const old = legacy(); onlyDefaults = !old; list = cleanList(old || DEFAULTS); }
    let online = false; // the hub answered for the signed-in owner
    const changed = (note) => opts.onChange && opts.onChange(list.slice(), note || "");

    async function request(method, payload) {
      const res = await fetch(API, {
        method,
        credentials: "same-origin",
        headers: payload ? { "Content-Type": "application/json" } : {},
        body: payload ? JSON.stringify(payload) : undefined,
      });
      if (!res.ok) throw new Error("favorites " + res.status);
      const data = await res.json();
      if (!data || !("favorites" in data)) throw new Error("favorites: unexpected reply");
      return data.favorites;
    }
    async function push() {
      if (!online) return false;
      try {
        list = cleanList(await request("PUT", { favorites: list }));
        write(LOCAL_KEY, list);
        try { localStorage.removeItem(PENDING_KEY); } catch (e) {}
        return true;
      } catch (e) {
        write(PENDING_KEY, true); // send this browser's list next time the hub answers
        return false;
      }
    }

    async function sync() {
      let remote;
      try { remote = await request("GET"); } catch (e) { return; } // not in the hub, or not signed in
      online = true;
      if (remote == null || read(PENDING_KEY)) {
        await push(); // first time, or a change that didn't reach the hub: send this browser's list
      } else if (!read(MERGED_KEY) && !onlyDefaults) {
        // First sync in this browser: keep places saved here before syncing existed.
        const merged = cleanList(cleanList(remote).concat(list));
        list = merged;
        if (merged.length !== remote.length) await push();
      } else {
        list = cleanList(remote);
      }
      write(MERGED_KEY, true);
      write(LOCAL_KEY, list);
      changed();
    }

    if (!onlyDefaults) write(LOCAL_KEY, list);
    sync();

    return {
      idOf,
      list: () => list.slice(),
      find: (id) => list.find((f) => idOf(f) === id) || null,
      has: (p) => !!idOf(p) && list.some((f) => idOf(f) === idOf(p)),
      /* Adds or removes a place. Resolves to { saved, note }. */
      async toggle(place) {
        const id = idOf(place);
        if (!id) return { saved: false, note: "This place can't be saved." };
        const had = list.some((f) => idOf(f) === id);
        if (had) list = list.filter((f) => idOf(f) !== id);
        else { const c = clean(place); if (c) list = list.concat([c]); }
        const local = write(LOCAL_KEY, list);
        changed();
        const synced = await push();
        let note = had ? "Removed from favorites." : "Saved to favorites.";
        if (online && !synced) note += " Couldn't reach the hub, so this is saved in this browser only for now.";
        else if (!online && !local) note = "This browser blocked saving. Favorites can't be kept here.";
        changed(note);
        return { saved: !had, note };
      },
    };
  }

  window.WeatherFavorites = { create, idOf };
})();
