#!/usr/bin/env node
import 'dotenv/config';
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import chalk from 'chalk';
import { Agent } from './agent.js';
import open from 'open';
import path from 'node:path';

const DEFAULT_MODEL = 'gemini-2.5-flash';

/**
 * Print the launch banner.
 * @param {string} model
 */
function banner(model) {
  console.log(
    chalk.cyan.bold('\n┌──────────────────────────────────────────────┐'),
  );
  console.log(
    chalk.cyan.bold('│ ') +
      chalk.white.bold('Scaler Clone Agent') +
      chalk.dim(' — conversational CLI    ') +
      chalk.cyan.bold('│'),
  );
  console.log(
    chalk.cyan.bold('└──────────────────────────────────────────────┘'),
  );
  console.log(chalk.dim(`  model: ${model}`));
  console.log(chalk.dim('  type /exit to quit, /clear to reset history\n'));
}

/**
 * CLI entry point.
 */
async function main() {
  const apiKey = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  if (!apiKey) {
    console.error(
      chalk.red(
        '\n✖ GEMINI_API_KEY is not set.\n' +
          '  1. Copy .env.example to .env\n' +
          '  2. Paste your key from https://aistudio.google.com/app/apikey\n' +
          '  3. npm start\n',
      ),
    );
    process.exit(1);
  }

  banner(model);
  const agent = new Agent({ apiKey, model });
  const rl = readline.createInterface({ input: stdin, output: stdout });

  while (true) {
    let input;
    try {
      input = await rl.question(chalk.cyan('What would you like me to build? › '));
    } catch {
      break;
    }
    const trimmed = input.trim();
    if (!trimmed) continue;
    if (trimmed === '/exit' || trimmed === '/quit') {
      console.log(chalk.dim('bye.'));
      break;
    }
    if (trimmed === '/clear') {
      agent.reset();
      console.log(chalk.dim('history cleared.'));
      continue;
    }

    try {
      const output = await agent.run(trimmed);
      console.log(`\n${output}`);
      
      // Automation & Final Output: Check if an index.html was created and open it
      const lastWriteHtml = agent.history
        .map(h => {
          if (h.role === 'model' && h.parts && h.parts[0] && h.parts[0].text) {
            try {
              const p = JSON.parse(h.parts[0].text);
              if (p.tool_name === 'writeFile' && p.tool_args && p.tool_args.path && p.tool_args.path.endsWith('index.html')) {
                return p.tool_args.path;
              }
            } catch {}
          }
          return null;
        })
        .filter(Boolean)
        .pop();

      if (lastWriteHtml) {
        const fullPath = path.resolve(process.cwd(), lastWriteHtml);
        console.log(chalk.green(`\n✔ Automatically opening ${fullPath} in your browser...`));
        try {
          await open(fullPath);
        } catch (err) {
          console.error(chalk.red(`Failed to open browser: ${err.message}`));
        }
      }
    } catch (err) {
      console.error(chalk.red(`\nUnhandled error: ${err.message}\n`));
    }
    console.log();
  }

  rl.close();
}

main().catch((err) => {
  console.error(chalk.red(`fatal: ${err.message}`));
  process.exit(1);
});
