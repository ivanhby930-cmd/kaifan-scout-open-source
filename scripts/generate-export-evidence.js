#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const {buildExport} = require('../miniprogram/domain/export-builder');
const {filterRecords} = require('../miniprogram/domain/record-filter');
const {buildSampleRecords} = require('../fixtures/sample-records');
const {buildZip} = require('../miniprogram/services/zip-store');

const DEFAULT_FILTERS = Object.freeze({
  types: ['site', 'mode'],
  statuses: ['to_verify', 'organized'],
  includeDeleted: false,
});

function writeJson(file, value) {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function generateExportEvidence(options = {}) {
  const root = path.resolve(options.root || path.join(__dirname, '..'));
  const now = options.now ? new Date(options.now) : new Date();
  if (!Number.isFinite(now.getTime())) throw new Error('导出证据时间无效');

  const filters = options.filters || DEFAULT_FILTERS;
  const sourceRecords = filterRecords(buildSampleRecords(), filters);
  if (sourceRecords.length === 0) {
    throw new Error('样例筛选结果为空，不能生成导出证据');
  }

  const artifactRoot = path.join(root, '.qa-artifacts');
  const exportDir = path.join(artifactRoot, 'export');
  const sourceRecordsPath = path.join(artifactRoot, 'source-records.json');
  const zipPath = path.join(artifactRoot, 'export.zip');
  fs.mkdirSync(exportDir, {recursive: true});

  const files = buildExport(sourceRecords, filters, now, {
    packageType: 'ai_light',
    mediaMode: 'text',
  });
  for (const [name, contents] of Object.entries(files)) {
    fs.writeFileSync(path.join(exportDir, name), contents, 'utf8');
  }
  writeJson(sourceRecordsPath, sourceRecords);

  const zip = buildZip(files, now);
  fs.writeFileSync(zipPath, Buffer.from(zip.buffer, zip.byteOffset, zip.byteLength));

  return {
    root,
    exportDir,
    sourceRecordsPath,
    zipPath,
    recordCount: sourceRecords.length,
    filters,
    fileNames: Object.keys(files).sort(),
    zipBytes: zip.byteLength,
  };
}

function printResult(result) {
  console.log('真实导出证据已生成');
  console.log(`记录：${result.recordCount}`);
  console.log(`基础文件：${result.fileNames.join('、')}`);
  console.log(`导出目录：${result.exportDir}`);
  console.log(`权威源快照：${result.sourceRecordsPath}`);
  console.log(`ZIP：${result.zipPath}（${result.zipBytes} bytes）`);
}

if (require.main === module) {
  try {
    printResult(generateExportEvidence());
  } catch (error) {
    console.error(`生成导出证据失败：${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = {
  DEFAULT_FILTERS,
  generateExportEvidence,
};
