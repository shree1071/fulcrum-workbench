import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { parse } from 'yaml';

const compose = parse(readFileSync(new URL('../demo-ecommerce/docker-compose.yml', import.meta.url),'utf8'));
for (const [service, memory, cpu] of [['redis','96m',0.25],['checkout-api','160m',0.5],['storefront','128m',0.5]]) {
  test('laptop resource limits for ' + service, () => {
    const config = compose.services[service];
    assert.equal(config.mem_limit, memory);
    assert.equal(Number(config.cpus), cpu);
    assert.equal(config.logging.options['max-file'],'2');
    assert.equal(config.logging.options['max-size'],'5m');
    assert.ok(config.ports.every(port => port.startsWith('127.0.0.1:')));
  });
}
