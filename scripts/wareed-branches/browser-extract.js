// TRACED (8 Dec 2026): Wareed branch directory extractor. RUN IN A NORMAL BROWSER on https://wareed.com.sa/our-branches/
// (DevTools console or browser automation). Wareed's site refuses non-browser clients, so nothing here is meant for a
// server or a script that imitates a browser. Read-only and polite: one request at a time, a short pause between them.
//
// It reads two things Wareed publishes on that page:
//   1. The regional branch widget data (`var DATA = {...}` in the page): regions, cities, Arabic + English names, short
//      addresses and each branch's Google Place ID. This is the directory the page counts.
//   2. The WP Store Locator behind the map: the list of published stores (/wp-json/wp/v2/wpsl_stores), and each store's
//      details from admin-ajax `store_search` (coordinates, plus-code address, postal code). The locator returns at most
//      10 stores within 50 km per query, so it is queried at each known store position (SEEDS, from the 7 Dec 2026 map
//      sweep); every published store ID must be found, otherwise the result says which are missing.
// Result: window.__wareedRaw (an object) and the returned summary. scripts/wareed-branches/build.mjs turns the saved raw
// JSON into docs/wareed/wareed-branches.json, .csv and WAREED-BRANCH-VERIFICATION.md.
(async () => {
  const SEEDS = '26391,24.8481,46.6662;26410,24.7374,46.7813;26412,24.6894,46.8516;26417,24.8609,46.8428;26422,24.8253,46.6146;26424,24.5372,46.6908;26429,24.7471,46.8236;26436,24.7819,46.7718;26444,24.8738,46.6163;26464,24.8074,46.7564;26492,24.6319,46.5651;26503,25.8950,45.3970;26507,24.7643,46.6934;26509,24.5918,46.6504;26511,24.5844,46.5832;26513,24.8056,46.8911;26515,24.5745,46.7686;26517,24.6936,46.7018;26519,24.6980,46.7715;26520,26.3147,44.8231;26522,24.7787,46.6289;26526,24.5478,46.6488;26527,26.3044,44.8021;26529,24.5863,46.6211;26532,24.7471,46.5787;26534,26.4043,43.9139;26536,26.0698,43.9821;26538,26.1472,43.6513;26541,26.0046,43.7366;26544,25.2296,45.2622;26546,25.2396,45.2459;26548,24.5451,44.4443;26550,23.9004,42.9113;26552,25.1878,44.6011;26553,24.1466,47.3594;26558,24.1523,47.2773;26561,23.9956,47.1371;26564,23.4911,46.8817;26566,22.2928,46.7230;26567,24.0513,45.2633;26572,24.4721,46.2724;26574,25.2846,45.8617;26576,25.5643,47.1590;26578,20.4423,44.8642;26805,25.8631,43.5128;29689,27.4709,41.6774;29736,20.4740,45.5750;29894,28.4182,45.9783;29903,27.5503,41.6971;29909,24.5579,46.7939;33192,21.6597,39.1232;34616,21.7756,39.1042;36333,21.7421,39.1908;36336,21.5936,39.2382;38254,21.6597,39.1232;38256,21.6087,39.2108;41173,27.5502,41.6971;42873,26.4813,50.0466;44984,21.2844,40.4451;46479,21.2556,40.4087;47938,21.3542,39.8939;47940,21.3768,39.7928;47942,21.4728,39.9404;52500,18.2791,42.7264;52906,16.9113,42.5469;52991,21.5542,39.2859;54057,25.3558,49.6096;54806,24.7655,46.8033;54808,24.6173,46.7453'
    .split(';').map((s) => s.split(',').map(Number));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const script = [...document.scripts].find((x) => x.textContent.includes('var DATA'));
  if (!script) throw new Error('branch widget data not found: open https://wareed.com.sa/our-branches/ first');
  const t = script.textContent; const start = t.indexOf('{', t.indexOf('var DATA'));
  let depth = 0; let end = -1; let inStr = false; let esc = false;
  for (let k = start; k < t.length; k++) {
    const ch = t[k];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true; else if (ch === '{') depth++; else if (ch === '}' && --depth === 0) { end = k; break; }
  }
  const DATA = JSON.parse(t.slice(start, end + 1));
  const heading = Object.fromEntries([...document.body.innerText.matchAll(/(منطقة الرياض|المنطقة الوسطى|المنطقة الغربية|المنطقة الشرقية|المنطقة الشمالية|المنطقة الجنوبية)\s*\((\d+)\)/g)].map((m) => [m[1], Number(m[2])]));
  const rest = await (await fetch('/wp-json/wp/v2/wpsl_stores?per_page=100')).json();
  const cats = await (await fetch('/wp-json/wp/v2/wpsl_store_category?per_page=100')).json();
  const loc = {};
  for (const [, lat, lng] of SEEDS) {
    const q = new URLSearchParams({ action: 'store_search', lang: 'ar', lat: String(lat), lng: String(lng), max_results: '10', search_radius: '5' });
    for (const s of (await (await fetch(`/wp-admin/admin-ajax.php?${q}`)).json()) ?? []) {
      loc[s.id] = { id: s.id, store: s.store, lat: s.lat, lng: s.lng, address: s.address, address2: s.address2, city: s.city, zip: s.zip,
        url: /^https:\/\/maps\.app\.goo\.gl\/[A-Za-z0-9]+$/.test(s.url ?? '') ? s.url : '', phone: s.phone ?? '' };
    }
    await sleep(300);
  }
  window.__wareedRaw = {
    retrieved_at: new Date().toISOString(), page: location.href, heading, regions: DATA.regions,
    cities: Object.fromEntries(Object.entries(DATA.cities).map(([k, c]) => [k, { ar: c.ar, en: c.en, b: c.b.map((b) => ({ n: b.n, ne: b.ne, a: b.a, ae: b.ae, p: b.p })) }])),
    locator: Object.values(loc), published_store_ids: rest.map((r) => r.id),
    store_categories: Object.fromEntries(rest.map((r) => [r.id, r.wpsl_store_category ?? []])),
    category_names: Object.fromEntries(cats.map((c) => [c.id, c.name])),
  };
  return { branches: Object.values(DATA.cities).reduce((a, c) => a + c.b.length, 0), locator: Object.keys(loc).length, published: rest.length, missing: rest.map((r) => r.id).filter((id) => !loc[id]) };
})();
