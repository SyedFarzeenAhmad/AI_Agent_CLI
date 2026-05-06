import { promises as fs } from 'node:fs';
import path from 'node:path';

/**
 * Resolve a user-supplied path against the working directory and ensure the
 * resolved location stays inside it. Returns the absolute path on success.
 * Throws an Error with a descriptive message on any traversal attempt.
 *
 * @param {string} userPath - path supplied by the agent (relative or absolute)
 * @returns {string} absolute, validated path under cwd
 */
export function safeResolve(userPath) {
  if (typeof userPath !== 'string' || userPath.length === 0) {
    throw new Error('path must be a non-empty string');
  }
  const cwd = process.cwd();
  const resolved = path.resolve(cwd, userPath);
  const rel = path.relative(cwd, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`path "${userPath}" escapes the working directory`);
  }
  return resolved;
}

/**
 * Write a UTF-8 file, creating parent directories as needed.
 * @param {{ path: string, content: string }} args
 * @returns {Promise<object>}
 */
export async function writeFile({ path: filePath, content }) {
  try {
    if (typeof filePath !== 'string' || filePath.length === 0) {
      return { error: 'path must be a non-empty string' };
    }
    if (typeof content !== 'string') {
      return { error: 'content must be a string' };
    }
    const abs = safeResolve(filePath);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, content, 'utf8');
    return { ok: true, path: filePath, bytes: Buffer.byteLength(content, 'utf8') };
  } catch (err) {
    return { error: err.message };
  }
}

/**
 * Read a UTF-8 file under the working directory.
 * @param {{ path: string }} args
 * @returns {Promise<object>}
 */
export async function readFile({ path: filePath }) {
  try {
    if (typeof filePath !== 'string' || filePath.length === 0) {
      return { error: 'path must be a non-empty string' };
    }
    const abs = safeResolve(filePath);
    const content = await fs.readFile(abs, 'utf8');
    return { ok: true, path: filePath, content };
  } catch (err) {
    return { error: err.message };
  }
}

/**
 * Recursively create a directory under the working directory.
 * @param {{ path: string }} args
 * @returns {Promise<object>}
 */
export async function createDirectory({ path: dirPath }) {
  try {
    if (typeof dirPath !== 'string' || dirPath.length === 0) {
      return { error: 'path must be a non-empty string' };
    }
    const abs = safeResolve(dirPath);
    await fs.mkdir(abs, { recursive: true });
    return { ok: true, path: dirPath };
  } catch (err) {
    return { error: err.message };
  }
}

/**
 * List the entries of a directory under the working directory.
 * @param {{ path: string }} args
 * @returns {Promise<object>}
 */
export async function listDirectory({ path: dirPath }) {
  try {
    if (dirPath !== undefined && (typeof dirPath !== 'string' || dirPath.length === 0)) {
      return { error: 'path must be a non-empty string' };
    }
    const abs = safeResolve(dirPath ?? '.');
    const entries = await fs.readdir(abs, { withFileTypes: true });
    return {
      ok: true,
      path: dirPath ?? '.',
      entries: entries.map((e) => ({
        name: e.name,
        type: e.isDirectory() ? 'dir' : 'file',
      })),
    };
  } catch (err) {
    return { error: err.message };
  }
}
