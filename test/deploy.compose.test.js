// Public issue #3: deploy/docker-compose.yml runs the Dockerfile's image with nothing that contradicts it, and
// deploy/cloud.md tells the same volume. (Read as text: no YAML parser in the tree. Run for real when it changes.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.js';

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('the compose file fits the image: its port, its data folder, one server that comes back by itself', () => {
  const yml = read('deploy/docker-compose.yml').replace(/^\s*#.*$|\s+#.*$/gm, '');
  const image = read('Dockerfile');
  const env = (name) => new RegExp(`\\b${name}=(\\S+)`).exec(image)[1];
  assert.match(yml, /^\s+build: \.\.$/m, 'the repository root is the build context');
  // an empty HH_BIND is every address, IPv6 too (0.0.0.0 would drop IPv6); 127.0.0.1 is for a proxy on the same box
  assert.match(yml, new RegExp(`- "\\$\\{HH_BIND:-\\}:\\$\\{HH_PORT:-3000\\}:${env('PORT')}"`));
  const [, volume] = new RegExp(`- (\\w+):${env('HH_DATA_DIR')}$`, 'm').exec(yml);
  const [, name] = new RegExp(`^volumes:\\s+${volume}:\\s+name: (\\S+)$`, 'm').exec(yml);
  assert.match(yml, /^\s+restart: unless-stopped$/m);
  assert.match(yml, /HH_TRUST_PROXY: "\$\{HH_TRUST_PROXY:-0\}"/, 'the port is reached directly: no address from a header');
  assert.doesNotMatch(yml, /HH_DEV|HH_MODE|HH_DATA_DIR|replicas/, 'the image sets its mode and folder; never the dev routes, never two servers');
  const section = read('deploy/cloud.md').split('## Docker Compose')[1].split('\n## ')[0];
  for (const text of [section, read('deploy/docker-compose.yml')]) assert.match(text, /HH_TRUST_PROXY=1 HH_BIND=127\.0\.0\.1/, 'the two go together');
  assert.ok(section.includes(`-v ${name}:${env('HH_DATA_DIR')}`), 'the backup command reads the volume the file makes');
});
