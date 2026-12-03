/**
 * Football legends - real career numbers from Wikidata (CC0).
 *
 * For each name in data/football/legends.json: find the footballer (occupation = association football player,
 * matching birth year), then read every "member of sports team" statement with its appearances (P1350) and goals
 * (P1351) qualifiers, the major individual awards (P166), birth date, height, country and positions.
 * Results are cached in data-raw/football/legends-wikidata.json (delete it or pass --refresh-legends to re-fetch).
 */
import fs from 'node:fs';

const UA = 'TheAuctionDataBuild/1.0 (open-source football auction game data script)';
const SPARQL = 'https://query.wikidata.org/sparql?format=json&query=';
const FOOTBALLER = 'Q937857';
// occupation: footballer, or (for a few greats Wikidata only lists as) coach/manager - plus at least one club membership
const IS_PLAYER = `VALUES ?occ { wd:Q937857 wd:Q628099 wd:Q41583 } ?p wdt:P106 ?occ . FILTER EXISTS { ?p wdt:P54 ?anyTeam }`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function getJson(url, tries = 7) {
  let last = '';
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
      if (r.status === 429 || r.status >= 500) {
        // rate limited / busy: wait as long as the server asks (or back off), then retry
        last = `HTTP ${r.status}`;
        await sleep(Math.max(+(r.headers.get('retry-after') || 0) * 1000, 3000 * (i + 1)));
        continue;
      }
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) { last = e.message; if (i === tries - 1) break; await sleep(2000 * (i + 1)); }
  }
  throw new Error(`Wikidata request failed after ${tries} tries (${last}): ${url.slice(0, 120)}`);
}
const sparql = q => getJson(SPARQL + encodeURIComponent(q)).then(j => j.results.bindings);
const qid = uri => uri.split('/').pop();

async function resolve(list, log) {
  const cands = {};
  // 1) one SPARQL query: footballers whose English label or alias is exactly the name
  const lit = s => JSON.stringify(s); // a JSON string is a valid SPARQL string literal
  for (let i = 0; i < list.length; i += 60) {
    const rows = await sparql(`SELECT ?name ?p WHERE { VALUES ?name { ${list.slice(i, i + 60).map(L => `${lit(L.name)}@en`).join(' ')} }
      ?p rdfs:label|skos:altLabel ?name . ${IS_PLAYER} }`);
    for (const r of rows) (cands[r.name.value] ||= []).push(qid(r.p.value));
  }
  // 2) the search API only for names no label/alias matched
  for (const L of list.filter(L => !cands[L.name]?.length)) {
    const j = await getJson(`https://www.wikidata.org/w/api.php?action=wbsearchentities&format=json&language=en&type=item&limit=12&search=${encodeURIComponent(L.name)}`);
    cands[L.name] = (j.search || []).map(s => s.id);
    await sleep(400);
  }
  // then pick the footballer born in the right year (most Wikipedia sitelinks if several)
  const all = [...new Set(Object.values(cands).flat())];
  const info = {};
  for (let i = 0; i < all.length; i += 150) {
    const rows = await sparql(`SELECT ?p ?dob ?links WHERE { VALUES ?p { ${all.slice(i, i + 150).map(x => 'wd:' + x).join(' ')} }
      ${IS_PLAYER} OPTIONAL { ?p wdt:P569 ?dob } OPTIONAL { ?p wikibase:sitelinks ?links } }`);
    for (const r of rows) info[qid(r.p.value)] = { year: r.dob ? +r.dob.value.slice(0, 4) : null, links: +(r.links?.value || 0) };
  }
  const out = {};
  for (const L of list) {
    const ok = (cands[L.name] || []).filter(id => info[id] && Math.abs((info[id].year ?? -99) - L.born) <= 1)
      .sort((a, b) => info[b].links - info[a].links);
    if (ok[0]) out[L.name] = ok[0]; else log(`legend not found on Wikidata: ${L.name} (${L.born})`);
  }
  return out;
}

