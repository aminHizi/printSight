/**
 * Start the dashboard backend with a local MongoDB, without installing MongoDB.
 *
 * mongodb-memory-server downloads and manages a real mongod binary. By pointing
 * it at a fixed dbPath the data PERSISTS across restarts, so accounts, printers
 * and logs survive a Ctrl+C — an in-memory database would force you to register
 * again every run.
 *
 *   node scripts/dev-server.js
 *
 * If MONGODB_URI is already set (a real server, or Atlas), this defers to it and
 * starts nothing.
 */

require('dotenv').config();

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', '.mongo-data');
const PORT = Number(process.env.MONGO_DEV_PORT || 27018);

async function main() {
  if (process.env.MONGODB_URI) {
    console.log(`Using MONGODB_URI from the environment: ${process.env.MONGODB_URI}`);
    require('../server');
    return;
  }

  const { MongoMemoryServer } = require('mongodb-memory-server');

  fs.mkdirSync(DATA_DIR, { recursive: true });
  console.log('Starting local MongoDB (first run downloads the binary) ...');

  const mongod = await MongoMemoryServer.create({
    instance: {
      port: PORT,
      dbPath: DATA_DIR,
      storageEngine: 'wiredTiger',  // required for the data to survive a restart
    },
  });

  const uri = mongod.getUri('printsight');
  process.env.MONGODB_URI = uri;
  console.log(`MongoDB ready at ${uri}`);
  console.log(`   data directory: ${DATA_DIR}`);

  const shutdown = async (signal) => {
    console.log(`\n${signal} — stopping MongoDB ...`);
    try { await mongod.stop(); } catch { /* already gone */ }
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  require('../server');
}

main().catch((err) => {
  console.error('Failed to start the development database:', err.message);
  console.error('\nAlternatives:');
  console.error('  * install MongoDB locally and set MONGODB_URI=mongodb://localhost:27017/printsight');
  console.error('  * use MongoDB Atlas and put its connection string in backend/.env');
  process.exit(1);
});
