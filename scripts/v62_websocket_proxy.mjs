import http from 'node:http';
export function attachWebsocketProxy(server, apiPort, backendAvailable = () => true) {
  const sockets = new Set();
  server.on('upgrade', (req, client, head) => {
    if (!req.url?.startsWith('/ws/') || !backendAvailable()) {
      client.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n'); return;
    }
    sockets.add(client);
    client.on('close', () => sockets.delete(client));
    const upstream = http.request({ hostname: '127.0.0.1', port: apiPort, path: req.url, method: req.method, headers: {...req.headers, host: `127.0.0.1:${apiPort}`} });
    const fail = () => client.destroy();
    upstream.on('error', fail);
    client.on('error', () => upstream.destroy());
    upstream.on('response', (res) => {
      client.end(`HTTP/1.1 ${res.statusCode || 502} Rejected\r\nConnection: close\r\n\r\n`); res.resume();
    });
    upstream.on('upgrade', (res, socket, tail) => {
      const headers = res.rawHeaders.reduce((acc, v, i) => acc + (i % 2 === 0 ? v + ': ' : v + '\r\n'), '');
      client.write(`HTTP/1.1 ${res.statusCode} ${res.statusMessage}\r\n${headers}\r\n`);
      if (tail.length) client.write(tail);
      if (head.length) socket.write(head);
      socket.on('error', fail); client.on('close', () => socket.destroy());
      socket.on('close', () => client.destroy());
      client.pipe(socket); socket.pipe(client);
    });
    upstream.end();
  });
  return () => { for (const socket of sockets) socket.destroy(); };
}
