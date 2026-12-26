#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCli } from './cli/runner.js';

/**
 * 跨平台直接执行检测（兼容 Windows 盘符大小写、file:// URL 及 npx / npm bin 软链接）
 */
function isDirectExecution(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }

  const currentFile = normalizePathForCompare(fileURLToPath(import.meta.url));
  const invokedFile = normalizePathForCompare(resolve(entry));
  return currentFile === invokedFile;
}

function normalizePathForCompare(filePath: string): string {
  let resolved = filePath;
  try {
    resolved = realpathSync(filePath);
  } catch {
    // 软链接不可解析时退回绝对路径
  }
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

if (isDirectExecution()) {
  runCli(process.argv.slice(2))
    .then((exitCode) => {
      if (exitCode !== 0) {
        process.exitCode = exitCode;
      }
    })
    .catch((error: unknown) => {
      const msg = error instanceof Error ? error.message : String(error);
      process.stderr.write(`致命错误: ${msg}\n`);
      process.exitCode = 1;
    });
}
