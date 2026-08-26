#!/usr/bin/env node
'use strict';

const {spawnSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const testFiles = fs.readdirSync(path.join(root, 'tests'))
  .filter((name) => name.endsWith('.test.js'))
  .map((name) => path.join(root, 'tests', name));
const exportEvidenceDir = path.join(root, '.qa-artifacts', 'export');
const sourceRecordsPath = path.join(root, '.qa-artifacts', 'source-records.json');
const commands = [
  [process.execPath, ['--test', ...testFiles], 'Node 测试'],
  [
    process.execPath,
    [path.join(root, 'prototype', 'verify.js')],
    '三套原型运行时',
  ],
  [
    process.execPath,
    [path.join(__dirname, 'generate-export-evidence.js')],
    '真实导出证据生成',
  ],
  [
    process.execPath,
    [
      path.join(__dirname, 'qa-audit.js'),
      '--export-dir',
      exportEvidenceDir,
      '--source-records',
      sourceRecordsPath,
    ],
    '静态与数据门禁',
  ],
  [process.execPath, [path.join(__dirname, 'wechat-compile.js')], '微信真实编译'],
  [process.execPath, [path.join(__dirname, 'ui-verify.js')], '原型像素对比'],
];

let failed = false;
for (const [command, args, label] of commands) {
  console.log(`\n=== ${label} ===`);
  const result = spawnSync(command, args, {
    cwd: root,
    env: process.env,
    stdio: 'inherit',
  });
  if (result.error || result.status !== 0) failed = true;
}
process.exitCode = failed ? 1 : 0;
