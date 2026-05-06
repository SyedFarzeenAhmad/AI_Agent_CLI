import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSystemPrompt } from '../src/systemPrompt.js';

test('system prompt separates writeFile from fetchUrl with concrete examples', () => {
  const prompt = buildSystemPrompt();

  assert.match(
    prompt,
    /writeFile takes \{path, content\} where content is the full file body as a string\. It does NOT take a 'url' field\. Do not confuse writeFile \(writes a string to disk\) with fetchUrl \(fetches a remote page\)\./,
  );
  assert.match(prompt, /TOOL: writeFile[\s\S]*Exact args object:\n  \{ "path": string, "content": string \}/);
  assert.match(prompt, /"tool_name": "writeFile"[\s\S]*"path": "scaler_clone\/index\.html"/);
  assert.match(prompt, /"content": "<!doctype html>\\n<html lang=/);
  assert.match(prompt, /TOOL: fetchUrl[\s\S]*Exact args object:\n  \{ "url": string, "mode"\?: "html" \| "text" \}/);
});

test('worked folder example writes real HTML content, not a url', () => {
  const prompt = buildSystemPrompt();
  const exampleStart = prompt.indexOf('== EXAMPLE 2:');
  const exampleEnd = prompt.indexOf('== EXAMPLE 3:');
  const example = prompt.slice(exampleStart, exampleEnd);

  assert.ok(exampleStart >= 0 && exampleEnd > exampleStart);
  assert.match(example, /"tool_name": "createDirectory"/);
  assert.match(example, /"tool_name": "writeFile"/);
  assert.match(example, /"path": "landing\/index\.html"/);
  assert.match(example, /"content": "<!doctype html>\\n<html lang=/);
  assert.doesNotMatch(example, /"tool_args": \{ "path": "landing\/index\.html", "url":/);
});
