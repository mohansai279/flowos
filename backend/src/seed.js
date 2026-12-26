// seed.js: creates a small demo project, "Shop API", so there is something to explore.
// The demo pull requests are sample rows, not real GitHub pull requests.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { closeDb, initDb, one, query } from './db.js';
import { hashPassword } from './security.js';
import { projectRoot } from './services/files.js';
import { git, initRepo } from './services/git.js';
import { createTask } from './services/automation.js';

await initDb();
if (await one(`SELECT 1 FROM projects WHERE key = 'SHOP'`)) {
  console.log('The demo project already exists.');
  await closeDb();
  process.exit(0);
}
const password = process.env.DEMO_PASSWORD || crypto.randomBytes(9).toString('base64url');
const user = await one(`INSERT INTO users (email, name, password_hash) VALUES ('demo@flowos.dev', 'Demo Developer', $1)
  ON CONFLICT (email) DO UPDATE SET password_hash = $1 RETURNING *`, [await hashPassword(password)]);
const project = await one(`INSERT INTO projects (name, key, description) VALUES ('Shop API', 'SHOP', 'Cart and checkout service for an online shop') RETURNING *`);
await query(`INSERT INTO members VALUES ($1, $2, 'owner')`, [project.id, user.id]);

await createTask(project.id, { title: 'Add shipping cost to the order total', description: 'Orders under 500 rupees pay 40 rupees for shipping. See src/shipping.js.' });
await createTask(project.id, { title: 'Checkout crashes when the cart has no coupon', type: 'bug', priority: 'high', description: 'Customers without a coupon code get an error at checkout. The discount code should treat a missing coupon as zero discount.' });
await createTask(project.id, { title: 'Show order history for a customer', description: 'New endpoint that lists past orders, newest first.', priority: 'low' });
await query(`UPDATE tasks SET status = 'in_progress' WHERE project_id = $1 AND number = 1`, [project.id]);

await initRepo(project.id, 'Shop API');
const root = projectRoot(project.id);
const daysAgo = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
async function commit(days, author, message, files) {
  for (const [name, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.writeFile(path.join(root, name), text);
  }
  await git(project.id, ['add', '-A']);
  const email = `${author.toLowerCase().replace(' ', '.')}@example.com`;
  await git(project.id, ['commit', '-q', '-m', message], { env: {
    GIT_AUTHOR_NAME: author, GIT_AUTHOR_EMAIL: email, GIT_AUTHOR_DATE: daysAgo(days),
    GIT_COMMITTER_NAME: author, GIT_COMMITTER_EMAIL: email, GIT_COMMITTER_DATE: daysAgo(days),
  } });
}

await commit(9, 'Asha Rao', 'Add cart with item totals', {
  'package.json': JSON.stringify({ name: 'shop-api', version: '0.3.0', type: 'module', scripts: { test: 'node --test' } }, null, 2) + '\n',
  'src/cart.js': `// Adds up the price of every item in the cart.
export function cartTotal(cart) {
  return cart.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
}
`,
  'test/cart.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { cartTotal } from '../src/cart.js';

test('adds up the items', () => {
  const cart = { items: [{ price: 100, quantity: 2 }, { price: 50, quantity: 1 }] };
  assert.equal(cartTotal(cart), 250);
});
`,
});
await commit(6, 'Vikram Shah', 'Add coupon discounts to checkout\n\nPart of SHOP-2 follow-up work.', {
  'src/discount.js': `// Works out how much money a coupon takes off.
export function discountFor(total, coupon) {
  const percent = coupon.percent;
  return Math.round(total * percent / 100);
}
`,
  'src/checkout.js': `import { cartTotal } from './cart.js';
import { discountFor } from './discount.js';

// Returns the final amount the customer pays.
export function checkout(cart) {
  const total = cartTotal(cart);
  const discount = discountFor(total, cart.coupon);
  return { total, discount, toPay: total - discount };
}
`,
  'test/checkout.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { checkout } from '../src/checkout.js';

const items = [{ price: 200, quantity: 1 }];

test('applies a coupon', () => {
  assert.equal(checkout({ items, coupon: { percent: 10 } }).toPay, 180);
});

test('works without a coupon', () => {
  assert.equal(checkout({ items }).toPay, 200);
});
`,
});
await commit(3, 'Asha Rao', 'SHOP-1 Start shipping rules', {
  'src/shipping.js': `// Orders under 500 rupees pay 40 rupees for shipping.
export function shippingFor(total) {
  return total < 500 ? 40 : 0;
}
`,
});

const addDoc = (title, body) => query('INSERT INTO docs (project_id, title, body) VALUES ($1,$2,$3)', [project.id, title, body]);
await addDoc('Coupon rules', `# Coupon rules

- A coupon is optional. Most customers do not have one.
- With no coupon, the discount is zero.
- A coupon has a percent between 1 and 90.

The code is in src/discount.js, and checkout uses it in src/checkout.js.`);
await addDoc('How to run the project', `# How to run the project

Open the terminal and type:

    npm test

Every test must pass before you commit.`);
await addDoc('Shipping policy', `# Shipping policy

Orders under 500 rupees pay 40 rupees. Bigger orders ship free.`);

const addLog = (minutes, level, message, stack = '') => query(
  'INSERT INTO logs (project_id, level, source, message, stack, created_at) VALUES ($1,$2,$3,$4,$5,$6)',
  [project.id, level, 'shop-api', message, stack, new Date(Date.now() - minutes * 60_000).toISOString()]);
const crash = `TypeError: Cannot read properties of undefined (reading 'percent')
    at discountFor (/app/src/discount.js:3:26)
    at checkout (/app/src/checkout.js:7:20)`;
await addLog(240, 'info', 'Server started on port 3000');
await addLog(190, 'error', 'Checkout failed: coupon is undefined', crash);
await addLog(120, 'warn', 'Slow response from payment service: 2300 ms');
await addLog(65, 'error', 'Checkout failed: coupon is undefined', crash);
await addLog(12, 'error', 'Checkout failed: coupon is undefined', crash);

const addPull = (number, title, state, branch, author) => query(
  `INSERT INTO pull_requests (project_id, number, title, body, state, branch, author) VALUES ($1,$2,$3,'Sample pull request from the demo data.',$4,$5,$6)`,
  [project.id, number, title, state, branch, author]);
await addPull(4, 'Coupon discounts at checkout', 'merged', 'coupon-discounts', 'vikram');
await addPull(5, 'SHOP-1 Shipping cost rules', 'open', 'SHOP-1-shipping', 'asha');

console.log(`Demo ready. Log in with demo@flowos.dev and password: ${password}`);
await closeDb();
