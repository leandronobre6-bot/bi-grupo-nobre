// build/setti_kommo.js - Reconstrói window.SETTI_KOMMO (conciliação) do comercial.html.
// Lista os pedidos FECHADOS no Setti (mes atual + N anteriores) cujo cliente NAO tem lead em
// "Venda ganha" (status 142) nos funis de venda do Kommo. SO LEITURA: nao escreve nada no Kommo.
// (O robo.js faz a conciliacao de fato; este bloco e o retrato do que ainda falta casar.)
// Roda no GitHub Actions, de 2 em 2 horas. MODO (env SK_MODE): "dump" (PADRAO) | "apply".
// Segredos: SETTI_KEY, KOMMO_TOKEN. REPO PUBLICO: so vendedor/pedido/data/valor/cursos; nada de cliente.

const fs = require('fs');
const path = require('path');
const MODE = (process.env.SK_MODE || 'dump').toLowerCase();
const SETTI_KEY = process.env.SETTI_KEY;
const KOMMO_TOKEN = process.env.KOMMO_TOKEN;
const KOMMO = 'https://gruponobre.kommo.com';
const SETTI = 'https://educacional24x7.com.br/advance4/api/v1';
const HTML = path.join(__dirname, '..', 'comercial.html');
const MESES = Number(process.env.MESES || 1);
const SALES_PIPES = new Set([13666616, 13717480, 14214880, 12843076, 14632276, 14607980, 14703676]);

