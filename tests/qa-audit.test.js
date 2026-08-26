'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  auditAppRegistration,
  auditExportConsistency,
  auditLocalMode,
  auditPrdSchemaUi,
  auditResponsiveStatic,
  auditScopeBoundary,
  auditSecrets,
  auditWxmlCrossReferences,
  compareSourceValue,
  extractEventHandlers,
  extractMustacheMethodCalls,
  extractStaticClasses,
  extractWxmlTags,
  jsDefinesMethod,
  runAudit,
} = require('../scripts/qa-audit');
const {generateExportEvidence} = require('../scripts/generate-export-evidence');
const {
  compareNormalizedScreenshots,
  extractPixelDiffPercentages,
} = require('../scripts/ui-verify');

function temporaryProject(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kaifan-qa-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  return root;
}

function write(root, relativePath, contents) {
  const file = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, contents);
  return file;
}

function writeJson(root, relativePath, value) {
  return write(root, relativePath, `${JSON.stringify(value, null, 2)}\n`);
}

test('空工程的必需门禁明确 FAIL，整体不得误报 PASS', (t) => {
  const root = temporaryProject(t);
  const report = runAudit({root, exportDir: null, sourceRecords: null, only: null});
  assert.equal(report.overallStatus, 'FAIL');
  for (const id of [
    'prd-schema-ui',
    'wxml-crossref',
    'app-registration',
    'local-mode',
    'export-consistency',
    'responsive-static',
  ]) {
    assert.equal(report.results.find((item) => item.id === id).status, 'FAIL', id);
  }
});

test('WXML 检查能发现缺失事件方法与缺失 class', (t) => {
  const root = temporaryProject(t);
  write(
    root,
    'miniprogram/pages/home/index.wxml',
    '<view class="known missing {{active ? \'selected\' : \'\'}}" bindtap="onMissing">记录</view>',
  );
  write(root, 'miniprogram/pages/home/index.js', 'Page({ onKnown() {} });');
  write(root, 'miniprogram/pages/home/index.wxss', '.known {}');

  const result = auditWxmlCrossReferences({root});
  assert.equal(result.status, 'FAIL');
  assert.ok(result.errors.some((item) => item.includes('onMissing')));
  assert.ok(result.errors.some((item) => item.includes('"missing"')));
  assert.ok(result.errors.some((item) => item.includes('"selected"')));
});

test('事件与动态 class 解析只返回静态可验证引用', () => {
  const wxml = [
    '<view class="card form-field--{{kind}} {{active ? \'card-active\' : dynamicClass}}"',
    '  data-package="{{packageType === \'full_backup\' ? \'all\' : \'text\'}}"',
    '  class="{{packageType === \'full_backup\' ? \'is-selected\' : \'\'}}"',
    '  bind:tap="openCard" catchtouchmove="stopMove"></view>',
  ].join('\n');
  assert.deepEqual(extractEventHandlers(wxml).map((item) => item.name), ['openCard', 'stopMove']);
  assert.deepEqual(
    extractStaticClasses(wxml).map((item) => item.name).sort(),
    ['card', 'card-active', 'form-field--', 'is-selected'],
  );
});

test('WXML 门禁拒绝 Mustache 中的对象方法调用', (t) => {
  const source = [
    '<view class="chip {{items.slice(0, 1).indexOf(value) >= 0 ? \'chip-active\' : \'\'}}">',
    '筛选',
    '</view>',
  ].join('');
  assert.deepEqual(
    extractMustacheMethodCalls(source).map((item) => item.name),
    ['slice', 'indexOf'],
  );

  const root = temporaryProject(t);
  write(root, 'miniprogram/pages/home/index.wxml', source);
  write(root, 'miniprogram/pages/home/index.js', 'Page({});');
  write(root, 'miniprogram/pages/home/index.wxss', '.chip {} .chip-active {}');
  const result = auditWxmlCrossReferences({root});
  assert.equal(result.status, 'FAIL');
  assert.ok(result.errors.some((item) => item.includes('.slice()')));
  assert.ok(result.errors.some((item) => item.includes('.indexOf()')));
});

