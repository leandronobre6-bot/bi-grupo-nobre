// build/principia_cripto.js - Gera data/principia_cripto.json: os alunos da Principia (com nome e telefone)
// cifrados por vendedor. Cada vendedor so consegue abrir o pacote dele com a sua senha; a senha master
// (diretoria) abre o pacote com todos. Uso: node build/principia_cripto.js /caminho/principia_painel.json
// O arquivo de entrada (com nomes) NUNCA vai para o repositorio; so sai o resultado cifrado.
const fs = require('fs');
const path = require('path');
const { cifraPara } = require('./cripto.js');
const RAIZ = path.join(__dirname, '..');

const compacto = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z]/g, '');
function donoDe(vendedorPainel, nomes) {
  const v = compacto(vendedorPainel); if (!v) return null;
  let melhor = null;
  for (const n of nomes) {
    const ts = n.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/\s+/).filter(Boolean);
    if (v.includes(ts.join(''))) return n;                         // nome completo (ex.: oleandromartinsbr)
    if (ts.length > 1 && v.includes(ts[0]) && v.includes(ts[ts.length - 1])) melhor = melhor || n;
  }
  if (melhor) return melhor;
  const primeiros = nomes.filter(n => v.includes(compacto(n.split(' ')[0])));
  return primeiros.length === 1 ? primeiros[0] : null;
}

async function main() {
  const entrada = process.argv[2];
  if (!entrada) throw new Error('informe o arquivo principia_painel.json');
  const painel = JSON.parse(fs.readFileSync(entrada, 'utf8'));
  const linhas = painel.linhas || [];
  const chaves = JSON.parse(fs.readFileSync(path.join(RAIZ, 'data', 'chaves.json'), 'utf8')).pessoas;
  const nomes = Object.keys(chaves).filter(n => n !== '__master');
  const porDono = {}; let semDono = 0;
  for (const l of linhas) {
    const x = { id: l.id, nome: l.nome || '', tel: l.telFmt || l.tel || '', curso: l.curso || '', turma: l.turma || '', vendedor: l.vendedor || '', valor: l.valor || 0, forma: l.forma || '', status: l.status || '', grupo: l.grupo || '', parado: !!l.parado, ms: l.ms || 0 };
    const d = donoDe(l.vendedor, nomes);
    if (d) (porDono[d] = porDono[d] || []).push(x); else semDono++;
  }
  const out = { gerado: new Date(Date.now() - 3 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 16), atualizado_painel: painel.atualizado_em || '', total: linhas.length, pacotes: {} };
  for (const n of nomes) out.pacotes[n] = await cifraPara(chaves[n].pub, { vendedor: n, linhas: porDono[n] || [] });
  out.pacotes.__master = await cifraPara(chaves.__master.pub, { vendedor: 'Diretoria', linhas: linhas.map(l => ({ id: l.id, nome: l.nome || '', tel: l.telFmt || l.tel || '', curso: l.curso || '', turma: l.turma || '', vendedor: l.vendedor || '', valor: l.valor || 0, forma: l.forma || '', status: l.status || '', grupo: l.grupo || '', parado: !!l.parado, ms: l.ms || 0 })) });
  fs.writeFileSync(path.join(RAIZ, 'data', 'principia_cripto.json'), JSON.stringify(out));
  const aberto = { gerado: out.gerado, atualizado_painel: out.atualizado_painel, total: linhas.length,
    linhas: linhas.map(l => ({ id: l.id, nome: l.nome || '', tel: l.telFmt || l.tel || '', curso: l.curso || '', turma: l.turma || '', vendedor: l.vendedor || '', valor: l.valor || 0, forma: l.forma || '', status: l.status || '', grupo: l.grupo || '', ms: l.ms || 0 })) };
  fs.writeFileSync(path.join(RAIZ, 'data', 'principia_aberto.json'), JSON.stringify(aberto));

  console.log('OK: data/principia_cripto.json com ' + linhas.length + ' alunos; por vendedor: ' + JSON.stringify(Object.fromEntries(nomes.map(n => [n, (porDono[n] || []).length]))) + '; sem vendedor da equipe (so na master): ' + semDono);
}
main().catch(e => { console.error('FALHA:', e.message || e); process.exit(1); });
