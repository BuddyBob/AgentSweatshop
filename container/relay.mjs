// The only way out of the robots' network: a pipe to the budget gateway on the host.
import net from 'node:net';
const [host, port] = process.argv.slice(2);
net.createServer((a) => {
  const b = net.connect(Number(port), host);
  const end = () => { a.destroy(); b.destroy(); };
  a.on('error', end).on('close', end); b.on('error', end).on('close', end);
  a.pipe(b).pipe(a);
}).listen(8080);
