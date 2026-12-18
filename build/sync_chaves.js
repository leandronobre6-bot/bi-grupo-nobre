// build/sync_chaves.js - Traz para data/chaves.json as chaves cadastradas no ADM > Senhas da Equipe
// (Apps Script "Senhas BI Grupo Nobre"). So material de chave (publica + privada cifrada com a senha da pessoa).
// O endereco do servico fica em SENHAS_URL no comercial.html; vazio = nada a fazer.
const fs = require('fs'), path = require('path');
const R = path.join(__dirname, '..');
(async () => {
  const m = fs.readFileSync(path.join(R, 'comercial.html'), 'utf8').match(/const SENHAS_URL='([^']*)'/);
  const url = m && m[1];
  if (!url) { console.log('SENHAS_URL vazio: nada a sincronizar'); return; }
  const j = await (await fetch(url)).json();
  if (!j || !j.pessoas) throw new Error('resposta sem pessoas');
  const f = path.join(R, 'data', 'chaves.json');
  const C = JSON.parse(fs.readFileSync(f, 'utf8'));
  let mud = 0;
  for (const [n, k] of Object.entries(j.pessoas)) {
    if (!k || !k.pub || !k.priv || !k.salt || !k.iv || n === '__master') continue;
    const novo = { pub: k.pub, salt: k.salt, iv: k.iv, priv: k.priv, iter: k.iter || 210000 };
    if (JSON.stringify(C.pessoas[n]) !== JSON.stringify(novo)) { C.pessoas[n] = novo; mud++; console.log('chave nova: ' + n); }
  }
  if (mud) fs.writeFileSync(f, JSON.stringify(C)); console.log('chaves alteradas: ' + mud);
})().catch(e => { console.error('ERRO: ' + e.message); process.exit(1); });