test('WXML 门禁只接受基础组件和同名 JSON 已注册组件', (t) => {
  const source = [
    '<view><app-header title="侦察"></app-header>',
    '<br/><div><span>错误标签</span></div>',
    '<!-- <fake-comment-tag></fake-comment-tag> -->',
    '</view>',
  ].join('\n');
  assert.deepEqual(
    [...new Set(extractWxmlTags(source).map((item) => item.name))],
    ['view', 'app-header', 'br', 'div', 'span'],
  );

  const root = temporaryProject(t);
  write(root, 'miniprogram/pages/home/index.wxml', source);
  write(root, 'miniprogram/pages/home/index.js', 'Page({});');
  write(root, 'miniprogram/pages/home/index.wxss', '');
  writeJson(root, 'miniprogram/pages/home/index.json', {
    usingComponents: {
      'app-header': '/components/app-header/index',
    },
  });
  const result = auditWxmlCrossReferences({root});
  assert.equal(result.status, 'FAIL');
  for (const tag of ['br', 'div', 'span']) {
    assert.ok(result.errors.some((item) => item.includes(`<${tag}>`)), tag);
  }
  assert.equal(result.errors.some((item) => item.includes('<app-header>')), false);
  assert.equal(result.errors.some((item) => item.includes('<fake-comment-tag>')), false);
});

test('事件方法解析支持 Page 对象的 async method shorthand', () => {
  const js = [
    'Page({',
    '  async chooseLocation() { await Promise.resolve(); },',
    '  async generateExport() { return true; },',
    '});',
  ].join('\n');
  assert.equal(jsDefinesMethod(js, 'chooseLocation'), true);
  assert.equal(jsDefinesMethod(js, 'generateExport'), true);
  assert.equal(jsDefinesMethod(js, 'notDefined'), false);
});

test('app.json 检查同时发现漏注册页面与注册后缺文件', (t) => {
  const root = temporaryProject(t);
  writeJson(root, 'miniprogram/app.json', {pages: ['pages/home/index', 'pages/detail/index']});
  for (const extension of ['wxml', 'js', 'wxss']) {
    write(root, `miniprogram/pages/home/index.${extension}`, '');
  }
  write(root, 'miniprogram/pages/orphan/index.wxml', '');

  const result = auditAppRegistration({root});
  assert.equal(result.status, 'FAIL');
  assert.ok(result.errors.some((item) => item.includes('pages/orphan/index') && item.includes('未在')));
  assert.ok(result.errors.some((item) => item.includes('pages/detail/index.wxml')));
});

test('范围门禁拒绝内置 AI 等非目标路由和依赖', (t) => {
  const root = temporaryProject(t);
  writeJson(root, 'miniprogram/app.json', {
    pages: ['pages/home/index', 'pages/ai-chat/index', 'pages/profit-forecast/index'],
  });
  writeJson(root, 'package.json', {
    dependencies: {
      openai: '^9.0.0',
      'mapbox-gl': '^4.0.0',
    },
    devDependencies: {
      'miniprogram-automator': '^0.12.1',
    },
  });
  const result = auditScopeBoundary({root});
  assert.equal(result.status, 'FAIL');
  assert.ok(result.errors.some((item) => item.includes('pages/ai-chat/index')));
  assert.ok(result.errors.some((item) => item.includes('pages/profit-forecast/index')));
  assert.ok(result.errors.some((item) => item.includes('openai')));
  assert.ok(result.errors.some((item) => item.includes('mapbox-gl')));

  writeJson(root, 'miniprogram/app.json', {
    pages: ['pages/home/index', 'pages/editor/index', 'pages/export/index'],
  });
  writeJson(root, 'package.json', {
    devDependencies: {
      'miniprogram-automator': '^0.12.1',
    },
  });
  const clean = auditScopeBoundary({root});
  assert.equal(clean.status, 'PASS', clean.errors.join('\n'));
});

