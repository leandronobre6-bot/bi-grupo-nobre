// build/cripto.js - Criptografia dos dados com nome de cliente (visao por senha do BI Comercial).
// Cada vendedor (e a diretoria, senha master) tem um par de chaves ECDH P-256. A chave privada fica guardada
// em data/chaves.json CIFRADA com a senha da pessoa (PBKDF2 + AES-GCM); a chave publica fica aberta.
// Quem gera os dados (robo/tarefa) so precisa das chaves publicas: cifra o pacote de cada pessoa para ela.
// Na pagina, a pessoa digita a senha, abre a sua chave privada e decifra so o pacote dela.
// Nenhuma senha fica no repositorio.
const { webcrypto } = require('crypto');
const subtle = webcrypto.subtle;
const b64 = u => Buffer.from(u).toString('base64');
const unb64 = s => new Uint8Array(Buffer.from(s, 'base64'));

async function cifraPara(pubJwk, objeto) {
  const pub = await subtle.importKey('jwk', pubJwk, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const eph = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']);
  const k = await subtle.deriveKey({ name: 'ECDH', public: pub }, eph.privateKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode(JSON.stringify(objeto)));
  return { epk: b64(await subtle.exportKey('raw', eph.publicKey)), iv: b64(iv), ct: b64(ct) };
}
async function geraChave(senha) {
  const par = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']);
  const salt = webcrypto.getRandomValues(new Uint8Array(16)), iv = webcrypto.getRandomValues(new Uint8Array(12));
  const base = await subtle.importKey('raw', new TextEncoder().encode(senha), 'PBKDF2', false, ['deriveKey']);
  const kw = await subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 210000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const priv = await subtle.exportKey('pkcs8', par.privateKey);
  const wct = await subtle.encrypt({ name: 'AES-GCM', iv }, kw, priv);
  return { pub: await subtle.exportKey('jwk', par.publicKey), salt: b64(salt), iv: b64(iv), priv: b64(wct), iter: 210000 };
}
module.exports = { cifraPara, geraChave, b64, unb64 };
