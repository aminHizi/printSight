/**
 * Seed a DEMO account so the dashboard can be exercised end to end.
 *
 * This is a local development fixture that exists only in the MongoDB managed
 * by scripts/dev-server.js. It creates the account only: printers are added
 * through Connect Node, where a Bambu Lab printer is saved only after the
 * detection edge has verified its IP address, serial number and access code.
 *
 *   node scripts/seed-demo.js
 *   node scripts/seed-demo.js --email you@example.com --password s3cret
 */

require('dotenv').config();

const mongoose = require('mongoose');
const bcrypt = require('bcrypt');

const User = require('../models/User');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const EMAIL = arg('email', 'demo@printsight.local');
const PASSWORD = arg('password', 'demo1234');
const NAME = arg('name', 'Demo Operator');

async function main() {
  const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27018/printsight';
  await mongoose.connect(uri);

  if (await User.findOne({ email: EMAIL })) {
    console.log(`User already exists: ${EMAIL}`);
  } else {
    await new User({ email: EMAIL, name: NAME, password: await bcrypt.hash(PASSWORD, 10) }).save();
    console.log(`Created user: ${EMAIL}`);
  }

  console.log('\n' + '='.repeat(58));
  console.log('  DEMO ACCOUNT — local database only');
  console.log('='.repeat(58));
  console.log(`  email    : ${EMAIL}`);
  console.log(`  password : ${PASSWORD}`);
  console.log('='.repeat(58));
  console.log('\n  Then: Connect Node -> Bambu Lab -> IP, serial number, access code.');

  await mongoose.disconnect();
}

main().catch((err) => {
  console.error('Seed failed:', err.message);
  process.exit(1);
});