test('密钥扫描隐藏值、识别真实字面量并放行明确占位符', (t) => {
  const root = temporaryProject(t);
  const secretAssignment = ['secret', 'Key = "', 'real-value-1234567890', '";'].join('');
  write(root, 'miniprogram/config.js', secretAssignment);
  let result = auditSecrets({root});
  assert.equal(result.status, 'FAIL');
  assert.ok(result.errors.some((item) => item.includes('值已隐藏')));
  assert.ok(result.errors.every((item) => !item.includes('real-value-1234567890')));

  write(root, 'miniprogram/config.js', 'const secretKey = "YOUR_SECRET_KEY";');
  result = auditSecrets({root});
  assert.equal(result.status, 'PASS');

  const formalAppId = ['wx', '0123456789abcdef'].join('');
  writeJson(root, 'project.config.json', {appid: formalAppId});
  result = auditSecrets({root});
  assert.equal(result.status, 'PASS');
  write(root, 'miniprogram/config.js', `const appid = "${formalAppId}";`);
  result = auditSecrets({root});
  assert.equal(result.status, 'FAIL');
  assert.ok(result.errors.some((item) => item.includes('项目配置以外')));

  write(root, 'miniprogram/config.js', 'const secretKey = "YOUR_SECRET_KEY";');
  const samplePhone = ['138', '0013', '8000'].join('');
  write(
    root,
    'miniprogram/domain/sample-records.js',
    `module.exports = [{ contact: "${samplePhone}" }];`,
  );
  result = auditSecrets({root});
  assert.equal(result.status, 'FAIL');
  assert.ok(result.errors.some((item) => item.includes('示例数据') && item.includes('值已隐藏')));
  assert.ok(result.errors.every((item) => !item.includes(samplePhone)));
});

test('本地模式检查拒绝未保护的云调用，接受 DEMO_MODE 短路', (t) => {
  const root = temporaryProject(t);
  writeJson(root, 'project.config.json', {appid: 'touristappid'});
  write(root, 'miniprogram/env.example.js', 'module.exports = { DEMO_MODE: true };');
  write(
    root,
    'miniprogram/env.js',
    'module.exports = { DEMO_MODE: true, CLOUD_ENABLED: false, CLOUD_ENV_ID: "" };',
  );
  write(root, 'miniprogram/repositories/localRepository.js', 'module.exports = { list() { return []; } };');
  write(
    root,
    'miniprogram/app.js',
    [
      "const localRepository = require('./repositories/localRepository');",
      'const env = require("./env.example");',
      'wx.cloud.callFunction({ name: "unsafe" });',
      'void localRepository;',
      'void env;',
    ].join('\n'),
  );

  let result = auditLocalMode({root});
  assert.equal(result.status, 'FAIL');
  assert.ok(result.errors.some((item) => item.includes('可能调用')));

  write(
    root,
    'miniprogram/app.js',
    [
      "const localRepository = require('./repositories/localRepository');",
      'const env = require("./env.example");',
      'if (!env.DEMO_MODE && env.CLOUD_ENABLED) {',
      '  wx.cloud.callFunction({ name: "guarded" });',
      '}',
      'const page = { data: { demoMode: env.DEMO_MODE }, retry() {',
      '  if (this.data.demoMode) return;',
      '  wx.cloud.callFunction({ name: "also-guarded" });',
      '} };',
      'void localRepository;',
      'void page;',
    ].join('\n'),
  );
  result = auditLocalMode({root});
  assert.equal(result.status, 'PASS', result.errors.join('\n'));

  const formalAppId = ['wx', '0123456789abcdef'].join('');
  writeJson(root, 'project.config.json', {appid: formalAppId});
  result = auditLocalMode({root});
  assert.equal(result.status, 'PASS', result.errors.join('\n'));

  writeJson(root, 'project.config.json', {
    appid: formalAppId,
    setting: {useApiHostProcess: true},
  });
  result = auditLocalMode({root});
  assert.equal(result.status, 'FAIL');
  assert.ok(result.errors.some((item) => item.includes('useApiHostProcess')));
  writeJson(root, 'project.config.json', {appid: formalAppId});

  writeJson(root, 'project.config.json', {appid: 'invalid-appid'});
  result = auditLocalMode({root});
  assert.equal(result.status, 'FAIL');
  assert.ok(result.errors.some((item) => item.includes('合法微信 AppID')));
  writeJson(root, 'project.config.json', {appid: formalAppId});

  write(
    root,
    'miniprogram/env.private.js',
    'module.exports = { DEMO_MODE: true, CLOUD_ENABLED: true, CLOUD_ENV_ID: "formal-env" };',
  );
  result = auditLocalMode({root});
  assert.equal(result.status, 'FAIL');
  assert.ok(result.errors.some((item) => item.includes('权限验收前')));

  write(
    root,
    'miniprogram/env.js',
    'module.exports = { DEMO_MODE: false, CLOUD_ENABLED: true, CLOUD_ENV_ID: "formal-env" };',
  );
  result = auditLocalMode({root});
  assert.equal(result.status, 'FAIL');
  assert.ok(result.errors.some((item) => item.includes('DEMO_MODE=true')));
  assert.ok(result.errors.some((item) => item.includes('CLOUD_ENV_ID')));
});

