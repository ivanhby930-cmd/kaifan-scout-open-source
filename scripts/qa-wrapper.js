'use strict';

const path = require('node:path');
const {printHuman, runAudit} = require('./qa-audit');

function run(ids) {
  const report = runAudit({
    root: path.resolve(__dirname, '..'),
    exportDir: process.env.KAIFAN_EXPORT_DIR
      ? path.resolve(process.env.KAIFAN_EXPORT_DIR)
      : null,
    sourceRecords: process.env.KAIFAN_SOURCE_RECORDS
      ? path.resolve(process.env.KAIFAN_SOURCE_RECORDS)
      : null,
    only: ids ? new Set(ids) : null,
  });
  printHuman(report);
  if (report.overallStatus !== 'PASS') process.exitCode = 1;
  return report;
}

module.exports = {run};
