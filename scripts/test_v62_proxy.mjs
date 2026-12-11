import http from 'node:http';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { attachWebsocketProxy } from './v62_websocket_proxy.mjs';
const backend = http.createServer();
backend.on('upgrade', (req, sock) => {
  assert.equal(req.url, '/ws/telematics');
  const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  sock.write(Buffer.concat([Buffer.from([0x81,5]), Buffer.from('hello')]));
});
backend.listen(0,'127.0.0.1'); await once(backend,'listening');
const gateway = http.createServer();
let up = true;
const close = attachWebsocketProxy(gateway, backend.address().port, () => up);
gateway.listen(0,'127.0.0.1'); await once(gateway,'listening');
const url = `ws://127.0.0.1:${gateway.address().port}/ws/telematics`;
try {
  const ws = new WebSocket(url);
  const data = await new Promise((resolve,reject) => { const t = setTimeout(() => reject(Error('timeout')), 3000); ws.addEventListener('message', e => {clearTimeout(t);resolve(e.data)},{once:true}); ws.addEventListener('error', e => {clearTimeout(t);reject(Error('handshake failed'))},{once:true}); });
  assert.equal(data,'hello'); ws.close(); up = false;
  const offline = new WebSocket(url);
  await new Promise((resolve,reject) => { const t=setTimeout(()=>reject(Error('offline timeout')),3000); offline.addEventListener('error',()=>{clearTimeout(t);resolve()},{once:true}); offline.addEventListener('open',()=>{clearTimeout(t);reject(Error('offline accepted'))},{once:true}); });
  console.log('PASS: actual loopback WebSocket upgrade, forwarded frame, and offline rejection (synthetic test upstream, not RouteShield backend)');
} finally { close(); gateway.close(); backend.close(); }
