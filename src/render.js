import chalk from 'chalk';

/**
 * Truncate a string to n chars with an ellipsis suffix.
 * @param {string} s
 * @param {number} n
 */
const truncate = (s, n) => (s.length > n ? s.slice(0, n) + '…' : s);

/**
 * Pretty-print a single agent step to the console.
 * @param {{ step: string, content?: string, tool_name?: string, tool_args?: object }} parsed
 */
export function renderStep(parsed) {
  const { step, content = '', tool_name, tool_args } = parsed;
  if (step === 'THINK') {
    console.log(chalk.dim(`  [THINK] ${content}`));
  } else if (step === 'TOOL') {
    const args = tool_args ? JSON.stringify(tool_args) : '{}';
    console.log(
      chalk.yellow(`  [TOOL → ${tool_name}] `) + chalk.dim(truncate(args, 240)),
    );
  } else if (step === 'START') {
    console.log(chalk.dim(`  [START] ${content}`));
  } else if (step === 'OUTPUT') {
    console.log(chalk.green.bold(`agent › `) + content);
  }
}

/**
 * Print an OBSERVE line in compact form.
 * @param {unknown} result
 */
export function renderObserve(result) {
  const s = typeof result === 'string' ? result : JSON.stringify(result);
  console.log(chalk.dim(`  [OBSERVE] ${truncate(s, 200)}`));
}

/**
 * Print a visible drift indicator when a tool returns an error — usually
 * because the model hallucinated bad args. The error itself is also fed
 * back as an OBSERVATION so the model can self-correct.
 * @param {string} toolName
 * @param {unknown} args
 * @param {string} errorMsg
 */
export function renderDrift(toolName, args, errorMsg) {
  const argsStr = args ? JSON.stringify(args) : '{}';
  console.log(
    chalk.red(`  [DRIFT → ${toolName}] `) +
      chalk.red(errorMsg) +
      chalk.dim(`  args=${truncate(argsStr, 200)}`),
  );
}

/**
 * Try to parse a model response as a single JSON object matching the schema.
 * Strips ```json fences if the model added any. Returns null on failure.
 * @param {string} text
 * @returns {object | null}
 */
export function parseStep(text) {
  if (!text) return null;
  let t = text.trim();
  if (t.startsWith('```')) {
    t = t.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  }
  try {
    const obj = JSON.parse(t);
    if (
      obj &&
      typeof obj === 'object' &&
      typeof obj.step === 'string' &&
      typeof obj.content === 'string'
    ) {
      return obj;
    }
    return null;
  } catch {
    return null;
  }
}
