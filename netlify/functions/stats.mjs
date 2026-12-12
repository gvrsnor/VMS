import { basics, call, arr } from "./data.mjs";

// Seizoenstotaal per speler volgens de VTTL (alle enkelmatchen van het seizoen, ook buiten de ploegcompetitie).
// Aparte functie, zodat de hoofdpagina niet moet wachten op één aanvraag per speler.
const memo = new Map(); // blijft bewaard zolang de functie "warm" is, zodat een volgende aanroep verder gaat waar deze stopte
const BUDGET_MS = 7000, BATCH = 8;

const members = (r) => arr(r && (r.MemberEntries || r.MembersEntries));
function tally(results) {
  let w = 0, l = 0;
  for (const x of arr(results)) {
    const sf = Number(x.SetFor), sa = Number(x.SetAgainst), res = String(x.Result || "");
    const won = /^[VW]/i.test(res) ? true : /^[DL]/i.test(res) ? false : sf > sa;
    won ? w++ : l++;
  }
  return { w, l };
}

export default async (req) => {
  const t0 = Date.now();
  const out = (body, status = 200, cache = "public, s-maxage=3600, stale-while-revalidate=86400") =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "Netlify-CDN-Cache-Control": cache } });
  try {
    const { client, season, clubId } = await basics();
    const list = members(await call(client, "GetMembers", { Club: clubId, Season: season })).map((m) => String(m.UniqueIndex));
    if (new URL(req.url).searchParams.has("debug")) {
      const r = await call(client, "GetMembers", { Season: season, UniqueIndex: Number(list[0]), WithResults: true });
      const m = members(r)[0] || {};
      return out({ season, membersCount: list.length, keys: Object.keys(r), memberKeys: Object.keys(m), resultCount: arr(m.ResultEntries).length, firstResult: arr(m.ResultEntries)[0] || null, tally: tally(m.ResultEntries) }, 200, "no-store");
    }
    const todo = list.filter((id) => !(memo.get(id) && memo.get(id).season === season));
    for (let i = 0; i < todo.length && Date.now() - t0 < BUDGET_MS; i += BATCH) {
      await Promise.all(todo.slice(i, i + BATCH).map(async (id) => {
        try {
          const r = await call(client, "GetMembers", { Season: season, UniqueIndex: Number(id), WithResults: true });
          memo.set(id, { season, ...tally((members(r)[0] || {}).ResultEntries) });
        } catch { /* deze speler volgende keer opnieuw proberen */ }
      }));
    }
    const stats = {};
    for (const id of list) { const m = memo.get(id); if (m && m.season === season) stats[id] = { w: m.w, l: m.l }; }
    const partial = Object.keys(stats).length < list.length;
    return out({ season, stats, partial, total: list.length }, 200, partial ? "public, s-maxage=30" : undefined);
  } catch (e) {
    return out({ error: String((e && e.message) || e) }, 502, "no-store");
  }
};

export const config = { path: "/api/stats" };
