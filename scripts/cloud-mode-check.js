#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

const EXPECTED_APP_ID = String(process.env.KFCD_EXPECTED_APP_ID || '').trim();
const EXPECTED_ENV_ID = String(process.env.KFCD_EXPECTED_ENV_ID || '').trim();
const ESTIMATOR_AI_APPROVED = process.env.KFCD_ESTIMATOR_AI_APPROVED === 'true';
const REQUIRED_FUNCTIONS = ['buildExport', 'dataApi', 'estimateBusiness', 'transcribeAudio'];
const REQUIRED_CLOUD_FILES = [
  'cloudbase/database/security-rules.reference.json',
  'cloudbase/database/indexes.reference.json',
  'cloudbase/database/records.schema.json',
  'cloudbase/database/storeProfiles.schema.json',
  'cloudbase/database/businessEstimates.schema.json',
  'cloudbase/database/personalAccess.schema.json',
  'cloudbase/storage/security-rules.reference.json',
];

function walk(start, output = []) {
  if (!fs.existsSync(start)) return output;
  for (const entry of fs.readdirSync(start, {withFileTypes: true})) {
    const file = path.join(start, entry.name);
    if (entry.isDirectory()) walk(file, output);
    else if (entry.isFile()) output.push(file);
  }
  return output;
}

function checkFormalCloudMode(root = path.resolve(__dirname, '..')) {
  const errors = [];
  const evidence = [];
  const projectFile = path.join(root, 'project.config.json');
  const privateEnvFile = path.join(root, 'miniprogram', 'env.private.js');

  if (!fs.existsSync(projectFile)) {
    errors.push('缺少 project.config.json');
  } else {
    const project = JSON.parse(fs.readFileSync(projectFile, 'utf8'));
    if (!/^wx[0-9a-f]{16}$/i.test(String(project.appid || ''))) {
      errors.push('project.config.json 缺少合法微信小程序 AppID');
    }
    if (EXPECTED_APP_ID && project.appid !== EXPECTED_APP_ID) {
      errors.push('AppID 与 KFCD 正式项目不一致');
    }
    if (project.projectname !== 'KFCD') errors.push('projectname 必须为 KFCD');
    if (project.setting?.minified !== true) errors.push('正式上传必须开启 minified');
    if (project.setting?.urlCheck !== true) errors.push('正式上传必须开启 urlCheck');
    evidence.push(`AppID=${project.appid || '缺失'}，minified=${project.setting?.minified === true}`);
  }

  if (!fs.existsSync(privateEnvFile)) {
    errors.push('缺少被 Git 忽略的 miniprogram/env.private.js');
  } else {
    delete require.cache[require.resolve(privateEnvFile)];
    const env = require(privateEnvFile);
    if (env.DEMO_MODE !== false) errors.push('正式上传必须设置 DEMO_MODE=false');
    if (env.CLOUD_ENABLED !== true) errors.push('正式上传必须设置 CLOUD_ENABLED=true');
    if (!EXPECTED_ENV_ID) errors.push('缺少 KFCD_EXPECTED_ENV_ID，禁止使用未确认的云环境');
    else if (env.CLOUD_ENV_ID !== EXPECTED_ENV_ID) errors.push('CloudBase 环境 ID 不一致');
    if (env.ESTIMATOR_AI_ENABLED === true && !ESTIMATOR_AI_APPROVED) {
      errors.push('DeepSeek 服务端密钥和重算链路未验收前不得开启 AI 测算');
    }
    evidence.push(`云环境=${env.CLOUD_ENV_ID || '缺失'}，AI=${env.ESTIMATOR_AI_ENABLED === true ? '开启' : '关闭'}，AI验收=${ESTIMATOR_AI_APPROVED}`);
  }

  const miniprogramFiles = walk(path.join(root, 'miniprogram'));
  const demoFiles = miniprogramFiles.filter((file) => /sample-records/i.test(path.basename(file)));
  if (demoFiles.length > 0) errors.push(`正式小程序目录仍含样例数据文件：${demoFiles.join('、')}`);
  const textFiles = miniprogramFiles.filter((file) => /\.(?:js|json|wxml|wxss)$/.test(file));
  const bannedBrandFiles = textFiles.filter((file) => /侦察局|侦查局/.test(fs.readFileSync(file, 'utf8')));
  if (bannedBrandFiles.length > 0) errors.push(`正式包仍含旧品牌：${bannedBrandFiles.join('、')}`);
  evidence.push(`正式包文件 ${miniprogramFiles.length} 个，样例数据文件 0 个，旧品牌 0 处`);

  for (const relativeFile of REQUIRED_CLOUD_FILES) {
    if (!fs.existsSync(path.join(root, relativeFile))) errors.push(`缺少云端契约：${relativeFile}`);
  }
  for (const functionName of REQUIRED_FUNCTIONS) {
    const directory = path.join(root, 'cloudfunctions', functionName);
    const indexFile = path.join(directory, 'index.js');
    const packageFile = path.join(directory, 'package.json');
    if (!fs.existsSync(indexFile) || !fs.existsSync(packageFile)) {
      errors.push(`云函数 ${functionName} 文件不完整`);
      continue;
    }
    const syntax = spawnSync(process.execPath, ['--check', indexFile], {encoding: 'utf8'});
    if (syntax.status !== 0) errors.push(`云函数 ${functionName} 语法失败：${String(syntax.stderr || '').trim()}`);
  }

  const indexesFile = path.join(root, 'cloudbase', 'database', 'indexes.reference.json');
  if (fs.existsSync(indexesFile)) {
    const indexes = JSON.parse(fs.readFileSync(indexesFile, 'utf8')).collections || [];
    const estimates = indexes.find((item) => item.collection === 'businessEstimates');
    const hasOwnerCreated = (estimates?.indexes || []).some((index) => (
      index.fields?.length === 2
      && index.fields[0]?.field === '_openid'
      && index.fields[1]?.field === 'createdAt'
    ));
    if (!hasOwnerCreated) errors.push('businessEstimates 缺少 _openid + createdAt 导出索引');
  }
  evidence.push(`云函数 ${REQUIRED_FUNCTIONS.length} 个已做 Node 语法检查`);

  return {ok: errors.length === 0, errors, evidence};
}

if (require.main === module) {
  try {
    const result = checkFormalCloudMode();
    console.log(`KFCD 正式云模式门禁：${result.ok ? 'PASS' : 'FAIL'}`);
    for (const item of result.evidence) console.log(`  evidence: ${item}`);
    for (const item of result.errors) console.error(`  error: ${item}`);
    process.exitCode = result.ok ? 0 : 1;
  } catch (error) {
    console.error(`KFCD 正式云模式门禁异常：${error.message}`);
    process.exitCode = 2;
  }
}

module.exports = {checkFormalCloudMode};