test('导出检查核对数量、记录编号、媒体映射和源记录逐字段一致', (t) => {
  const root = temporaryProject(t);
  const exportDir = path.join(root, 'tests', 'artifacts', 'export');
  const record = {
    recordNo: 'REC-20260728-0001',
    type: 'idea',
    facts: '看到开放式明档',
    tags: ['明档'],
    media: [{mediaId: 'MEDIA-1', kind: 'image', fileID: 'local://image-1'}],
  };
  writeJson(root, 'tests/artifacts/source-records.json', [record]);
  writeJson(root, 'tests/artifacts/export/records.json', [record]);
  writeJson(root, 'tests/artifacts/export/export-meta.json', {
    recordCount: 2,
    schemaVersion: 1,
    exportedAt: '2026-07-28T00:00:00.000Z',
    filters: {},
  });
  writeJson(root, 'tests/artifacts/export/media-manifest.json', {
    media: [{recordNo: record.recordNo, mediaId: 'MEDIA-1', fileID: 'local://image-1'}],
  });
  write(root, 'tests/artifacts/export/records.md', `## ${record.recordNo}\n\n看到开放式明档\n`);
  write(root, 'tests/artifacts/export/README_AI.md', 'records.json 是本导出包的权威数据源。\n');

  let result = auditExportConsistency({
    root,
    exportDir,
    sourceRecords: path.join(root, 'tests', 'artifacts', 'source-records.json'),
  });
  assert.equal(result.status, 'FAIL');
  assert.ok(result.errors.some((item) => item.includes('recordCount=2')));

  writeJson(root, 'tests/artifacts/export/export-meta.json', {
    recordCount: 1,
    schemaVersion: 1,
    exportedAt: '2026-07-28T00:00:00.000Z',
    filters: {},
  });
  result = auditExportConsistency({
    root,
    exportDir,
    sourceRecords: path.join(root, 'tests', 'artifacts', 'source-records.json'),
  });
  assert.equal(result.status, 'PASS', result.errors.join('\n'));
});

test('导出证据生成器调用正式领域构建器并产出可复核 ZIP', (t) => {
  const root = temporaryProject(t);
  const result = generateExportEvidence({
    root,
    now: new Date('2026-07-28T04:00:00.000Z'),
  });
  assert.deepEqual(result.fileNames, [
    'README_AI.md',
    'export-meta.json',
    'media-manifest.json',
    'records.json',
    'records.md',
  ]);
  assert.ok(result.recordCount > 0);
  assert.deepEqual(
    [...fs.readFileSync(result.zipPath).subarray(0, 4)],
    [0x50, 0x4b, 0x03, 0x04],
  );
  const audit = auditExportConsistency({
    root,
    exportDir: result.exportDir,
    sourceRecords: result.sourceRecordsPath,
  });
  assert.equal(audit.status, 'PASS', audit.errors.join('\n'));
});

