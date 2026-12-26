// Pure-JS X.509 generation for Podium's dev certificate (build.js --cert).
// No dependencies beyond node:crypto: the DER structures are encoded here by hand
// (they are small and fixed for what we need), and the RSA keys and signatures come
// from node:crypto. This replaces the openssl commands the Python build used to run,
// so generating the dev certificate needs no external tool.
//
// The output is what the Python build's openssl commands produced:
// - a persistent local CA (devCA.pem / devCA-key.pem), self-signed, CN=Podium Dev CA,
//   basicConstraints CA:TRUE, keyUsage keyCertSign+cRLSign, valid 10 years;
// - a leaf (cert.pem / key.pem), signed by that CA, CN=Podium Dev Server, with the
//   SAN list, basicConstraints CA:FALSE, keyUsage digitalSignature+keyEncipherment,
//   extendedKeyUsage serverAuth.
'use strict';
const crypto = require('crypto');

// sha256WithRSAEncryption: the signature algorithm of both the dev CA and the leaf.
const SHA256_RSA_OID = '1.2.840.113549.1.1.11';
const CN_OID = '2.5.4.3';
const KEY_USAGE_OID = '2.5.29.15';
const SUBJECT_ALT_NAME_OID = '2.5.29.17';
const BASIC_CONSTRAINTS_OID = '2.5.29.19';
const EXTENDED_KEY_USAGE_OID = '2.5.29.37';
const SERVER_AUTH_OID = '1.3.6.1.5.5.7.3.1';

// keyUsage bit numbers (RFC 5280 4.2.1.3): the bits are numbered from the MSB of
// the first byte, so usage N is bit (7 - N % 8) of byte N div 8.
const KEY_CERT_SIGN = 5, CRL_SIGN = 6;
const DIGITAL_SIGNATURE = 0, KEY_ENCIPHERMENT = 2;

// ---------- minimal DER ----------

