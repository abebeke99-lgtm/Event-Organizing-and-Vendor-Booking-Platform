import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import dotenv from 'dotenv';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getOpenAiApiKey, getOpenAiApiKeyStatus } from '../src/lib/openaiConfig.js';

const backendDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repositoryRoot = resolve(backendDirectory, '..');

test('OpenAI API key configuration rejects missing and example placeholders', () => {
  for (const value of [
    '',
    '   ',
    'your_openai_api_key',
    'your_api_key_here',
    'replace-with-your-key',
    'replace_me',
    'replace_with_your_real_openai_api_key',
    'sk-placeholder',
    'sk-placeholder-12345',
    'sk-example',
    'sk-proj-...',
    'example-api-key',
    'placeholder',
    '<api-key>',
  ]) {
    assert.equal(getOpenAiApiKey({ OPENAI_API_KEY: value }), null);
  }
  assert.deepEqual(getOpenAiApiKeyStatus({ OPENAI_API_KEY: 'sk-placeholder' }), {
    placeholderKeyDetected: true,
    validApiKey: 'missing',
  });
});

test('OpenAI API key configuration trims a real-looking secret without logging it', () => {
  assert.equal(getOpenAiApiKey({ OPENAI_API_KEY: '  sk-proj-abcdef1234567890  ' }), 'sk-proj-abcdef1234567890');
  assert.deepEqual(getOpenAiApiKeyStatus({ OPENAI_API_KEY: 'sk-proj-abcdef1234567890' }), {
    placeholderKeyDetected: false,
    validApiKey: 'configured',
  });
});

test('backend environment loads from the repository root and backend workspace', async () => {
  const configUrl = pathToFileURL(resolve(backendDirectory, 'src', 'lib', 'openaiConfig.js')).href;
  let backendEnvironment = {};
  try {
    backendEnvironment = dotenv.parse(await readFile(resolve(backendDirectory, '.env'), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const expectedStatus = getOpenAiApiKeyStatus(backendEnvironment);
  const source = `import { getOpenAiApiKey, getOpenAiApiKeyStatus } from ${JSON.stringify(configUrl)};
const key = process.env.OPENAI_API_KEY?.trim();
const status = getOpenAiApiKeyStatus();
console.log(JSON.stringify({
  loaded: Boolean(key),
  placeholder: status.placeholderKeyDetected,
  configured: Boolean(getOpenAiApiKey()),
}));`;

  for (const cwd of [repositoryRoot, backendDirectory]) {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', source], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, OPENAI_API_KEY: '' },
    });

    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout.trim());
    assert.equal(report.loaded, Boolean(backendEnvironment.OPENAI_API_KEY?.trim()));
    assert.equal(report.placeholder, expectedStatus.placeholderKeyDetected);
    assert.equal(report.configured, expectedStatus.validApiKey === 'configured');
  }
});

test('a deployment process key takes precedence over the backend env file', () => {
  const configUrl = pathToFileURL(resolve(backendDirectory, 'src', 'lib', 'openaiConfig.js')).href;
  const source = `import { getOpenAiApiKey, getOpenAiApiKeyStatus } from ${JSON.stringify(configUrl)};
const key = getOpenAiApiKey();
console.log(JSON.stringify({
  processValueWon: key === 'runtime-value-for-precedence-test',
  placeholderKeyDetected: getOpenAiApiKeyStatus().placeholderKeyDetected,
}));`;

  for (const cwd of [repositoryRoot, backendDirectory]) {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', source], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, OPENAI_API_KEY: 'runtime-value-for-precedence-test' },
    });

    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout.trim()), {
      processValueWon: true,
      placeholderKeyDetected: false,
    });
  }
});

test('backend startup script loads its environment from both supported working directories', () => {
  const startScript = resolve(repositoryRoot, 'scripts', 'development', 'start.js');

  for (const cwd of [repositoryRoot, backendDirectory]) {
    const result = spawnSync(process.execPath, [startScript], {
      cwd,
      encoding: 'utf8',
      env: {
        ...process.env,
        NODE_ENV: 'production',
        OPENAI_API_KEY: '',
        PORT: 'invalid',
      },
    });
    const output = `${result.stdout}\n${result.stderr}`;

    assert.equal(result.status, 1, output);
    assert.match(output, /PORT must be an integer between 1 and 65535\./);
    assert.doesNotMatch(output, /Required configuration is incomplete or invalid:[^\n]*OPENAI_API_KEY/);
    assert.doesNotMatch(output, /OPENAI_API_KEY=.*(?:sk-|secret)/i);
    assert.doesNotMatch(output, /Database connected\./);
  }
});

test('backend env example uses a recognizable non-secret OpenAI placeholder', async () => {
  const example = await readFile(resolve(backendDirectory, '.env.example'), 'utf8');
  assert.match(example, /^OPENAI_API_KEY=your_openai_api_key_here$/m);
  assert.doesNotMatch(example, /sk-(?:proj-)?[A-Za-z0-9]{20,}/);
});