async function details(ids) {
  const res = {};
  for (let i = 0; i < ids.length; i += 40) {
    const V = ids.slice(i, i + 40).map(x => 'wd:' + x).join(' ');
    const bio = await sparql(`SELECT ?p ?pLabel ?dob ?height ?csLabel ?citLabel ?posLabel ?links WHERE { VALUES ?p { ${V} }
      OPTIONAL { ?p wdt:P569 ?dob } OPTIONAL { ?p wikibase:sitelinks ?links } OPTIONAL { ?p p:P2048/psn:P2048/wikibase:quantityAmount ?height }
      OPTIONAL { ?p wdt:P1532 ?cs } OPTIONAL { ?p wdt:P27 ?cit } OPTIONAL { ?p wdt:P413 ?pos }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". } }`);
    for (const r of bio) {
      const d = (res[qid(r.p.value)] ||= { label: r.pLabel.value, teams: [], awards: [], positions: [], countries: [], citizenships: [] });
      if (r.dob && !d.dob) d.dob = r.dob.value.slice(0, 10);
      if (r.links) d.sitelinks = +r.links.value; // Wikipedia editions with an article: global standing
      if (r.height && !d.heightCm) d.heightCm = Math.round(+r.height.value * 100) || null; // metres, normalised
      if (r.csLabel && !d.countries.includes(r.csLabel.value)) d.countries.push(r.csLabel.value);
      if (r.citLabel && !d.citizenships.includes(r.citLabel.value)) d.citizenships.push(r.citLabel.value);
      if (r.posLabel && !d.positions.includes(r.posLabel.value)) d.positions.push(r.posLabel.value);
    }
    const teams = await sparql(`SELECT ?p ?team ?teamLabel ?apps ?goals ?start ?end WHERE { VALUES ?p { ${V} }
      ?p p:P54 ?st . ?st ps:P54 ?team . OPTIONAL { ?st pq:P1350 ?apps } OPTIONAL { ?st pq:P1351 ?goals }
      OPTIONAL { ?st pq:P580 ?start } OPTIONAL { ?st pq:P582 ?end }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". } }`);
    for (const r of teams) {
      const d = res[qid(r.p.value)]; if (!d) continue;
      d.teams.push({ team: r.teamLabel.value, id: qid(r.team.value), apps: r.apps ? +r.apps.value : null, goals: r.goals ? +r.goals.value : null,
        from: r.start ? +r.start.value.slice(0, 4) : null, to: r.end ? +r.end.value.slice(0, 4) : null });
    }
    const awards = await sparql(`SELECT ?p ?awLabel ?when WHERE { VALUES ?p { ${V} }
      ?p p:P166 ?st . ?st ps:P166 ?aw . OPTIONAL { ?st pq:P585 ?when }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". } }`);
    for (const r of awards) {
      const d = res[qid(r.p.value)]; if (!d) continue;
      d.awards.push({ award: r.awLabel.value, year: r.when ? +r.when.value.slice(0, 4) : null });
    }
    await sleep(300);
  }
  // heights are sometimes stored in cm; normalise anything implausible
  for (const d of Object.values(res)) if (d.heightCm && (d.heightCm < 150 || d.heightCm > 210)) d.heightCm = d.heightCm > 1000 ? Math.round(d.heightCm / 100) : null;
  return res;
}

export async function fetchLegends(list, cacheFile, { refresh = false, offline = false, log = console.log } = {}) {
  const cache = fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : { ids: {}, data: {} };
  const need = list.filter(L => !cache.ids[L.name]);
  if ((need.length || refresh) && !offline) {
    log(`legends: resolving ${refresh ? list.length : need.length} names on Wikidata…`);
    Object.assign(cache.ids, await resolve(refresh ? list : need, log));
    const ids = Object.values(cache.ids).filter(id => refresh || !cache.data[id]);
    if (ids.length) Object.assign(cache.data, await details(ids));
    cache.fetchedAt = new Date().toISOString();
    fs.writeFileSync(cacheFile, JSON.stringify(cache));
  }
  return list.map(L => ({ ...L, qid: cache.ids[L.name] || null, wd: cache.data[cache.ids[L.name]] || null })).filter(L => L.wd);
}