test('像素报告解析只读取页面差异，不把 3%/8% 阈值误当页面结果', () => {
  const report = [
    '| 页面 | 像素差异率 | 状态 |',
    '|---|---|---|',
    '| home | 1.25% | PASS |',
    '| edit | 2.50% | PASS |',
    '| detail | 0.75% | PASS |',
    '| export | 2.99% | PASS |',
    '',
    '阈值：< 3% 视为一致；3–8% 需人工确认；> 8% 必须修。',
  ].join('\n');
  assert.deepEqual(extractPixelDiffPercentages(report), [1.25, 2.5, 0.75, 2.99]);
});

test('像素对比先归一到逻辑视口，避免把开发者工具显示比例当成 UI 差异', async (t) => {
  const root = temporaryProject(t);
  const outputDir = path.join(root, '.verify-output');
  const prototypeDir = path.join(outputDir, 'prototype');
  const miniprogramDir = path.join(outputDir, 'miniprogram');
  fs.mkdirSync(prototypeDir, {recursive: true});
  fs.mkdirSync(miniprogramDir, {recursive: true});
  const Jimp = require('jimp');
  await new Jimp(8, 16, 0x8d322aff).writeAsync(path.join(prototypeDir, 'home.png'));
  await new Jimp(7, 14, 0x8d322aff).writeAsync(path.join(miniprogramDir, 'home.png'));

  const results = await compareNormalizedScreenshots({
    outputDir,
    pageNames: ['home'],
    viewport: {width: 4, height: 8},
    threshold: 0.05,
    warnPct: 3,
    failPct: 8,
  });

  assert.equal(results[0].pct, 0);
  const normalized = await Jimp.read(
    path.join(outputDir, 'normalized', 'miniprogram', 'home.png'),
  );
  assert.deepEqual(
    {width: normalized.bitmap.width, height: normalized.bitmap.height},
    {width: 4, height: 8},
  );
});

test('源记录比较不会把缺字段误当相等', () => {
  const result = compareSourceValue(
    {recordNo: 'REC-1', nested: {kept: 1, missing: 2}},
    {recordNo: 'REC-1', nested: {kept: 1}},
  );
  assert.deepEqual(result.missing, ['nested.missing']);
});

test('响应式检查拒绝硬编码参考视口、不安全底栏与过小触控目标', (t) => {
  const root = temporaryProject(t);
  writeJson(root, 'miniprogram/app.json', {pages: []});
  write(
    root,
    'miniprogram/pages/home/index.wxml',
    '<button class="chip {{items.indexOf(value) >= 0 ? \'chip--active\' : \'\'}}">筛选</button>',
  );
  write(
    root,
    'miniprogram/app.wxss',
    [
      '.bottom-action { position: fixed; bottom: 0; width: 440px; height: 60rpx; }',
      '.chip { min-height: 64rpx; }',
    ].join('\n'),
  );
  let result = auditResponsiveStatic({root});
  assert.equal(result.status, 'FAIL');
  assert.ok(result.errors.some((item) => item.includes('440px')));
  assert.ok(result.errors.some((item) => item.includes('安全区')));
  assert.ok(result.errors.some((item) => item.includes('小于 44px')));
  assert.ok(result.errors.some((item) => item.includes('.chip')));

  write(
    root,
    'miniprogram/app.wxss',
    [
      '.bottom-action {',
      '  position: fixed;',
      '  bottom: 0;',
      '  width: 100%;',
      '  min-height: 88rpx;',
      '  padding-bottom: env(safe-area-inset-bottom);',
      '}',
      '.chip { min-height: 88rpx; }',
    ].join('\n'),
  );
  result = auditResponsiveStatic({root});
  assert.equal(result.status, 'PASS', result.errors.join('\n'));
});

test('PRD 映射检查在覆盖矩阵缺失时明确失败', (t) => {
  const root = temporaryProject(t);
  const result = auditPrdSchemaUi({root});
  assert.equal(result.status, 'FAIL');
  assert.ok(result.errors.some((item) => item.includes('覆盖矩阵缺失')));
});
