// Robo de conciliacao Setti -> Kommo (Grupo Nobre)
// Roda no GitHub Actions (a nuvem do GitHub alcanca Setti e Kommo).
// Segredos (env): SETTI_KEY, KOMMO_TOKEN (token longa duracao do Kommo), DRY_RUN ("true"=so mostra, nao escreve).
// Regra (decisao do CEO 29/11/2026): toda venda FECHADA no Setti vira GANHO no Kommo, funil Comercial,
// vendedor igual ao Setti (Leandro Nobre e Julio = "Grupo Nobre"), valor do Setti (POS = so a inscricao vl_matricula).
// Cliente com varias vendas = 1 lead com a soma. Secretaria fica de fora. Cliente com varios leads abertos:
// marca o mais recente como ganho e os demais abertos como perdido.

const DRY = (process.env.DRY_RUN ?? 'true') !== 'false';
const SETTI_KEY = process.env.SETTI_KEY;
const KOMMO_TOKEN = process.env.KOMMO_TOKEN;
const KOMMO = 'https://gruponobre.kommo.com';
const SETTI = 'https://educacional24x7.com.br/advance4/api/v1';
const COMERCIAL = 13666616;
const SALES_PIPES = new Set([13666616, 13717480, 14214880, 12843076, 14632276, 14607980, 14703676]);

function sellerId(vn) {
  vn = (vn || '').toUpperCase();
  if (vn.includes('BIANCA')) return 15365844;
  if (vn.includes('MYRLA')) return 15886440;
  if (vn.includes('LEANDRO MARTINS')) return 15584044;
  if (vn.includes('ANA')) return 15365860;
  if (vn.includes('CAMILA')) return 14450519;
  if (vn.includes('MICHAEL')) return 15226992;
  if (vn.includes('LARISSA')) return 14575620;
  if (vn.includes('GUSTAVO')) return 14450515;
  if (vn.includes('JULIO') || vn.includes('LEANDRO NOBRE')) return 14254259; // Grupo Nobre
  if (vn.includes('SECRETARIA')) return 0; // excluir
  if (vn.includes('ISRAEL')) return 0; // administrativo, fora do BI e da conciliacao (decisao 17/12/2026)
  // demais vendedores: casa pelo nome com os usuarios do Kommo (ex.: Matheus, que saiu, mas as vendas dele continuam valendo)
  const ts = vn.split(/\s+/).filter(t => t.length > 2);
  for (const [id, nome] of USERS) { const un = nome.toUpperCase(); if (ts.length && un.split(/\s+/).filter(Boolean).every(t => ts.includes(t))) return id; }
  return -1;
}
let USERS = []; // [id, nome] dos usuarios do Kommo
const dg = s => String(s || '').replace(/\D/g, '');
const nn = n => (n && (n.nome || n.descricao)) || String(n);

