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
  const from = Math.floor(new Date('2026-11-29T00:00:00-03:00') / 1000), ev = {};
  for (const tipo of ['sale_field_changed', 'lead_status_changed', 'entity_responsible_changed']) {
    let n = 0; for (let p = 1; p <= 400; p++) {
      const j = await get(`/api/v4/events?limit=100&page=${p}&filter[type][]=${tipo}&filter[created_by][]=0&filter[entity]=lead&filter[created_at][from]=${from}`);
      const es = (j._embedded && j._embedded.events) || []; n += es.length;
      for (const e of es) {
        const b = (e.value_before || [])[0] || {}, a = (e.value_after || [])[0] || {};
        let x; if (tipo[0] === 's') { if (!b.sale_field_value) continue; x = ['v', b.sale_field_value.sale, a.sale_field_value && a.sale_field_value.sale]; }
        else if (tipo[0] === 'l') { x = ['s', b.lead_status && b.lead_status.id, a.lead_status && a.lead_status.id]; if (x[2] !== 142) continue; }
        else x = ['r', b.responsible_user && b.responsible_user.id, a.responsible_user && a.responsible_user.id];
        (ev[e.entity_id] = ev[e.entity_id] || []).push([e.created_at, ...x]);
      }
      if (!(j._links && j._links.next)) break;
    } console.log(tipo + ': ' + n + ' eventos');
  }
  const ids = Object.keys(ev), leads = {}, cts = {};
  for (let i = 0; i < ids.length; i += 50) for (const l of ((await get('/api/v4/leads?with=contacts&limit=250&' + ids.slice(i, i + 50).map(x => 'filter[id][]=' + x).join('&')))._embedded || {}).leads || []) leads[l.id] = l;
  const cid = [...new Set(Object.values(leads).flatMap(l => l._embedded.contacts.map(c => c.id)))];
  for (let i = 0; i < cid.length; i += 50) for (const c of ((await get('/api/v4/contacts?limit=250&' + cid.slice(i, i + 50).map(x => 'filter[id][]=' + x).join('&')))._embedded || {}).contacts || []) cts[c.id] = (c.custom_fields_values || []).filter(f => f.field_code === 'PHONE').flatMap(f => f.values.map(v => chave(v.value))).filter(Boolean);
  let okc = 0, sumiu = 0; const br = t => new Date((t - 10800) * 1000).toISOString().slice(5, 16);
  for (const id of ids) {
    const l = leads[id]; if (!l) { if (ev[id].some(e => e[1] !== 'r')) sumiu++; continue; }
    const h = ev[id].sort((a, b) => a[0] - b[0]); if (!h.some(e => e[1] !== 'r') && l.status_id !== 142) continue;
    const f = l._embedded.contacts.flatMap(c => cts[c.id] || []); if (f.some(k => comp[k])) { okc++; continue; }
    console.log('SEM COMPRADOR ' + JSON.stringify({ id: +id, st: l.status_id, pi: l.pipeline_id, val: l.price, u: l.responsible_user_id, fones: f.length, cr: br(l.created_at), fec: l.closed_at ? br(l.closed_at) : '', h: h.map(e => [br(e[0]), ...e.slice(1)].join(' ')) }));
  }
  console.log('RESUMO: com comprador no Setti=' + okc + ' | leads que nao existem mais=' + sumiu);
})().catch(e => { console.error('FALHA ' + e.message); process.exit(1); });
