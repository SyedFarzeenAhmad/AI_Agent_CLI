import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Agent } from '../src/agent.js';

const realLog = console.log;
const realErr = console.error;

before(() => {
  console.log = () => {};
  console.error = () => {};
});

after(() => {
  console.log = realLog;
  console.error = realErr;
});

function snapshot(value) {
  return JSON.parse(JSON.stringify(value));
}

/**
 * Build an Agent with a scripted _callModel so the loop logic can be tested
 * without hitting the real Gemini API.
 * @param {string[] | ((ctx: { call: number, contents: object[] }) => string | Promise<string>)} script
 */
function makeScriptedAgent(script) {
  const agent = new Agent({ apiKey: 'test', model: 'fake' });
  let i = 0;
  const seen = [];

  agent._callModel = async (contents) => {
    seen.push(snapshot(contents));
    if (typeof script === 'function') {
      return script({ call: i++, contents });
    }
    if (i >= script.length) {
      throw new Error(`script exhausted at call #${i}`);
    }
    return script[i++];
  };

  return { agent, calls: () => i, seen };
}

async function withTempCwd(fn) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-test-'));
  const orig = process.cwd();
  process.chdir(tmp);
  try {
    await fn(tmp);
  } finally {
    process.chdir(orig);
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

test('agent sends invalid writeFile args as [OBSERVATION] and self-corrects', async () => {
  await withTempCwd(async (tmp) => {
    const { agent, calls } = makeScriptedAgent(({ call, contents }) => {
      if (call === 0) {
        return JSON.stringify({
          step: 'TOOL',
          tool_name: 'writeFile',
          tool_args: { path: 'foo.txt', url: 'http://example.com' },
          content: 'first attempt with drift',
        });
      }

      if (call === 1) {
        const last = contents.at(-1);
        assert.equal(last.role, 'user');
        assert.match(last.parts[0].text, /^\[OBSERVATION\] /);
        assert.match(last.parts[0].text, /"step":"OBSERVE"/);
        assert.match(last.parts[0].text, /missing required arg \\"content\\"/);
        assert.match(last.parts[0].text, /It does not take \\"url\\"/);
        return JSON.stringify({
          step: 'THINK',
          content: 'The observation says content is missing; writeFile needs path and content.',
        });
      }

      if (call === 2) {
        return JSON.stringify({
          step: 'TOOL',
          tool_name: 'writeFile',
          tool_args: { path: 'foo.txt', content: 'hello world' },
          content: 'corrected writeFile call',
        });
      }

      return JSON.stringify({ step: 'OUTPUT', content: 'wrote foo.txt' });
    });

    const out = await agent.run('write a file');
    assert.equal(out, 'wrote foo.txt');
    assert.equal(calls(), 4);

    const written = await fs.readFile(path.join(tmp, 'foo.txt'), 'utf8');
    assert.equal(written, 'hello world');
  });
});

test('agent feeds tool implementation errors back as user observations', async () => {
  await withTempCwd(async () => {
    const { agent } = makeScriptedAgent(({ call, contents }) => {
      if (call === 0) {
        return JSON.stringify({
          step: 'TOOL',
          tool_name: 'readFile',
          tool_args: { path: 'missing.txt' },
          content: 'try reading a missing file',
        });
      }

      if (call === 1) {
        const last = contents.at(-1);
        assert.equal(last.role, 'user');
        assert.match(last.parts[0].text, /^\[OBSERVATION\] /);
        assert.match(last.parts[0].text, /"error":/);
        assert.match(last.parts[0].text, /missing\.txt/);
        return JSON.stringify({
          step: 'THINK',
          content: 'The file is missing; I can report that instead of stopping the loop.',
        });
      }

      return JSON.stringify({
        step: 'OUTPUT',
        content: 'missing.txt does not exist',
      });
    });

    const out = await agent.run('read missing.txt');
    assert.equal(out, 'missing.txt does not exist');
  });
});

test('scripted Scaler clone recovers from writeFile url drift and completes', async () => {
  await withTempCwd(async (tmp) => {
    const html = '<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8">\n  <title>Scaler Clone</title>\n  <link rel="stylesheet" href="styles.css">\n</head>\n<body>\n  <header>ScalerLab</header>\n  <main><section class="hero"><h1>Engineer your way into top tech.</h1></section></main>\n  <footer>Built for practice.</footer>\n  <script src="script.js" defer></script>\n</body>\n</html>\n';
    const css = 'body{margin:0;font-family:system-ui;background:#0b1224;color:white}.hero{padding:6rem 2rem}header,footer{padding:1.25rem 2rem}.cta{background:#ff6c2c}\n';
    const js = 'window.addEventListener("scroll",()=>document.body.classList.toggle("scrolled",window.scrollY>20));\n';

    const { agent, calls } = makeScriptedAgent(({ call, contents }) => {
      if (call === 0) {
        return JSON.stringify({ step: 'START', content: 'Create a Scaler-inspired clone.' });
      }
      if (call === 1) {
        return JSON.stringify({ step: 'THINK', content: 'Need folder plus HTML, CSS, and JS.' });
      }
      if (call === 2) {
        return JSON.stringify({ step: 'THINK', content: 'Create directory, write files, verify.' });
      }
      if (call === 3) {
        return JSON.stringify({
          step: 'TOOL',
          tool_name: 'createDirectory',
          tool_args: { path: 'scaler_clone' },
          content: 'create folder',
        });
      }
      if (call === 4) {
        return JSON.stringify({
          step: 'TOOL',
          tool_name: 'writeFile',
          tool_args: { path: 'scaler_clone/index.html', url: 'https://www.scaler.com' },
          content: 'bad writeFile call',
        });
      }
      if (call === 5) {
        const last = contents.at(-1);
        assert.equal(last.role, 'user');
        assert.match(last.parts[0].text, /^\[OBSERVATION\] /);
        assert.match(last.parts[0].text, /missing required arg/);
        assert.match(last.parts[0].text, /content/);
        assert.match(last.parts[0].text, /It does not take \\"url\\"/);
        return JSON.stringify({
          step: 'TOOL',
          tool_name: 'writeFile',
          tool_args: { path: 'scaler_clone/index.html', content: html },
          content: 'corrected writeFile with full HTML content',
        });
      }
      if (call === 6) {
        return JSON.stringify({
          step: 'TOOL',
          tool_name: 'writeFile',
          tool_args: { path: 'scaler_clone/styles.css', content: css },
          content: 'write CSS',
        });
      }
      if (call === 7) {
        return JSON.stringify({
          step: 'TOOL',
          tool_name: 'writeFile',
          tool_args: { path: 'scaler_clone/script.js', content: js },
          content: 'write JS',
        });
      }
      if (call === 8) {
        return JSON.stringify({
          step: 'TOOL',
          tool_name: 'listDirectory',
          tool_args: { path: 'scaler_clone' },
          content: 'verify files',
        });
      }
      return JSON.stringify({
        step: 'OUTPUT',
        content: 'Built scaler_clone with index.html, styles.css, and script.js.',
      });
    });

    const out = await agent.run('Clone the Scaler Academy website into scaler_clone');
    assert.equal(out, 'Built scaler_clone with index.html, styles.css, and script.js.');
    assert.equal(calls(), 10);

    const entries = await fs.readdir(path.join(tmp, 'scaler_clone'));
    assert.deepEqual(entries.sort(), ['index.html', 'script.js', 'styles.css']);
    assert.equal(await fs.readFile(path.join(tmp, 'scaler_clone/index.html'), 'utf8'), html);
    assert.equal(await fs.readFile(path.join(tmp, 'scaler_clone/styles.css'), 'utf8'), css);
    assert.equal(await fs.readFile(path.join(tmp, 'scaler_clone/script.js'), 'utf8'), js);
  });
});

test('agent feeds tool error back as [OBSERVATION] with role=user', async () => {
  await withTempCwd(async () => {
    const { agent } = makeScriptedAgent([
      JSON.stringify({ step: 'THINK', content: 't1' }),
      JSON.stringify({ step: 'THINK', content: 't2' }),
      JSON.stringify({
        step: 'TOOL',
        tool_name: 'writeFile',
        tool_args: { path: 'x.txt' },
        content: 'bad call',
      }),
      JSON.stringify({ step: 'OUTPUT', content: 'gave up' }),
    ]);

    const out = await agent.run('go');
    assert.equal(out, 'gave up');

    const obs = agent.history.find(
      (m) =>
        m.role === 'user' &&
        m.parts?.[0]?.text?.startsWith('[OBSERVATION]') &&
        m.parts[0].text.includes('error'),
    );
    assert.ok(obs, 'tool error must be pushed back as a user-role [OBSERVATION] message');
    assert.match(obs.parts[0].text, /missing required arg/);
    assert.match(obs.parts[0].text, /content/);
  });
});

test('agent does not exit loop on repeated tool errors', async () => {
  await withTempCwd(async () => {
    const { agent, calls } = makeScriptedAgent([
      JSON.stringify({ step: 'TOOL', tool_name: 'writeFile', tool_args: { path: 'a' }, content: '1' }),
      JSON.stringify({ step: 'TOOL', tool_name: 'writeFile', tool_args: { path: 'a' }, content: '2' }),
      JSON.stringify({ step: 'TOOL', tool_name: 'writeFile', tool_args: { path: 'a' }, content: '3' }),
      JSON.stringify({ step: 'TOOL', tool_name: 'writeFile', tool_args: { path: 'a' }, content: '4' }),
      JSON.stringify({ step: 'TOOL', tool_name: 'writeFile', tool_args: { path: 'a' }, content: '5' }),
      JSON.stringify({ step: 'OUTPUT', content: 'finally done' }),
    ]);

    const out = await agent.run('keep failing');
    assert.equal(out, 'finally done');
    assert.equal(calls(), 6);
  });
});

test('agent exits cleanly after 3 consecutive invalid-JSON responses', async () => {
  const { agent, calls } = makeScriptedAgent([
    'not json at all',
    '{ still: not, valid }',
    '<html>nope</html>',
    'still garbage',
  ]);

  const out = await agent.run('break me');
  assert.match(out, /invalid JSON 3 times/);
  assert.equal(calls(), 3);
});
