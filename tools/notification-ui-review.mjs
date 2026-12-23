// Development only. The local fixture loads the actual single-file Hub build.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const port = Number(process.argv[2] ?? 48963);
const routes = new Map([
    ['/', ['tests/browser-notifications/index.html', 'text/html']],
    ['/review.js', ['tests/browser-notifications/review.js', 'text/javascript']],
    ['/build/miemie-hub.js', ['build/miemie-hub.js', 'text/javascript']],
]);

const server = createServer(async (request, response) => {
    const route = routes.get(new URL(request.url, 'http://localhost').pathname);
    if (!route) {
        response.writeHead(404).end();
        return;
    }
    try {
        const bytes = await readFile(new URL('../' + route[0], import.meta.url));
        response.writeHead(200, {'Content-Type': route[1] + '; charset=utf-8', 'Cache-Control': 'no-store'}).end(bytes);
    } catch {
        response.writeHead(503).end('Run npm run build first.');
    }
});
server.listen(port, '127.0.0.1', () => console.log(`Hub notification review at http://127.0.0.1:${port}/`));