const sleep = ms => new Promise(r => setTimeout(r, ms));
const dg = s => String(s || '').replace(/\D/g, '');
const nn = v => (v && typeof v === 'object') ? (v.nome || v.descricao || v.nm || '') : (v == null ? '' : String(v));
const titulo = s => String(s || '').toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase());
function vendNome(vnRaw) {
  const vn = String(vnRaw || '').toUpperCase();
  if (vn.includes('SECRETARIA')) return null; // fora
  if (vn.includes('ISRAEL')) return null; // administrativo, fora do BI (decisao 17/12/2026)
  if (vn.includes('JULIO') || vn.includes('LEANDRO NOBRE')) return 'Grupo Nobre';
  // reduz o nome completo do Setti ao padrao do BI: primeiro + ultimo nome
  const ts = String(vnRaw || '').trim().split(/\s+/).filter(Boolean);
  if (ts.length >= 2) return titulo(ts[0] + ' ' + ts[ts.length - 1]);
  return titulo(vnRaw || '') || 'Sem vendedor';
}
function isoData(s) {
  s = String(s || '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/); if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return s.slice(0, 10);
}
async function setti(ini, fim) {
  const u = `${SETTI}/educacional/pacotescurso/listar?cod_unidade=1&status=3,5&dt_fechamento_ini=${ini}&dt_fechamento_fim=${fim}`;
  const r = await fetch(u, { headers: { 'X-Api-Key': SETTI_KEY } });
  if (!r.ok) throw new Error('Setti HTTP ' + r.status);
  const j = await r.json();
  return j.data || [];
}
async function kget(p) {
  for (let t = 1; t <= 5; t++) {
    await sleep(t === 1 ? 160 : 160 * t);
    try {
      const r = await fetch(KOMMO + p, { headers: { Authorization: 'Bearer ' + KOMMO_TOKEN, Accept: 'application/json' } });
      if (r.status === 204) return { _embedded: {} };
      if (r.status === 429) { await sleep(2000); continue; }
      return await r.json().catch(() => ({}));
    } catch (e) { if (t === 5) throw e; }
  }
  return {};
}
function janela(mesesAtras) {
  const hoje = new Date(); const out = [];
  for (let k = 0; k <= mesesAtras; k++) {
    const d = new Date(hoje.getFullYear(), hoje.getMonth() - k, 1);
    const ini = new Date(d.getFullYear(), d.getMonth(), 1), fim = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    const f = x => `${String(x.getMonth() + 1).padStart(2, '0')}/${String(x.getDate()).padStart(2, '0')}/${x.getFullYear()}`;
    out.push([f(ini), f(fim)]);
  }
  return out;
}
function carregaBloco(lines, nome) {
  const idx = lines.findIndex(l => l.indexOf('window.' + nome + '=') === 0);
  if (idx < 0) throw new Error('nao achei window.' + nome);
  const obj = JSON.parse(lines[idx].replace(new RegExp('^window\\.' + nome + '='), '').replace(/;\s*$/, ''));
  return { idx, obj };
}

async function main() {
  if (!SETTI_KEY || !KOMMO_TOKEN) throw new Error('Faltam segredos SETTI_KEY/KOMMO_TOKEN');
  console.log('== SETTI_KOMMO (conciliacao, leitura) == MODE=' + MODE + ' MESES=' + MESES);
  // 1) pedidos fechados do Setti na janela
  const pedidos = [];
  for (const [ini, fim] of janela(MESES)) {
    const ps = await setti(ini, fim);
    console.log(`Setti ${ini}..${fim}: ${ps.length} pedidos`);
    for (const p of ps) pedidos.push(p);
  }
  // 2) agrupa telefones para buscar no Kommo 1x por telefone
  const fones = new Map(); // l8 -> fone completo
  for (const p of pedidos) { const comp = p.comprador || {}; const fone = dg(comp.celular || comp.telefone); if (fone.length >= 8) fones.set(fone.slice(-8), fone); }
  console.log('Telefones unicos para conferir no Kommo: ' + fones.size);
  const temGanho = new Map(); // l8 -> bool
  let i = 0;
  for (const [l8, fone] of fones) {
    i++;
    let ganho = false;
    try {
      const q = await kget('/api/v4/leads?query=' + encodeURIComponent(fone) + '&limit=50');
      const leads = ((q._embedded && q._embedded.leads) || []).filter(l => SALES_PIPES.has(l.pipeline_id));
      ganho = leads.some(l => l.status_id === 142);
    } catch (e) { ganho = true; } // em erro, nao reporta como pendente (evita falso positivo)
    temGanho.set(l8, ganho);
    if (i % 100 === 0) console.log('  conferidos ' + i + '/' + fones.size);
  }
  // 3) monta as linhas pendentes (pedido sem ganho no Kommo), vendedor valido
  const rows = [];
  for (const p of pedidos) {
    const comp = p.comprador || {};
    const fone = dg(comp.celular || comp.telefone); if (fone.length < 8) continue;
    if (temGanho.get(fone.slice(-8))) continue; // ja tem ganho
    const vend = vendNome((p.vendedor && (p.vendedor.nome || p.vendedor.nm_vendedor)) || p.vendedor);
    if (!vend) continue; // Secretaria
    const data = isoData(p.dt_fechamento);
    const cursos = (p.itens || []).map(it => nn(it.curso)).filter(Boolean).join(' + ');
    const ehPos = (p.itens || []).some(it => /p[oó]s/i.test(nn(it.natureza)));
    const val = Math.round(ehPos ? (p.vl_matricula || 0) : (p.vl_pedido || 0));
    rows.push([vend, String(p.num_pedido || ''), data, val, cursos]);
  }
  rows.sort((a, b) => String(b[2]).localeCompare(String(a[2])));
  console.log('Pendentes de conciliacao: ' + rows.length);
  rows.slice(0, 8).forEach(r => console.log('  ' + r[0] + ' | ' + r[1] + ' | ' + r[2] + ' | R$' + r[3]));

  if (MODE !== 'apply') { console.log('MODO CONFERENCIA: nada alterado. Para valer, SK_MODE=apply.'); return; }
  const lines = fs.readFileSync(HTML, 'utf8').split('\n');
  const carimbo = new Date(Date.now() - 3 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 16);
  const SK = carregaBloco(lines, 'SETTI_KOMMO');
  SK.obj.rows = rows; SK.obj.gerado = carimbo; SK.obj.cols = ['vendedor', 'pedido', 'data', 'valor', 'cursos'];
  SK.obj.regra = 'Pedidos fechados no Setti (mês atual + ' + MESES + ' anterior) cujo cliente ainda não tem lead em Venda ganha no Kommo (busca por telefone). Leitura automática pela API; o robô de conciliação resolve os casos. Secretaria e administrativo ficam fora.';
  lines[SK.idx] = 'window.SETTI_KOMMO=' + JSON.stringify(SK.obj) + ';';
  fs.writeFileSync(HTML, lines.join('\n'));
  console.log('OK: window.SETTI_KOMMO reescrito (' + rows.length + '). gerado=' + carimbo);
}
main().catch(e => { console.error('FALHA:', e && (e.stack || e.message || e)); process.exit(1); });
