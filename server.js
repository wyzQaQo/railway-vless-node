'use strict';
// Minimal VLESS over WebSocket inbound, implemented with Node built-ins + ws.
// Routes: GET / -> "ok", GET /sub -> base64 subscription, /ws -> VLESS WS endpoint.

const http = require('http');
const net = require('net');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = parseInt(process.env.PORT || '8080', 10);
const UUID = (process.env.VLESS_UUID || '1e610189-9e7c-4c23-9d3a-98aa953ab840').toLowerCase();
const WS_PATH = '/ws';

// Region label is injected per deployment via REGION_LABEL; public host via PUBLIC_HOST.
const REGION_LABEL = process.env.REGION_LABEL || 'US West 美国加利福尼亚';
const PUBLIC_HOST = process.env.PUBLIC_HOST || '';

function uuidToBytes(u) {
  return Buffer.from(u.replace(/-/g, ''), 'hex');
}
const UUID_BYTES = uuidToBytes(UUID);

function parseVlessRequest(buf) {
  // buf: VLESS request header at start of WS binary message(s)
  // layout: ver(1) uuid(16) addonsLen(1) addons(n) cmd(1) port(2 BE) atyp(1) addr(var)
  if (buf.length < 1 + 16 + 1 + 1 + 2 + 1) return null;
  let off = 0;
  const ver = buf[off++];
  if (ver !== 0) return null;
  const id = buf.subarray(off, off + 16); off += 16;
  if (!id.equals(UUID_BYTES)) return { badUuid: true };
  const addonsLen = buf[off++];
  off += addonsLen; // skip addons (flow etc.)
  if (off + 1 + 2 + 1 > buf.length) return null;
  const cmd = buf[off++]; // 0x01 tcp, 0x02 udp
  const port = buf.readUInt16BE(off); off += 2;
  const atyp = buf[off++];
  let host;
  if (atyp === 1) { // IPv4
    if (off + 4 > buf.length) return null;
    host = Array.from(buf.subarray(off, off + 4)).join('.'); off += 4;
  } else if (atyp === 2) { // domain
    const len = buf[off++];
    if (off + len > buf.length) return null;
    host = buf.subarray(off, off + len).toString('utf8'); off += len;
  } else if (atyp === 3) { // IPv6
    if (off + 16 > buf.length) return null;
    const b = buf.subarray(off, off + 16); off += 16;
    const parts = []; for (let i = 0; i < 16; i += 2) parts.push(b.readUInt16BE(i).toString(16));
    host = parts.join(':');
  } else return null;
  return { cmd, host, port, headerLen: off, ver };
}

function httpUpgrade(response, socket, head, ctx) {
  // Placeholder: actual WS handled by ws server via noServer below.
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('ok');
    return;
  }
  if (req.method === 'GET' && req.url.split('?')[0] === '/sub') {
    const links = buildSubscription();
    const b64 = Buffer.from(links, 'utf8').toString('base64');
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(b64);
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('not found');
});

const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  const path = (req.url || '').split('?')[0];
  if (path !== WS_PATH) { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

wss.on('connection', (ws) => {
  let outbound = null;
  let headerParsed = false;
  let buffer = Buffer.alloc(0);
  let destroyed = false;

  function cleanup() {
    if (destroyed) return;
    destroyed = true;
    if (outbound) { try { outbound.destroy(); } catch (_) {} }
  }
  ws.on('close', cleanup);
  ws.on('error', cleanup);

  ws.on('message', (data, isBinary) => {
    if (destroyed) return;
    let chunk = Buffer.isBuffer(data) ? data : Buffer.from(data);
    if (!headerParsed) {
      buffer = Buffer.concat([buffer, chunk]);
      const parsed = parseVlessRequest(buffer);
      if (!parsed) {
        if (buffer.length > 64 * 1024) { cleanup(); ws.close(); }
        return; // wait for more bytes
      }
      if (parsed.badUuid) { cleanup(); ws.close(); return; }
      headerParsed = true;
      // Send VLESS response header: ver(1) + addonsLen(0)
      ws.send(Buffer.from([0x00, 0x00]), { binary: true });
      const rest = buffer.subarray(parsed.headerLen);
      buffer = Buffer.alloc(0);
      if (parsed.cmd !== 0x01) { cleanup(); ws.close(); return; } // TCP only
      outbound = net.connect({ host: parsed.host, port: parsed.port });
      outbound.on('connect', () => {
        if (rest.length) outbound.write(rest);
      });
      outbound.on('data', (d) => {
        if (!destroyed && ws.readyState === ws.OPEN) ws.send(d, { binary: true });
      });
      outbound.on('error', cleanup);
      outbound.on('close', () => { if (!destroyed) ws.close(); });
      return;
    }
    if (outbound && !outbound.destroyed) outbound.write(chunk);
  });
});

function vlessLink(label, host) {
  const name = encodeURIComponent(label);
  // VLESS URL: vless://uuid@host:80?encryption=none&security=none&type=ws&path=%2Fws#name
  return `vless://${UUID}@${host}:80?encryption=none&security=none&type=ws&path=%2Fws#${name}`;
}

function buildSubscription() {
  const us = process.env.SUB_US_HOST || PUBLIC_HOST;
  const sg = process.env.SUB_SG_HOST || PUBLIC_HOST;
  const lines = [];
  if (us) lines.push(vlessLink('美国加利福尼亚机房', us));
  if (sg) lines.push(vlessLink('新加坡机房', sg));
  return lines.join('\n') + (lines.length ? '\n' : '');
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`VLESS WS service listening on 0.0.0.0:${PORT}`);
  console.log(`UUID: ${UUID}`);
  console.log(`Region: ${REGION_LABEL}`);
});
