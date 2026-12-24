// Auditoria SO LEITURA (24/12/2026): acha leads que o robo antigo alterou sem serem do comprador do Setti.
// Repo publico: imprime apenas IDs de lead, valores e IDs de vendedor. Nunca nome ou telefone.
const T = process.env.KOMMO_TOKEN, SK = process.env.SETTI_KEY, K = 'https://gruponobre.kommo.com';
const dg = s => String(s || '').replace(/\D/g, ''); const semDDI = s => { const d = dg(s); return d.length > 11 && d.startsWith('55') ? d.slice(2) : d; };
const chave = s => { const d = semDDI(s); return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : ''; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function get(p) { for (let t = 1; t <= 5; t++) { await sleep(220 * t); try { const r = await fetch(K + p, { headers: { Authorization: 'Bearer ' + T } }); if (r.status === 204) return {}; if (r.status === 200) return await r.json(); if (t === 5) throw new Error('HTTP ' + r.status); } catch (e) { if (t === 5) throw e; } } }
(async () => {
  const comp = {};
  for (const [a, b] of [['10/01/2026', '10/31/2026'], ['11/01/2026', '11/30/2026'], ['12/01/2026', '12/31/2026']]) {
    const r = await fetch(`https://educacional24x7.com.br/advance4/api/v1/educacional/pacotescurso/listar?cod_unidade=1&dt_fechamento_ini=${a}&dt_fechamento_fim=${b}`, { headers: { 'X-Api-Key': SK } });
    if (!r.ok) throw new Error('Setti ' + r.status); const d = (await r.json()).data || []; console.log('Setti ' + a + ': ' + d.length);
    for (const p of d) { const c = p.comprador || {}; for (const f of [c.celular, c.telefone]) { const k = chave(f); if (k) (comp[k] = comp[k] || []).push(1); } }
  }
  const from = Math.floor(new Date('2026-11-29T00:00:00-03:00') / 1000), ev = {}, leads = {}, cts = {};
  for (const P of [13666616, 13717480, 14214880, 12843076, 14607980, 14703676]) for (let p = 1; p <= 40; p++) {
    const j = await get(`/api/v4/leads?with=contacts&limit=250&page=${p}&filter[statuses][0][pipeline_id]=${P}&filter[statuses][0][status_id]=142&filter[updated_at][from]=${from}`);
    for (const l of (j._embedded && j._embedded.leads) || []) { leads[l.id] = l; ev[l.id] = []; } if (!(j._links && j._links.next)) break;
  }
  const ids = Object.keys(ev); console.log('Vendas ganhas mexidas desde 29/11: ' + ids.length + ' eventos');
  const cid = [...new Set(Object.values(leads).flatMap(l => l._embedded.contacts.map(c => c.id)))];
  for (let i = 0; i < cid.length; i += 50) for (const c of ((await get('/api/v4/contacts?limit=250&' + cid.slice(i, i + 50).map(x => 'filter[id][]=' + x).join('&')))._embedded || {}).contacts || []) cts[c.id] = (c.custom_fields_values || []).filter(f => f.field_code === 'PHONE').flatMap(f => f.values.map(v => chave(v.value))).filter(Boolean);
  let okc = 0, sumiu = 0; const br = t => new Date((t - 10800) * 1000).toISOString().slice(5, 16);
  for (const id of ids) {
    const l = leads[id]; if (!l) { if (ev[id].some(e => e[1] !== 'r')) sumiu++; continue; }
    const h = ev[id].sort((a, b) => a[0] - b[0]); 
    const f = l._embedded.contacts.flatMap(c => cts[c.id] || []); if (f.some(k => comp[k])) { okc++; continue; }
    const je = await get('/api/v4/events?limit=100&filter[entity]=lead&filter[entity_id][]=' + id + '&filter[created_at][from]=' + from + '&filter[type][]=sale_field_changed&filter[type][]=lead_status_changed&filter[type][]=entity_responsible_changed&filter[type][]=lead_added');
    for (const e of ((je._embedded && je._embedded.events) || []).sort((x, y) => x.created_at - y.created_at)) { const g = v => { v = (v || [])[0] || {}; return v.sale_field_value ? v.sale_field_value.sale : v.lead_status ? v.lead_status.id : v.responsible_user ? v.responsible_user.id : ''; }; h.push([e.created_at, 'por' + e.created_by, e.type.slice(0, 12), g(e.value_before), g(e.value_after)]); }
    if (!h.some(e => e[1] === 'por0')) { okc += 0; continue; }
    console.log('SEM COMPRADOR ' + JSON.stringify({ id: +id, st: l.status_id, pi: l.pipeline_id, val: l.price, u: l.responsible_user_id, fones: f.length, cr: br(l.created_at), fec: l.closed_at ? br(l.closed_at) : '', h: h.map(e => [br(e[0]), ...e.slice(1)].join(' ')) }));
  }
  console.log('RESUMO: com comprador no Setti=' + okc + ' | leads que nao existem mais=' + sumiu);
})().catch(e => { console.error('FALHA ' + e.message); process.exit(1); });