function derLength(length) {
  if (length < 0x80) return Buffer.from([length]);
  const bytes = [];
  while (length > 0) {
    bytes.unshift(length & 0xff);
    length >>>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTLV(tag, content) {
  return Buffer.concat([Buffer.from([tag]), derLength(content.length), content]);
}

// INTEGER: DER wants the top bit clear for positive values, so prefix a 0 byte if needed.
function derInteger(bytes) {
  if (bytes[0] & 0x80) bytes = Buffer.concat([Buffer.from([0x00]), bytes]);
  return derTLV(0x02, bytes);
}

function derOID(dotted) {
  const parts = dotted.split('.').map(Number);
  const bytes = [40 * parts[0] + parts[1]];
  for (const part of parts.slice(2)) {
    const chunk = [];
    let v = part;
    do {
      chunk.unshift(v & 0x7f);
      v >>>= 7;
    } while (v > 0);
    for (let i = 0; i < chunk.length - 1; i++) chunk[i] |= 0x80; // continuation bits
    bytes.push(...chunk);
  }
  return derTLV(0x06, Buffer.from(bytes));
}

// A Name holding a single commonName attribute, UTF8String-encoded (as openssl -subj does).
function derName(cn) {
  const atv = derTLV(0x30, Buffer.concat([derOID(CN_OID), derTLV(0x0c, Buffer.from(cn, 'utf8'))]));
  return derTLV(0x30, derTLV(0x31, atv)); // Name ::= SEQUENCE of RDN, RDN ::= SET of values
}

// UTCTime (YYMMDDHHMMSSZ), as openssl writes for dates before 2050.
function derUTCTime(date) {
  const p = (n) => String(n).padStart(2, '0');
  const s = p(date.getUTCFullYear() % 100) + p(date.getUTCMonth() + 1) + p(date.getUTCDate())
          + p(date.getUTCHours()) + p(date.getUTCMinutes()) + p(date.getUTCSeconds()) + 'Z';
  return derTLV(0x17, Buffer.from(s, 'ascii'));
}

// One extension: SEQUENCE { OID, BOOLEAN critical (optional), OCTET STRING value }.
function derExtension(oid, critical, value) {
  const parts = [derOID(oid)];
  if (critical) parts.push(derTLV(0x01, Buffer.from([0xff])));
  parts.push(derTLV(0x04, value));
  return derTLV(0x30, Buffer.concat(parts));
}

// keyUsage BIT STRING: its first content byte counts the unused bits of the last
// data byte; the usages themselves are packed MSB-first (see KEY_*_ constants).
function derKeyUsage(usages) {
  const bytes = [0, 0];
  for (const n of usages) bytes[n >> 3] |= 1 << (7 - (n % 8));
  const data = bytes[1] ? [bytes[0], bytes[1]] : [bytes[0]];
  let last = data[data.length - 1];
  let unused = 0;
  while (last && !(last & 1)) { unused++; last >>= 1; } // trailing zero bits of the last byte
  return derTLV(0x03, Buffer.from([unused, ...data]));
}

// basicConstraints: SEQUENCE { BOOLEAN cA }, empty meaning cA defaults to false.
function derBasicConstraints(ca) {
  return derTLV(0x30, ca ? derTLV(0x01, Buffer.from([0xff])) : Buffer.alloc(0));
}

// subjectAltName: SEQUENCE of GeneralNames, dNSName [2] IA5String, iPAddress [7] 4 bytes.
function derSAN(dnsNames, ipAddrs) {
  const names = [];
  for (const n of dnsNames) names.push(derTLV(0x82, Buffer.from(n, 'ascii')));
  for (const ip of ipAddrs) names.push(derTLV(0x87, Buffer.from(ip.split('.').map(Number))));
  return derTLV(0x30, Buffer.concat(names));
}

// ---------- certificate assembly ----------

// AlgorithmIdentifier ::= SEQUENCE { algorithm OID, parameters OPTIONAL }; RSA
// signatures carry no parameters, so the SEQUENCE holds just the OID.
function derAlgorithmIdentifier(oid) {
  return derTLV(0x30, derOID(oid));
}

// TBSCertificate ::= SEQUENCE { version [0], serialNumber, signature, issuer,
// validity, subject, subjectPublicKeyInfo, extensions [3] }
function tbsCertificate({ serial, issuerCn, subjectCn, notBefore, notAfter, spkiDer, extensions }) {
  return derTLV(0x30, Buffer.concat([
    derTLV(0xa0, derInteger(Buffer.from([0x02]))), // [0] EXPLICIT version: v3
    derInteger(serial),
    derAlgorithmIdentifier(SHA256_RSA_OID),
    derName(issuerCn),
    derTLV(0x30, Buffer.concat([derUTCTime(notBefore), derUTCTime(notAfter)])),
    derName(subjectCn),
    spkiDer, // SubjectPublicKeyInfo, exactly as node:crypto exports it
    derTLV(0xa3, derTLV(0x30, Buffer.concat(extensions))), // [3] EXPLICIT extensions
  ]));
}

// Certificate ::= SEQUENCE { tbsCertificate, signatureAlgorithm, signatureValue BIT STRING }
function certificate(tbsDer, signingKey) {
  const signature = crypto.sign('sha256', tbsDer, signingKey);
  return derTLV(0x30, Buffer.concat([
    tbsDer,
    derAlgorithmIdentifier(SHA256_RSA_OID),
    derTLV(0x03, Buffer.concat([Buffer.from([0x00]), signature])), // BIT STRING, zero unused bits
  ]));
}

// A random positive serial, as openssl's counter would give (but unique per cert).
function randomSerial() {
  const b = crypto.randomBytes(8);
  b[0] = (b[0] & 0x7f) || 1; // positive and not zero
  return b;
}

function generateKeyPair() {
  return crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
}

// The persistent local dev CA: self-signed, valid 10 years, allowed to sign other certs.
function createDevCA() {
  const { privateKey, publicKey } = generateKeyPair();
  const notBefore = new Date();
  const notAfter = new Date(notBefore);
  notAfter.setFullYear(notAfter.getFullYear() + 10);
  const extensions = [
    // RFC 5280 requires the extensions in ascending OID order:
    derExtension(KEY_USAGE_OID, true, derKeyUsage([KEY_CERT_SIGN, CRL_SIGN])),
    derExtension(BASIC_CONSTRAINTS_OID, true, derBasicConstraints(true)),
  ];
  const tbs = tbsCertificate({
    serial: randomSerial(), issuerCn: 'Podium Dev CA', subjectCn: 'Podium Dev CA',
    notBefore, notAfter, spkiDer: publicKey.export({ type: 'spki', format: 'der' }), extensions,
  });
  return { privateKey, der: certificate(tbs, privateKey) };
}

// The leaf cert the dev server presents: signed by the CA, valid for @days days
// (iOS Safari rejects TLS server certs valid for more than 398 days), with @dnsNames
// and @ipAddrs as its subjectAltName.
function createLeafCert({ caPrivateKey, caSubjectCn, dnsNames, ipAddrs, days = 397 }) {
  const { privateKey, publicKey } = generateKeyPair();
  const notBefore = new Date();
  const notAfter = new Date(notBefore.getTime() + days * 24 * 60 * 60 * 1000);
  const extensions = [
    // RFC 5280 requires the extensions in ascending OID order:
    derExtension(KEY_USAGE_OID, true, derKeyUsage([DIGITAL_SIGNATURE, KEY_ENCIPHERMENT])),
    derExtension(SUBJECT_ALT_NAME_OID, false, derSAN(dnsNames, ipAddrs)),
    derExtension(BASIC_CONSTRAINTS_OID, true, derBasicConstraints(false)),
    derExtension(EXTENDED_KEY_USAGE_OID, false, derTLV(0x30, derOID(SERVER_AUTH_OID))),
  ];
  const tbs = tbsCertificate({
    serial: randomSerial(), issuerCn: caSubjectCn, subjectCn: 'Podium Dev Server',
    notBefore, notAfter, spkiDer: publicKey.export({ type: 'spki', format: 'der' }), extensions,
  });
  return { privateKey, der: certificate(tbs, caPrivateKey) };
}

// PEM, with the CRLF line endings openssl writes (every PEM parser accepts them).
function toPem(label, der) {
  const body = der.toString('base64').replace(/(.{64})/g, '$1\r\n');
  return `-----BEGIN ${label}-----\r\n${body}\r\n-----END ${label}-----\r\n`;
}

module.exports = { createDevCA, createLeafCert, toPem };