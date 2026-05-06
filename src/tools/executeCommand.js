import { exec } from 'node:child_process';
import { promisify } from 'node:util';

const execAsync = promisify(exec);

const DENYLIST = [
  /\brm\s+-rf\s+\//i,
  /\brm\s+-rf\s+\*/i,
  /\bsudo\b/i,
  /\bmkfs\b/i,
  /\bdd\s+if=/i,
  /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;:/, // fork bomb
  /\bshutdown\b/i,
  /\breboot\b/i,
  /\bchmod\s+(-R\s+)?777\s+\//i,
  /\b>\s*\/dev\/sd[a-z]/i,
  /\bcurl\b[^|]*\|\s*(sh|bash|zsh)/i, // curl ... | sh
  /\bwget\b[^|]*\|\s*(sh|bash|zsh)/i,
];

/**
 * Test whether a command string matches the denylist of dangerous patterns.
 * Exported for unit tests.
 * @param {string} cmd
 * @returns {RegExp | null} the matching pattern, or null if safe
 */
export function denylistMatch(cmd) {
  for (const pat of DENYLIST) {
    if (pat.test(cmd)) return pat;
  }
  return null;
}

/**
 * Run a shell command via child_process.exec under the cwd, with a 30s timeout.
 * Returns { stdout, stderr, exitCode } or { error } if blocked or it fails.
 * @param {{ cmd: string }} args
 * @returns {Promise<object>}
 */
export async function executeCommand({ cmd }) {
  if (typeof cmd !== 'string' || cmd.trim().length === 0) {
    return { error: 'cmd must be a non-empty string' };
  }
  const blocked = denylistMatch(cmd);
  if (blocked) {
    return {
      error: `command refused: matches denylist pattern ${blocked}`,
    };
  }
  try {
    const { stdout, stderr } = await execAsync(cmd, {
      cwd: process.cwd(),
      timeout: 30_000,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
    });
    return { stdout: stdout.toString(), stderr: stderr.toString(), exitCode: 0 };
  } catch (err) {
    return {
      stdout: err.stdout?.toString() ?? '',
      stderr: err.stderr?.toString() ?? err.message,
      exitCode: typeof err.code === 'number' ? err.code : 1,
    };
  }
}
