import { loadConfig } from './config.js';
import { configureNxapi } from './nintendo.js';
import { startServer } from './server.js';

try {
  const config = loadConfig(process.env);
  configureNxapi(config.nxapiClientId);
  const server = await startServer(config);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => void server.stop().then(() => process.exit(0)));
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : 'Failed to start');
  process.exit(1);
}
