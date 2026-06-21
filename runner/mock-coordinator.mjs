// Mock coordinator — a stand-in for the cloud relay, so you can test the runner
// end-to-end on your machine WITHOUT the Worker or phone yet.
//
// It opens a WebSocket server, waits for the runner to connect, then lets you
// type tasks in the terminal and watch them execute (streamed back live).
//
//   Terminal 1:  npm run mock
//   Terminal 2:  npm start

import 'dotenv/config';
import readline from 'node:readline';
import { WebSocketServer } from 'ws';

const PORT = process.env.PORT || 8787;
const DEVICE_TOKEN = process.env.DEVICE_TOKEN || 'dev-token';

const wss = new WebSocketServer({ port: PORT });
let runner = null;

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
function ask() {
  if (!runner) return; // wait until a runner is connected
  rl.question('\n💬 task for Gabby > ', (line) => {
    line = line.trim();
    if (!line) return ask();
    if (!runner) { console.log('(no runner connected)'); return; }
    const id = Math.random().toString(36).slice(2, 8);
    runner.send(JSON.stringify({ type: 'task', id, prompt: line }));
    console.log('   … sent task', id, '(working — results will stream below)');
    // Do not re-prompt here; we re-prompt when the result/error arrives.
  });
}

wss.on('connection', (sock, req) => {
  // light auth: header must match the shared token
  const token = req.headers['x-device-token'];
  if (token !== DEVICE_TOKEN) {
    console.log('✖ rejected a connection (bad device token)');
    sock.close();
    return;
  }
  runner = sock;

  sock.on('message', (raw) => {
    let m; try { m = JSON.parse(raw.toString()); } catch { return; }
    switch (m.type) {
      case 'hello':
        console.log(`\n✅ runner "${m.name}" connected — cwd ${m.cwd}`);
        ask();
        break;
      case 'chunk':
        process.stdout.write(`\n🟦 ${m.text}\n`);
        break;
      case 'result':
        console.log(`\n✅ result:\n${m.text}${m.cost != null ? `\n   (cost $${m.cost})` : ''}`);
        ask();
        break;
      case 'error':
        console.log(`\n❌ error: ${m.message}`);
        ask();
        break;
      case 'pong':
        break;
    }
  });

  sock.on('close', () => { console.log('\n○ runner disconnected'); if (runner === sock) runner = null; });
});

// keepalive ping every 30s
setInterval(() => { if (runner && runner.readyState === 1) runner.send(JSON.stringify({ type: 'ping' })); }, 30000);

console.log(`Mock coordinator listening on ws://localhost:${PORT}`);
console.log('Now start the runner in another terminal:  npm start');
