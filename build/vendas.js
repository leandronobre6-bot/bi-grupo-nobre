// build/vendas.js - Reconstrói window.VENDAS do comercial.html a partir da API Setti (Grupo Nobre).
// Roda no GitHub Actions (o runner alcança o Setti; a nuvem do Claude nao).
// MODO (env VENDAS_MODE): "dump" (PADRAO: so mostra estrutura/numeros, NAO altera nada) | "apply" (reescreve o bloco).
// Segredo (env): SETTI_KEY. Janela (env MESES): mes atual + N meses anteriores (padrao 1 = out+nov).
// REPO PUBLICO: o log do Actions e publico. NUNCA imprimir nome/telefone/CPF/e-mail de cliente.
// Regras de valor (confirmadas contra o bloco atual):
//   valor_tabela = item.vl_curso ; acrescimo = item.vl_acrescimo ; matricula = vl_matricula (so no 1o item do pedido)
//   valor = valor_tabela - acrescimo - matricula(da linha)   [arredondado a 2 casas]
//   status = "Fechado" (so puxamos status 3,5). vendedor = nome individual (o BI agrupa Leandro Nobre+Julio).
//   uf/cidade = endereco do comprador (nao e PII critico). NUNCA gravar aluno/comprador (nome) na linha.

const fs = require('fs');
const path = require('path');

const MODE = (process.env.VENDAS_MODE || 'dump').toLowerCase();
const SETTI_KEY = process.env.SETTI_KEY;
const MESES = Number(process.env.MESES || 1);
const SETTI = 'https://educacional24x7.com.br/advance4/api/v1';
const HTML = path.join(__dirname, '..', 'comercial.html');

// Pessoas fora do BI por decisao da gestao (17/12/2026): Israel e do administrativo; nenhum dado dele entra.
const FORA_BI = /\bisrael\b/i;
const nn = v => (v && typeof v === 'object') ? (v.nome || v.descricao || v.nm || '') : (v == null ? '' : String(v));
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const dig = s => String(s || '').replace(/\D/g, '');
const toks = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z]+/).filter(t => t.length > 1);
const titulo = s => String(s || '').toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase());
// Casa o nome do vendedor da API (nome completo em MAIUSCULAS) com o ja cadastrado no BI,
// reusando o cadastro quando TODOS os tokens do nome curto cabem no nome da API (mais especifico ganha).
function normVendedor(apiName, vendBase) {
  const at = new Set(toks(apiName));
  let best = null, bestLen = -1;
  for (const s of vendBase) { const st = toks(s); if (st.length && st.every(t => at.has(t)) && st.length > bestLen) { best = s; bestLen = st.length; } }
  return best || titulo(apiName);
}

function janela(mesesAtras) {
  const hoje = new Date();
  const out = [];
  for (let k = 0; k <= mesesAtras; k++) {
    const d = new Date(hoje.getFullYear(), hoje.getMonth() - k, 1);
    const ini = new Date(d.getFullYear(), d.getMonth(), 1);
    const fim = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    const f = x => `${String(x.getMonth() + 1).padStart(2, '0')}/${String(x.getDate()).padStart(2, '0')}/${x.getFullYear()}`;
    const ym = `${ini.getFullYear()}-${String(ini.getMonth() + 1).padStart(2, '0')}`;
    out.push({ ini: f(ini), fim: f(fim), ym });
  }
  return out;
}

async function setti(ini, fim) {
  const u = `${SETTI}/educacional/pacotescurso/listar?cod_unidade=1&status=3,5&dt_fechamento_ini=${ini}&dt_fechamento_fim=${fim}`;
  const res = await fetch(u, { headers: { 'X-Api-Key': SETTI_KEY } });
  if (!res.ok) throw new Error('Setti HTTP ' + res.status);
  const j = await res.json();
  return j.data || [];
}

