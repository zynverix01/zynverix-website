// Zynverix license keys: ZYN1.<base64url payload>.<base64url Ed25519 signature>
// Signed by the portal's private key; the POS verifies with the public key, offline.
const crypto = require('crypto');
const b64u = (b) => Buffer.from(b).toString('base64url');
function sign(payload, privateKeyPem) {
  const body = b64u(JSON.stringify(payload));
  const sig = crypto.sign(null, Buffer.from(body), crypto.createPrivateKey(privateKeyPem));
  return `ZYN1.${body}.${b64u(sig)}`;
}
function verify(token, publicKeyPem) {
  const parts = String(token || '').trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'ZYN1') throw new Error('not a Zynverix license key');
  const ok = crypto.verify(null, Buffer.from(parts[1]), crypto.createPublicKey(publicKeyPem), Buffer.from(parts[2], 'base64url'));
  if (!ok) throw new Error('signature does not match (key was changed or is not from Zynverix)');
  return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
}
function generateKeys() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  return { privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }), publicKey: publicKey.export({ type: 'spki', format: 'pem' }) };
}
module.exports = { sign, verify, generateKeys };