async function setti(ini, fim) {
  const u = `${SETTI}/educacional/pacotescurso/listar?cod_unidade=1&status=3,5&dt_fechamento_ini=${ini}&dt_fechamento_fim=${fim}`;
  const r = await fetch(u, { headers: { 'X-Api-Key': SETTI_KEY } });
  if (!r.ok) throw new Error('Setti HTTP ' + r.status);
  const j = await r.json();
  return j.data || [];
}
async function kget(path) {
  const r = await fetch(KOMMO + path, { headers: { Authorization: 'Bearer ' + KOMMO_TOKEN, Accept: 'application/json' } });
  if (r.status === 204) return { _s: 204 };
  const j = await r.json().catch(() => ({})); j._s = r.status; return j;
}
async function kwrite(path, method, body) {
  if (DRY) return { _s: 'DRY' };
  const r = await fetch(KOMMO + path, { method, headers: { Authorization: 'Bearer ' + KOMMO_TOKEN, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({})); j._s = r.status; if (!r.ok) throw new Error('Kommo HTTP ' + r.status + ' ao gravar (' + method + ')');
  return j;
}
// Acha os leads SO dos contatos cujo telefone bate com o do cliente (ultimos 8 digitos + DDD).
// A busca de leads do Kommo tambem casa pelo telefone da EMPRESA e devolvia leads de outras pessoas.
// Qualquer resposta diferente de 200/204 lanca erro: nunca criar venda com base em busca que falhou.
const semDDI = s => { const d = dg(s); return d.length > 11 && d.startsWith('55') ? d.slice(2) : d; };
const mesmoFone = (a, b) => { a = semDDI(a); b = semDDI(b); return a.length >= 10 && b.length >= 10 && a.slice(0, 2) === b.slice(0, 2) && a.slice(-8) === b.slice(-8); };
async function lerTudo(path, chave) {
  const out = [];
  for (let p = 1; p <= 20; p++) {
    const j = await kget(path + '&limit=250&page=' + p);
    if (j._s === 204) return out;
    if (j._s !== 200) throw new Error('Kommo HTTP ' + j._s + ' na busca de ' + chave);
    out.push(...((j._embedded && j._embedded[chave]) || []));
    if (!(j._links && j._links.next)) return out;
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error('busca de ' + chave + ' com paginas demais');
}
const normNome = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim();
const idsDe = cts => [...new Set(cts.flatMap(c => ((c._embedded && c._embedded.leads) || []).map(l => l.id)))];
async function lerLeads(ids) {
  const leads = [];
  for (let i = 0; i < ids.length; i += 40) leads.push(...await lerTudo('/api/v4/leads?' + ids.slice(i, i + 40).map(x => 'filter[id][]=' + x).join('&'), 'leads'));
  return leads;
}
// Telefone digitado errado no Setti: antes de criar venda, procura contato com o MESMO nome completo (3+ palavras).
async function leadsPorNome(nome) {
  const n = normNome(nome); if (n.split(' ').length < 3) return [];
  const cts = (await lerTudo('/api/v4/contacts?with=leads&query=' + encodeURIComponent(nome), 'contacts')).filter(c => normNome(c.name) === n);
  return lerLeads(idsDe(cts));
}
async function leadsDoCliente(fone) {
  if (semDDI(fone).length < 10) throw new Error('telefone sem DDD no Setti');
  const cts = (await lerTudo('/api/v4/contacts?with=leads&query=' + encodeURIComponent(dg(fone).slice(-8)), 'contacts'))
    .filter(c => (c.custom_fields_values || []).some(f => f.field_code === 'PHONE' && f.values.some(v => mesmoFone(v.value, fone))));
  const leads = await lerLeads(idsDe(cts));
  if (cts.length && !leads.length) console.log('Contato ja existe sem lead: ' + cts.map(c => c.id).join(','));
  return leads;
}
const patch = (id, body) => kwrite('/api/v4/leads/' + id, 'PATCH', body);

// mesesAtras: janela de conciliacao (mes atual + N meses anteriores)
function janela(mesesAtras) {
  const hoje = new Date();
  const out = [];
  for (let k = 0; k <= mesesAtras; k++) {
    const d = new Date(hoje.getFullYear(), hoje.getMonth() - k, 1);
    const ini = new Date(d.getFullYear(), d.getMonth(), 1);
    const fim = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    const f = x => `${String(x.getMonth() + 1).padStart(2, '0')}/${String(x.getDate()).padStart(2, '0')}/${x.getFullYear()}`;
    out.push([f(ini), f(fim)]);
  }
  return out;
}

async function main() {
  if (!SETTI_KEY || !KOMMO_TOKEN) throw new Error('Faltam segredos SETTI_KEY/KOMMO_TOKEN');
  console.log('== Robo conciliacao Setti->Kommo == DRY_RUN=' + DRY);
  const MESES = Number(process.env.MESES || 1); // 1 = mes atual + 1 anterior
  { const u = await kget('/api/v4/users?limit=250'); USERS = ((u._embedded && u._embedded.users) || []).map(x => [x.id, String(x.name || ''), !(x.rights && x.rights.is_active === false)]).filter(x => x[1]); console.log('Usuarios do Kommo lidos: ' + USERS.length); }
  const semVend = {};
  // 1) junta vendas fechadas do Setti por cliente (telefone), valor certo
  const byPhone = {};
  for (const [ini, fim] of janela(MESES)) {
    const pedidos = await setti(ini, fim);
    console.log(`Setti ${ini}..${fim}: ${pedidos.length} pedidos fechados`);
    for (const p of pedidos) {
      const comp = p.comprador || {};
      const fone = dg(comp.celular || comp.telefone); const l8 = fone.length >= 8 ? fone.slice(-8) : fone;
      if (!l8) continue;
      const vn = (p.vendedor && (p.vendedor.nome || p.vendedor.nm_vendedor)) || '';
      let sid = sellerId(vn);
      // Vendedor desativado no Kommo (ex.: Matheus): a venda fica no usuario Grupo Nobre, so no Kommo (decisao do CEO 24/12/2026)
      if (sid > 0 && USERS.some(u => u[0] === sid && !u[2])) sid = 14254259; if (sid === 0) continue; // Secretaria / administrativo
      if (sid === -1) { semVend[vn] = (semVend[vn] || 0) + 1; continue; } // vendedor sem usuario no Kommo
      const ehPos = (p.itens || []).some(it => /p[oó]s/i.test(nn(it.natureza)));
      const val = ehPos ? Math.round(p.vl_matricula || 0) : Math.round(p.vl_pedido || 0);
      if (!byPhone[l8]) byPhone[l8] = { nome: comp.nome || '', fone, sid, val: 0 };
      byPhone[l8].val += val;
    }
  }
  const clientes = Object.values(byPhone);
  if (Object.keys(semVend).length) console.log('ATENCAO vendedores do Setti sem usuario no Kommo (nao conciliados): ' + JSON.stringify(semVend));
  console.log(`Clientes fechados no Setti na janela: ${clientes.length}`);

  // 2) para cada cliente, concilia no Kommo
  let criados = 0, ganhos = 0, jaGanho = 0, perdidos = 0, erros = 0;
  for (const c of clientes) {
    try {
      let achados = await leadsDoCliente(c.fone);
      if (!achados.some(l => SALES_PIPES.has(l.pipeline_id) && l.status_id !== 143)) {
        const ganho = (await leadsPorNome(c.nome)).filter(l => SALES_PIPES.has(l.pipeline_id) && l.status_id === 142);
        if (ganho.length) { console.log('Achado pelo nome (telefone diferente no Setti): lead ' + ganho.map(l => l.id).join(',')); achados = ganho; }
      }
      const leads = achados.filter(l => SALES_PIPES.has(l.pipeline_id));
      const wons = leads.filter(l => l.status_id === 142);
      const opens = leads.filter(l => l.status_id !== 142 && l.status_id !== 143);
      if (wons.length) {
        const w = wons.sort((a, b) => b.id - a.id)[0];
        await patch(w.id, { price: c.val, responsible_user_id: c.sid });
        // Lead aberto DEPOIS da venda e nova negociacao (regra do CEO 07/12/2026): continua aberto.
        for (const o of opens.filter(o => o.created_at <= (w.closed_at || 0))) { console.log('PERDIDO lead aberto ' + o.id + ' (cliente ja tem venda ganha ' + w.id + ')'); await patch(o.id, { status_id: 143 }); perdidos++; }
        jaGanho++;
      } else if (opens.length) {
        const o = opens.sort((a, b) => b.id - a.id)[0];
        await patch(o.id, { status_id: 142, price: c.val, responsible_user_id: c.sid });
        for (const x of opens) { if (x.id !== o.id) { await patch(x.id, { status_id: 143 }); perdidos++; } }
        ganhos++;
      } else {
        console.log('CRIAR venda: telefone final ' + c.fone.slice(-4) + ' (' + c.fone.length + ' digitos), valor ' + c.val + ', vendedor ' + c.sid);
        const body = [{ name: c.nome, price: c.val, status_id: 142, pipeline_id: COMERCIAL, responsible_user_id: c.sid,
          _embedded: { contacts: [{ name: c.nome, custom_fields_values: [{ field_code: 'PHONE', values: [{ value: c.fone, enum_code: 'WORK' }] }] }] } }];
        await kwrite('/api/v4/leads/complex', 'POST', body);
        criados++;
      }
    } catch (e) { erros++; console.log('ERRO cliente final ' + c.fone.slice(-4) + ': ' + (e.message || e)); }
  }
  console.log(`RESUMO: criados=${criados} ganhos_em_aberto=${ganhos} ja_ganho_ajustado=${jaGanho} leads_perdidos=${perdidos} erros=${erros}`);
  if (DRY) console.log('MODO TESTE: nada foi escrito no Kommo. Para valer, rode com DRY_RUN=false.');
}
main().catch(e => { console.error('FALHA:', e); process.exit(1); });