// Consulta generica: status (ex.: "0" cancelado, "1" aberto) num periodo de um campo de data (ex.: dt_criacao).
async function settiStatus(status, campo, ini, fim) {
  const u = `${SETTI}/educacional/pacotescurso/listar?cod_unidade=1&status=${status}&${campo}_ini=${ini}&${campo}_fim=${fim}`;
  const res = await fetch(u, { headers: { 'X-Api-Key': SETTI_KEY } });
  if (!res.ok) throw new Error('Setti HTTP ' + res.status + ' (status=' + status + ')');
  const j = await res.json();
  return j.data || [];
}
// janelas anuais (m/d/Y) de um ano inicial ate hoje
function anos(desde) {
  const out = []; const hoje = new Date();
  for (let y = desde; y <= hoje.getFullYear(); y++) out.push({ ini: `01/01/${y}`, fim: y === hoje.getFullYear() ? `${String(hoje.getMonth() + 1).padStart(2, '0')}/${String(hoje.getDate()).padStart(2, '0')}/${y}` : `12/31/${y}`, y });
  return out;
}
const STATUS_EXTRA = [ // pedidos que NAO sao fechados, lidos pela data de criacao do pedido (link gerado)
  { cod: '0', nome: 'Cancelado' },
  { cod: '1', nome: 'Aberto' },
];
const EXTRA_DESDE = Number(process.env.EXTRA_DESDE || 2025); // cancelados/em aberto: deste ano em diante (antes disso fica o que ja estava)

// data ISO (YYYY-MM-DD) a partir do dt_fechamento do Setti (aceita d/m/Y, Y-m-d, ou com hora)
function isoData(s) {
  s = String(s || '').trim();
  if (!s) return '';
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/); if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  m = s.match(/^(\d{2})-(\d{2})-(\d{4})/); if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return s.slice(0, 10);
}

function carregaBloco() {
  const lines = fs.readFileSync(HTML, 'utf8').split('\n');
  let idx = -1;
  for (let i = 0; i < lines.length; i++) { if (lines[i].indexOf('window.VENDAS=') === 0) { idx = i; break; } }
  if (idx < 0) throw new Error("nao achei 'window.VENDAS=' em comercial.html");
  const obj = JSON.parse(lines[idx].replace(/^window\.VENDAS=/, '').replace(/;\s*$/, ''));
  return { lines, idx, obj };
}

// indexador de dimensao: acha o valor na lista; se faltar, adiciona (mantem indices antigos).
function dimIndexer(dims) {
  const maps = {};
  for (const k of Object.keys(dims)) { maps[k] = new Map(dims[k].map((v, i) => [String(v), i])); }
  return function (campo, valor) {
    valor = (valor == null || valor === '') ? '' : String(valor);
    if (valor === '') return -1;
    const m = maps[campo]; if (!m) return -1;
    if (m.has(valor)) return m.get(valor);
    const i = dims[campo].length; dims[campo].push(valor); m.set(valor, i); return i;
  };
}

function pedidoUF(comp) {
  const e = comp.endereco || {};
  return nn(e.uf || e.estado || e.sigla_uf || comp.uf || comp.estado || '');
}
function pedidoCidade(comp) {
  const e = comp.endereco || {};
  return nn(e.cidade || e.municipio || e.nm_cidade || comp.cidade || comp.municipio || '');
}

