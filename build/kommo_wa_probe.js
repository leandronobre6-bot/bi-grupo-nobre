// build/kommo_wa_probe.js - PROBE (so leitura): procura na API da Kommo algum dado de custo/uso do WhatsApp.
// Nao altera nada. Segredo: KOMMO_TOKEN. Roda no GitHub Actions (alcanca a Kommo).
const TOKEN = process.env.KOMMO_TOKEN;
const KOMMO = 'https://gruponobre.kommo.com';
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function kget(pathq) {
  for (let t = 1; t <= 4; t++) {
    await sleep(t === 1 ? 150 : 200 * t);
    try {
      const r = await fetch(KOMMO + pathq, { headers: { Authorization: 'Bearer ' + TOKEN, Accept: 'application/json' } });
      if (r.status === 429) { await sleep(1500); continue; }
      const txt = await r.text();
      let j; try { j = JSON.parse(txt); } catch { j = { _raw: txt.slice(0, 200) }; }
      return { status: r.status, j };
    } catch (e) { if (t === 4) return { status: -1, j: { _erro: String(e).slice(0, 120) } }; }
  }
}
function resumo(j) {
  if (!j || typeof j !== 'object') return String(j);
  const top = Object.keys(j).filter(k => k !== '_links');
  let emb = '';
  if (j._embedded) emb = ' _embedded:{' + Object.keys(j._embedded).map(k => k + '=' + (Array.isArray(j._embedded[k]) ? j._embedded[k].length : 'obj')).join(',') + '}';
  return 'chaves=[' + top.join(',') + ']' + emb;
}
async function main() {
  if (!TOKEN) throw new Error('Falta KOMMO_TOKEN');
  const alvos = [
    '/api/v4/account?with=amojo_id,amojo_rights,version,entity_names,datetime_settings,drive_url',
    '/api/v4/account?with=paid_account_info,amojo_id',
    '/api/v4/sources',
    '/api/v4/sources?with=services',
    '/api/v4/chats/templates',
    '/api/v4/leads/chats/templates',
    '/api/v4/salesbot',
    '/api/v4/account/subscription',
    '/api/v4/billing',
    '/api/v4/account/pay',
    '/api/v4/widgets',
    '/api/v4/calls',
  ];
  for (const a of alvos) {
    const { status, j } = await kget(a);
    console.log(`[${status}] ${a}  ->  ` + resumo(j) + (j && j.title ? ' | title=' + j.title : '') + (j && j.detail ? ' | ' + j.detail : ''));
    // Se a conta respondeu, imprime campos que cheiram a custo/plano/whatsapp
    if (/\/account/.test(a) && status === 200 && j) {
      const campos = Object.keys(j).filter(k => /(pay|plan|sub|whats|amojo|tarif|billing|balanc|cost|price)/i.test(k));
      if (campos.length) console.log('    campos de conta relevantes: ' + campos.join(', '));
      if (j.amojo_id) console.log('    amojo_id=' + j.amojo_id);
    }
    if (/sources/.test(a) && status === 200 && j && j._embedded && j._embedded.sources) {
      j._embedded.sources.slice(0, 12).forEach(s => console.log('    source: id=' + s.id + ' name=' + (s.name || '?') + ' type=' + (s.type || '?') + ' origin=' + (s.origin_code || s.external_id || '?')));
    }
  }
}
main().catch(e => { console.error('FALHA:', e && (e.stack || e.message || e)); process.exit(1); });
