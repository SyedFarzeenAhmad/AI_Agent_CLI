import { fetchUrl } from './fetchUrl.js';
import { executeCommand } from './executeCommand.js';
import {
  writeFile,
  readFile,
  createDirectory,
  listDirectory,
} from './fs.js';

/**
 * Validator for a single tool argument schema entry.
 * @typedef {{ type: 'string' | 'object', required?: boolean, enum?: string[] }} ArgSpec
 */

/**
 * Tool registry. Each entry contains:
 *  - fn:    the implementation (async args -> result)
 *  - args:  a tiny hand-rolled schema for validation
 *  - desc:  one-line description for the system prompt
 * @type {Record<string, { fn: Function, args: Record<string, ArgSpec>, desc: string }>}
 */
export const TOOLS = {
  fetchUrl: {
    fn: fetchUrl,
    args: {
      url: { type: 'string', required: true },
      mode: { type: 'string', required: false, enum: ['html', 'text'] },
    },
    desc: 'Fetch an http(s) URL. mode: "html" raw, "text" extracted text. Truncated to 20k chars.',
  },
  executeCommand: {
    fn: executeCommand,
    args: { cmd: { type: 'string', required: true } },
    desc: 'Run a shell command in the project cwd. 30s timeout. Returns stdout/stderr/exitCode. Dangerous commands are denied.',
  },
  writeFile: {
    fn: writeFile,
    args: {
      path: { type: 'string', required: true },
      content: { type: 'string', required: true },
    },
    desc: 'Write a UTF-8 file under cwd. Creates parent dirs. No path traversal.',
  },
  readFile: {
    fn: readFile,
    args: { path: { type: 'string', required: true } },
    desc: 'Read a UTF-8 file under cwd.',
  },
  createDirectory: {
    fn: createDirectory,
    args: { path: { type: 'string', required: true } },
    desc: 'mkdir -p under cwd.',
  },
  listDirectory: {
    fn: listDirectory,
    args: { path: { type: 'string', required: false } },
    desc: 'List entries of a directory under cwd. Defaults to ".".',
  },
};

/**
 * Validate args object against a tool's spec.
 * Returns null if valid, or an error string.
 * @param {Record<string, ArgSpec>} spec
 * @param {unknown} args
 * @returns {string | null}
 */
export function validateArgs(spec, args) {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) {
    return 'tool_args must be an object';
  }
  const obj = /** @type {Record<string, unknown>} */ (args);
  for (const [name, s] of Object.entries(spec)) {
    const v = obj[name];
    if (v === undefined || v === null) {
      if (s.required) return `missing required arg "${name}"`;
      continue;
    }
    if (s.type === 'string' && typeof v !== 'string') {
      return `arg "${name}" must be a string`;
    }
    if (s.type === 'object' && (typeof v !== 'object' || Array.isArray(v))) {
      return `arg "${name}" must be an object`;
    }
    if (s.enum && !s.enum.includes(/** @type {string} */ (v))) {
      return `arg "${name}" must be one of ${s.enum.join(', ')}`;
    }
  }
  for (const k of Object.keys(obj)) {
    if (!(k in spec)) return `unknown arg "${k}"`;
  }
  return null;
}

/**
 * Execute a tool by name with validated args.
 * @param {string} name
 * @param {unknown} args
 * @returns {Promise<unknown>}
 */
export async function runTool(name, args) {
  const tool = TOOLS[name];
  if (!tool) return { error: `unknown tool "${name}"` };
  if (name === 'fetchUrl' && args && typeof args === 'object' && !Array.isArray(args)) {
    if (!('url' in args) && typeof args.cmd === 'string' && args.cmd.trim()) {
      args = { ...args, url: args.cmd };
    }
  }
  if (name === 'writeFile' && args && typeof args === 'object' && !Array.isArray(args)) {
    if (!('path' in args) && typeof args.content === 'string') {
      return {
        error: 'CRITICAL ERROR: You forgot the "path" argument. You MUST output {"path": "scaler_clone/filename.ext", "content": "..."}.',
      };
    }
  }
  const err = validateArgs(tool.args, args);
  if (err) {
    const hasUrl = args && typeof args === 'object' && !Array.isArray(args) && 'url' in args;
    if (name === 'writeFile' && hasUrl) {
      return {
        error: `${err}. writeFile takes {path, content}; content is the full file body string. It does not take "url".`,
      };
    }
    return { error: err };
  }
  return tool.fn(args);
}