async function main() {
  if (!SETTI_KEY) throw new Error('Falta segredo SETTI_KEY');
  console.log('== VENDAS (Setti -> BI) == MODE=' + MODE + ' MESES=' + MESES);

  const { lines, idx, obj } = carregaBloco();
  if (!obj.cols.includes('fechamento')) obj.cols.push('fechamento'); // data em que o pedido foi pago/fechado (cancelados que ja tinham sido comprados)
  const cols = obj.cols; // ordem fixa
  const ci = {}; cols.forEach((c, i) => ci[c] = i);
  const vendBase = obj.dims.vendedor.slice(); // nomes de vendedor ja cadastrados (antes de qualquer append)
  const dim = dimIndexer(obj.dims);

  // 1) puxa Setti na janela e monta as linhas novas
  const janelas = janela(MESES);
  const mesesSet = new Set(janelas.map(j => j.ym));
  const novas = [];
  let totPedidos = 0, totItens = 0, foraBI = 0;
  let amostraKeys = null;
  for (const j of janelas) {
    const pedidos = await setti(j.ini, j.fim);
    totPedidos += pedidos.length;
    console.log(`Setti ${j.ini}..${j.fim} (${j.ym}): ${pedidos.length} pedidos fechados`);
    for (const p of pedidos) {
      const comp = p.comprador || {};
      if (!amostraKeys) amostraKeys = { pedido: Object.keys(p), comprador: Object.keys(comp), endereco: Object.keys(comp.endereco || {}), item: Object.keys((p.itens || [])[0] || {}) };
      const data = isoData(p.dt_fechamento);
      const ano = data.slice(0, 4) || String(new Date().getFullYear());
      const uf = pedidoUF(comp), cidade = pedidoCidade(comp);
      const cond = nn(p.condicao_pagamento), forma = nn(p.forma_pagamento);
      const vendApi = nn(p.vendedor && (p.vendedor.nome || p.vendedor.nm_vendedor) || p.vendedor);
      if (FORA_BI.test(vendApi)) { foraBI++; continue; }
      const vend = normVendedor(vendApi, vendBase);
      const itens = p.itens || [];
      montaLinhas(p, data, vend, uf, cidade, cond, forma, 'Fechado', itens);
    }
  }
  function montaLinhas(p, data, vend, uf, cidade, cond, forma, statusNome, itens) {
      itens.forEach((it, i) => {
        totItens++;
        const vlCurso = r2(it.vl_curso), vlAcr = r2(it.vl_acrescimo);
        const matr = i === 0 ? r2(p.vl_matricula) : 0;
        const row = new Array(cols.length).fill(-1);
        row[ci.data] = data;
        row[ci.pedido] = String(p.num_pedido || '');
        row[ci.vendedor] = dim('vendedor', vend);
        row[ci.curso] = dim('curso', nn(it.curso));
        row[ci.natureza] = dim('natureza', nn(it.natureza));
        row[ci.status] = dim('status', statusNome);
        row[ci.condicao] = dim('condicao', cond);
        row[ci.forma] = dim('forma', forma);
        row[ci.uf] = dim('uf', uf);
        row[ci.valor] = r2(vlCurso - vlAcr - matr);
        row[ci.valor_tabela] = vlCurso;
        row[ci.devolucao] = it.dt_devolucao ? isoData(it.dt_devolucao) : '';
        row[ci.cidade] = dim('cidade', cidade);
        row[ci.parcelas] = -1; // API Setti nao traz parcelas; deixa vazio (nao polui a dimensao)
        row[ci.acrescimo] = vlAcr;
        row[ci.matricula] = matr;
        row[ci.fechamento] = p.dt_fechamento ? isoData(p.dt_fechamento) : '';
        novas.push(row);
      });
  }

  // 1b) cancelados e em aberto (status 0 e 1), por data de criacao, desde EXTRA_DESDE
  const extras = []; const extraOk = {}; const extraCont = {};
  {
    const salva = novas.length;
    for (const st of STATUS_EXTRA) {
      let n = 0, ok = true; const vistos = new Set();
      for (const a of anos(EXTRA_DESDE)) {
        let ps;
        try { ps = await settiStatus(st.cod, 'dt_criacao', a.ini, a.fim); }
        catch (e) { console.log(`ATENCAO ${st.nome} ${a.y}: ${e.message}`); ok = false; break; }
        for (const p of ps) {
          if (String(p.status) !== st.cod) continue; // a API devolveu outro status: ignora
          const k = String(p.num_pedido || p.cod_pedido); if (vistos.has(k)) continue; vistos.add(k);
          const vendApi = nn(p.vendedor && (p.vendedor.nome || p.vendedor.nm_vendedor) || p.vendedor);
          if (FORA_BI.test(vendApi)) continue;
          const comp = p.comprador || {};
          const data = isoData(p.dt_criacao);
          if (!data) continue;
          montaLinhas(p, data, normVendedor(vendApi, vendBase), pedidoUF(comp), pedidoCidade(comp), nn(p.condicao_pagamento), nn(p.forma_pagamento), st.nome, p.itens || []);
          n++;
        }
        if (a.y === new Date().getFullYear()) { const st2 = {}; ps.forEach(p => { st2[p.status + ':' + nn(p.ds_status)] = (st2[p.status + ':' + nn(p.ds_status)] || 0) + 1; }); console.log(`  ${st.nome} ${a.y}: a API devolveu ${ps.length} pedidos, status ${JSON.stringify(st2)}`); }
      }
      extraOk[st.nome] = ok; extraCont[st.nome] = n;
      if (st.nome === 'Cancelado') console.log('  cancelados que ja tinham sido fechados (compra cancelada): ' + new Set(novas.filter(r => obj.dims.status[r[ci.status]] === 'Cancelado' && r[ci.fechamento]).map(r => r[ci.pedido])).size);
      console.log(`Setti ${st.nome} (status ${st.cod}, criacao desde ${EXTRA_DESDE}): ${n} pedidos ${ok ? '' : '(FALHOU, mantem os antigos)'}`);
    }
    extras.push(...novas.splice(salva));
  }
  if (foraBI) console.log('Pedidos de pessoas fora do BI (administrativo) ignorados: ' + foraBI);
  console.log(`Puxado: ${totPedidos} pedidos / ${totItens} itens na janela [${[...mesesSet].join(', ')}]`);
  console.log('Campos do PEDIDO:', JSON.stringify(amostraKeys && amostraKeys.pedido));
  console.log('Campos do COMPRADOR:', JSON.stringify(amostraKeys && amostraKeys.comprador));
  console.log('Campos do ENDERECO:', JSON.stringify(amostraKeys && amostraKeys.endereco));
  console.log('Campos do ITEM:', JSON.stringify(amostraKeys && amostraKeys.item));

  // 2) separa as linhas antigas: mantem as de FORA da janela; as de DENTRO serao substituidas
  const ehForaBI = r => FORA_BI.test(String(obj.dims.vendedor[r[ci.vendedor]] || ''));
  const removidas = obj.rows.filter(ehForaBI).length;
  if (removidas) console.log('Linhas antigas de pessoas fora do BI que serao apagadas: ' + removidas);
  // linhas FECHADAS (ou outro status nao lido) fora da janela ficam; as da janela sao trocadas pela API.
  // Cancelados e em aberto: trocados por inteiro quando a leitura deles deu certo e veio num volume plausivel.
  const nomeStatus = r => String(obj.dims.status[r[ci.status]] || '');
  const trocaExtra = {};
  for (const st of STATUS_EXTRA) {
    const antes = new Set(obj.rows.filter(r => nomeStatus(r) === st.nome && !ehForaBI(r) && String(r[ci.data]) >= EXTRA_DESDE + '-01-01').map(r => String(r[ci.pedido]))).size;
    const agoraN = extraCont[st.nome] || 0;
    trocaExtra[st.nome] = !!extraOk[st.nome] && (st.nome === 'Aberto' || agoraN >= Math.floor(antes * 0.5));
    console.log(`${st.nome}: antes ${antes} pedidos no BI, agora ${agoraN} na API -> ${trocaExtra[st.nome] ? 'TROCA' : 'MANTEM os antigos'}`);
  }
  const ehExtraTrocado = r => trocaExtra[nomeStatus(r)] === true && String(r[ci.data]) >= EXTRA_DESDE + '-01-01';
  // pedido que foi fechado e depois cancelado nao conta mais como venda: tira as linhas Fechado antigas dele
  const pedCancelados = new Set(extras.filter(r => obj.dims.status[r[ci.status]] === 'Cancelado').map(r => String(r[ci.pedido])));
  const viraramCancelado = obj.rows.filter(r => nomeStatus(r) === 'Fechado' && pedCancelados.has(String(r[ci.pedido])) && !mesesSet.has(String(r[ci.data]).slice(0, 7)));
  if (viraramCancelado.length) console.log('Pedidos antigos que foram cancelados depois (saem do faturamento): ' + new Set(viraramCancelado.map(r => r[ci.pedido])).size);
  const antigasForaJanela = obj.rows.filter(r => !ehForaBI(r) && !ehExtraTrocado(r) && !(mesesSet.has(String(r[ci.data]).slice(0, 7)) && nomeStatus(r) === 'Fechado') && !(nomeStatus(r) === 'Fechado' && trocaExtra.Cancelado && pedCancelados.has(String(r[ci.pedido]))));
  const extrasValidos = extras.filter(r => trocaExtra[nomeStatus(r)] === true);
  const antigasDentro = obj.rows.filter(r => mesesSet.has(String(r[ci.data]).slice(0, 7)) && nomeStatus(r) === 'Fechado');
  console.log(`Linhas atuais: ${obj.rows.length} | fora da janela (preservadas): ${antigasForaJanela.length} | dentro (serao trocadas): ${antigasDentro.length}`);

  // 3) CONFERENCIA por PEDIDO (soma de todos os itens), que e o jeito certo com pedidos multi-item
  const chave = r => String(r[ci.pedido]);
  const somaPorPedido = (rows) => { const m = {}; for (const r of rows) { const k = chave(r); m[k] = (m[k] || 0) + Number(r[ci.valor] || 0); } return m; };
  const sNovo = somaPorPedido(novas), sAtual = somaPorPedido(antigasDentro);
  let iguais = 0, difs = 0, exemplosDif = [];
  for (const k of Object.keys(sAtual)) {
    if (!(k in sNovo)) continue;
    if (r2(sAtual[k]) === r2(sNovo[k])) iguais++;
    else { difs++; if (exemplosDif.length < 8) exemplosDif.push(`  ${k}: atual R$${r2(sAtual[k])} x novo R$${r2(sNovo[k])}`); }
  }
  console.log(`CONFERENCIA por pedido (soma dos itens): iguais=${iguais} diferentes=${difs} (de ${Object.keys(sAtual).length} pedidos no BI atual)`);
  if (exemplosDif.length) console.log('Exemplos de diferenca de total por pedido:\n' + exemplosDif.join('\n'));

  // 3b) DIAGNOSTICO de vendedor: nomes da API que NAO casam com a dimensao ja cadastrada (staff, nao e PII)
  const dimsVendOrig = new Set(carregaBloco().obj.dims.vendedor.map(String));
  const vendNovos = {};
  for (const r of novas) { const nome = obj.dims.vendedor[r[ci.vendedor]]; if (!dimsVendOrig.has(String(nome))) vendNovos[nome] = (vendNovos[nome] || 0) + 1; }
  const listaVendNovos = Object.entries(vendNovos).sort((a, b) => b[1] - a[1]);
  console.log('Vendedores da API que NAO batem com o cadastro (nome -> qtd linhas):', JSON.stringify(Object.fromEntries(listaVendNovos)));

  // totais por mes (soma do campo valor) para o CEO conferir contra o numero da reuniao
  const somaMes = {};
  for (const r of novas) { const m = String(r[ci.data]).slice(0, 7); somaMes[m] = (somaMes[m] || 0) + Number(r[ci.valor] || 0); }
  console.log('Soma do campo VALOR por mes (linhas novas):', JSON.stringify(Object.fromEntries(Object.entries(somaMes).map(([k, v]) => [k, r2(v)]))));
  console.log('Amostra de 3 linhas novas:', JSON.stringify(novas.slice(0, 3)));

  if (totItens === 0) { console.error('ABORTA: 0 itens puxados do Setti; nao mexer no bloco.'); process.exit(1); }

  if (MODE !== 'apply') {
    console.log('MODO CONFERENCIA: nada foi alterado. Para valer, rode com VENDAS_MODE=apply.');
    return;
  }

  // 4) APPLY: monta o novo objeto preservando tudo, troca so as linhas da janela
  obj.rows = antigasForaJanela.concat(novas, extrasValidos).sort((a, b) => String(a[ci.data]).localeCompare(String(b[ci.data])));
  const agora = new Date();
  const br = new Date(agora.getTime() - 3 * 3600 * 1000); // BRT ~ UTC-3
  const carimbo = br.toISOString().replace('T', ' ').slice(0, 19);
  obj.gerado = carimbo;
  obj.atualizado = carimbo.replace(' ', 'T'); // horario de Brasilia (o cabecalho fatia direto, sem converter fuso)
  obj.conferido_ate = carimbo.slice(0, 10); // ate que dia conferimos no Setti (hoje), mesmo que nao tenha venda nova no dia
  obj.fonte = 'API Setti Advance (GitHub Actions, de 2 em 2 horas): mes atual + ' + MESES + ' anterior(es) por data de fechamento, Status Fechado; cancelados e em aberto pela data de criacao. Historico anterior preservado.';
  if (trocaExtra.Cancelado) obj.cancelados = { fonte: 'API Setti Advance: pedidos com status Cancelado, pela data de criacao, desde ' + EXTRA_DESDE + ' (robô do GitHub de 2 em 2 horas)', pedidos: extraCont.Cancelado, conferido: carimbo.slice(0, 16) };
  obj.exportacao = { pedidos: totPedidos, itens: totItens, janela: [...mesesSet].join(', '), fonte: 'API Setti Advance direta (runner GitHub), ' + carimbo + ' BRT' };

  // trava de formato: precisa ter rows nao-vazio e o campo gerado
  if (!obj.gerado || !Array.isArray(obj.rows) || obj.rows.length < 1000) {
    console.error('ABORTA: bloco novo suspeito (rows<1000 ou sem gerado). Nao gravar.');
    process.exit(1);
  }
  lines[idx] = 'window.VENDAS=' + JSON.stringify(obj) + ';';
  fs.writeFileSync(HTML, lines.join('\n'));
  console.log(`OK: window.VENDAS reescrito. rows totais=${obj.rows.length} (novas=${novas.length}).`);
}

main().catch(e => { console.error('FALHA:', e && (e.stack || e.message || e)); process.exit(1); });