// ---------------------------------------------------------------- turning Wikidata statements into numbers
const YOUTH = /under-|\bU-?\d{2}\b|youth|olympic|\bB\b national|national B|\bB team\b|amateur|reserves|\bII\b| B$| C$|Atlètic|Castilla|Primavera|Jong |academy|juniors?\b/i;
const NATIONAL = /national (association )?football team|men's national/i;

export function careerFromWikidata(d) {
  const clubs = [], intl = [];
  for (const t of d.teams) {
    if (YOUTH.test(t.team)) continue;
    (NATIONAL.test(t.team) ? intl : clubs).push(t);
  }
  // the same club can be listed twice (league-only and all competitions): keep the larger numbers per club
  // goalkeepers' "goals" are stored as goals conceded (negative numbers): not goals scored
  for (const t of [...clubs, ...intl]) if (t.goals != null && t.goals < 0) t.goals = 0;
  const per = {};
  for (const t of clubs) {
    const k = t.id;
    const cur = per[k];
    if (!cur || (t.apps || 0) > (cur.apps || 0)) per[k] = { ...t };
  }
  const clubList = Object.values(per);
  const apps = clubList.reduce((a, t) => a + (t.apps || 0), 0);
  const goals = clubList.reduce((a, t) => a + (t.goals || 0), 0);
  const nt = intl.sort((a, b) => (b.apps || 0) - (a.apps || 0))[0] || null;
  const years = [...clubList, ...intl].flatMap(t => [t.from, t.to]).filter(Boolean);
  return {
    apps, goals, gpg: apps ? goals / apps : 0,
    caps: nt?.apps || 0, intlGoals: nt?.goals || 0, nationalTeam: nt?.team || null,
    clubs: clubList.filter(t => t.apps).sort((a, b) => (b.apps || 0) - (a.apps || 0)).map(t => t.team),
    span: years.length ? [Math.min(...years), Math.max(...years)] : null,
  };
}

/** Major individual awards and their weight (Wikidata labels). Each statement = one win. */
export const MAJOR_AWARDS = [
  [/^Ballon d'Or$/i, 5, "Ballon d'Or"],
  [/FIFA World Player of the Year|The Best FIFA Men's Player|FIFA Ballon d'Or/i, 4, 'FIFA World Player'],
  [/World Cup Golden Ball/i, 3, 'World Cup Golden Ball'],
  [/Yashin Trophy|IFFHS World's Best Goalkeeper|Best FIFA Goalkeeper/i, 2.5, 'Best goalkeeper in the world'],
  [/UEFA (Men's )?Player of the Year|UEFA Club Footballer of the Year|UEFA Best Player in Europe/i, 2.5, 'UEFA Player of the Year'],
  [/European Golden Shoe|European Golden Boot/i, 2, 'European Golden Shoe'],
  [/World Cup Golden Boot|World Cup top scorer/i, 2, 'World Cup Golden Boot'],
  [/South American Footballer of the Year|African Footballer of the Year|Asian Footballer of the Year|CAF .*Player of the Year/i, 1.5, 'Continental Footballer of the Year'],
  [/World Soccer .*Player of the Year|Onze d'Or|Guerin d'Oro/i, 1.5, 'World Soccer / Onze d\'Or'],
  [/Ballon d'Or Dream Team|FIFA 100|World Team of the 20th Century|FIFA World Cup Dream Team/i, 2, 'All-time team'],
  [/FIFA World Cup All-Star Team|FIFPRO World ?11|UEFA Team of the Year|FIFA FIFPro World XI/i, 0.4, 'Team of the year / tournament'],
  [/Golden Foot/i, 0.6, 'Golden Foot'],
];
export function awardsScore(d) {
  let score = 0; const list = {};
  for (const a of d.awards) {
    const m = MAJOR_AWARDS.find(([re]) => re.test(a.award));
    if (!m) continue;
    score += m[1];
    list[m[2]] = (list[m[2]] || 0) + 1;
  }
  return { score, list };
}
