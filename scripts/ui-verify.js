#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {printHuman, runAudit} = require('./qa-audit');

const root = path.resolve(__dirname, '..');
const configPath = path.join(root, '.miniprogram-verify.json');
const requiredPages = ['home', 'edit', 'detail', 'export'];
const defaultChromePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

function fail(message) {
  console.error(`[FAIL] ui-verify — ${message}`);
  process.exitCode = 1;
}

function latestMtime(files) {
  return files.reduce((latest, file) => Math.max(latest, fs.statSync(file).mtimeMs), 0);
}

function walk(start, predicate, output = []) {
  if (!fs.existsSync(start)) return output;
  for (const entry of fs.readdirSync(start, {withFileTypes: true})) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const file = path.join(start, entry.name);
    if (entry.isDirectory()) walk(file, predicate, output);
    else if (entry.isFile() && predicate(file)) output.push(file);
  }
  return output;
}

function readVerificationConfig() {
  if (!fs.existsSync(configPath)) {
    fail('缺少 .miniprogram-verify.json，不能确定原型与小程序页面映射。');
    return null;
  }
  let config;
  try {
    config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch (error) {
    fail(`.miniprogram-verify.json 不是合法 JSON：${error.message}`);
    return null;
  }
  if (
    config.designWidth !== 440
    || config.viewport?.width !== 440
    || config.viewport?.height !== 956
  ) {
    fail('像素验证必须使用 designWidth=440、viewport=440×956。');
    return null;
  }
  const pageNames = Array.isArray(config.pages)
    ? config.pages.map((page) => page && page.name)
    : [];
  const missingPages = requiredPages.filter((name) => !pageNames.includes(name));
  if (missingPages.length > 0 || pageNames.length !== requiredPages.length) {
    fail(
      `像素验证必须且只能映射 home/edit/detail/export 四页；`
      + `当前缺少：${missingPages.join('、') || '无'}。`,
    );
    return null;
  }
  return config;
}

function extractPixelDiffPercentages(report) {
  return report.split('\n').flatMap((line) => {
    const match = line.match(/^\|\s*[^|]+\s*\|\s*(\d+(?:\.\d+)?)%\s*\|/);
    return match ? [Number(match[1])] : [];
  });
}

async function snapMiniprogramPages(config, outputDir) {
  const automator = require('miniprogram-automator');
  const {buildSampleRecords} = require('../fixtures/sample-records');
  const recordsKey = 'kaifan-scout:records:v1';
  const screenshotDir = path.join(outputDir, 'miniprogram');
  fs.mkdirSync(screenshotDir, {recursive: true});

  let miniProgram;
  let hadRecords = false;
  let previousRecords;
  const keepProjectOpen = process.env.WECHAT_KEEP_PROJECT_OPEN !== '0';
  const results = [];
  try {
    miniProgram = await automator.launch({
      cliPath: config.devtools.cliPath,
      projectPath: root,
      trustProject: true,
      timeout: 60000,
    });
    const storageInfo = await miniProgram.callWxMethod('getStorageInfoSync');
    hadRecords = Array.isArray(storageInfo?.keys) && storageInfo.keys.includes(recordsKey);
    if (hadRecords) previousRecords = await miniProgram.callWxMethod('getStorageSync', recordsKey);
    await miniProgram.callWxMethod('setStorageSync', recordsKey, buildSampleRecords());

    for (const pageConfig of config.pages) {
      try {
        const page = await miniProgram.reLaunch(pageConfig.miniprogramPath);
        await page.waitFor(config.waitAfterNavigateMs || 1800);
        const file = path.join(screenshotDir, `${pageConfig.name}.png`);
        await miniProgram.screenshot({path: file});
        results.push({page: pageConfig.name, ok: true, file});
      } catch (error) {
        results.push({page: pageConfig.name, ok: false, reason: error.message});
      }
    }
  } finally {
    if (miniProgram) {
      try {
        if (hadRecords) {
          await miniProgram.callWxMethod('setStorageSync', recordsKey, previousRecords);
        } else {
          await miniProgram.callWxMethod('removeStorageSync', recordsKey);
        }
        await new Promise((resolve) => setTimeout(resolve, 300));
        const restoredInfo = await miniProgram.callWxMethod('getStorageInfoSync');
        const restoredHasRecords = Array.isArray(restoredInfo?.keys)
          && restoredInfo.keys.includes(recordsKey);
        if (restoredHasRecords !== hadRecords) {
          throw new Error('UI 验证数据清理失败，已停止以保护原本地数据。');
        }
        if (
          hadRecords
          && JSON.stringify(await miniProgram.callWxMethod('getStorageSync', recordsKey))
            !== JSON.stringify(previousRecords)
        ) {
          throw new Error('UI 验证后本地记录未完整恢复，已停止。');
        }
      } finally {
        if (keepProjectOpen) miniProgram.disconnect();
        else await miniProgram.close();
      }
    }
  }
  return results;
}

async function compareNormalizedScreenshots(options) {
  const {
    outputDir,
    pageNames,
    viewport,
    threshold,
    warnPct,
    failPct,
  } = options;
  const Jimp = require('jimp');
  const pixelmatchModule = require('pixelmatch');
  const pixelmatch = pixelmatchModule.default || pixelmatchModule;
  const {PNG} = require('pngjs');
  const width = Number(viewport.width);
  const height = Number(viewport.height);
  const expectedRatio = width / height;
  const normalizedPrototypeDir = path.join(outputDir, 'normalized', 'prototype');
  const normalizedMiniprogramDir = path.join(outputDir, 'normalized', 'miniprogram');
  const diffDir = path.join(outputDir, 'diff');
  for (const directory of [normalizedPrototypeDir, normalizedMiniprogramDir, diffDir]) {
    fs.mkdirSync(directory, {recursive: true});
  }

  const results = [];
  for (const name of pageNames) {
    const prototypeFile = path.join(outputDir, 'prototype', `${name}.png`);
    const miniprogramFile = path.join(outputDir, 'miniprogram', `${name}.png`);
    if (!fs.existsSync(prototypeFile) || !fs.existsSync(miniprogramFile)) {
      throw new Error(`${name} 缺少原型或小程序截图。`);
    }
    const [prototypeImage, miniprogramImage] = await Promise.all([
      Jimp.read(prototypeFile),
      Jimp.read(miniprogramFile),
    ]);
    for (const [label, image] of [
      ['原型', prototypeImage],
      ['小程序', miniprogramImage],
    ]) {
      const actualRatio = image.bitmap.width / image.bitmap.height;
      if (Math.abs(actualRatio - expectedRatio) / expectedRatio > 0.01) {
        throw new Error(
          `${name} ${label}截图比例 ${image.bitmap.width}×${image.bitmap.height}`
          + ` 与 ${width}×${height} 不一致。`,
        );
      }
      image.resize(width, height, Jimp.RESIZE_BILINEAR);
    }

    const normalizedPrototypeFile = path.join(normalizedPrototypeDir, `${name}.png`);
    const normalizedMiniprogramFile = path.join(normalizedMiniprogramDir, `${name}.png`);
    await Promise.all([
      prototypeImage.writeAsync(normalizedPrototypeFile),
      miniprogramImage.writeAsync(normalizedMiniprogramFile),
    ]);

    const diff = new PNG({width, height});
    const numDiff = pixelmatch(
      prototypeImage.bitmap.data,
      miniprogramImage.bitmap.data,
      diff.data,
      width,
      height,
      {
        threshold,
        includeAA: false,
        alpha: 0.3,
        diffColor: [255, 0, 0],
      },
    );
    const pct = (numDiff / (width * height)) * 100;
    const diffFile = path.join(diffDir, `${name}.png`);
    fs.writeFileSync(diffFile, PNG.sync.write(diff));
    results.push({
      page: name,
      ok: true,
      pct,
      status: pct < warnPct ? 'ok' : (pct < failPct ? 'warn' : 'fail'),
      diffFile,
      w: width,
      h: height,
    });
  }
  return results;
}

async function main() {
  const config = readVerificationConfig();
  if (!config) return;
  const outputDir = path.resolve(root, config.outputDir || '.verify-output');
  const reportPath = path.join(outputDir, 'report.md');
  const preflight = runAudit({
    root,
    exportDir: null,
    sourceRecords: null,
    only: new Set(['wxml-crossref', 'app-registration', 'responsive-static']),
  });
  printHuman(preflight);
  if (preflight.overallStatus !== 'PASS') {
    fail('小程序 UI 静态前置门禁未通过，未启动像素验证。');
    return;
  }

  let packageRoot;
  try {
    packageRoot = path.dirname(require.resolve('miniprogram-ui-verify/package.json'));
  } catch {
    fail('没有安装并审查 miniprogram-ui-verify；没有 diff 图就不能声称 UI 已对齐。');
  }

  if (packageRoot) {
    if (!process.env.PUPPETEER_EXECUTABLE_PATH && fs.existsSync(defaultChromePath)) {
      process.env.PUPPETEER_EXECUTABLE_PATH = defaultChromePath;
    }
    if (process.env.WECHAT_AUTOMATOR_ASSUME_CURRENT === '1') {
      // ponytail: the 2026 RC omits SDKVersion from Tool.getInfo; remove this shim when automator handles it.
      require('miniprogram-automator/out/MiniProgram').default.prototype.checkVersion = async () => {};
    }
    try {
      const snapPrototype = require(path.join(packageRoot, 'scripts', 'lib', 'snap-prototype'));
      const reportWriter = require(path.join(packageRoot, 'scripts', 'lib', 'report'));
      const prototypeResults = await snapPrototype.snapAll(null);
      const miniprogramResults = await snapMiniprogramPages(config, outputDir);
      const failedSnapshots = [...prototypeResults, ...miniprogramResults].filter(
        (result) => !result.ok,
      );
      if (failedSnapshots.length > 0) {
        throw new Error(
          failedSnapshots.map((result) => `${result.page}: ${result.reason}`).join('；'),
        );
      }
      const diffResults = await compareNormalizedScreenshots({
        outputDir,
        pageNames: requiredPages,
        viewport: config.viewport,
        threshold: config.pixelDiffThreshold,
        warnPct: config.warnPixelDiffPct,
        failPct: config.failPixelDiffPct,
      });
      reportWriter.write(null, null, diffResults);
      fs.appendFileSync(
        reportPath,
        '\n\n截图原件保存在 `prototype/` 与 `miniprogram/`；'
        + '像素计算前统一归一到 440×956，避免开发者工具显示比例污染结果。\n',
      );
      if (!fs.existsSync(reportPath)) {
        fail('验证工具未生成 .verify-output/report.md。');
      } else {
        const sources = [
          ...walk(path.join(root, 'prototype'), (file) => /\.(?:html|css|js|png|json)$/.test(file)),
          ...walk(path.join(root, 'miniprogram'), (file) => /\.(?:wxml|wxss|js)$/.test(file)),
        ];
        const reportMtime = fs.statSync(reportPath).mtimeMs;
        if (sources.length === 0 || reportMtime < latestMtime(sources)) {
          fail('像素报告缺失或早于当前 UI 源码，属于陈旧证据。');
        } else {
          const report = fs.readFileSync(reportPath, 'utf8');
          const percentages = extractPixelDiffPercentages(report);
          const diffImages = walk(path.join(outputDir, 'diff'), (file) => file.endsWith('.png'));
          const missingDiffs = requiredPages.filter(
            (name) => !fs.existsSync(path.join(outputDir, 'diff', `${name}.png`)),
          );
          if (
            percentages.length !== requiredPages.length
            || diffImages.length < requiredPages.length
            || missingDiffs.length > 0
          ) {
            fail(
              `报告没有四页完整差异百分比或 diff PNG；`
              + `缺少 diff：${missingDiffs.join('、') || '无'}。`,
            );
          } else if (percentages.some((value) => value > 8)) {
            fail(`存在大于 8% 的像素差异：${percentages.join('、')}%。`);
          } else if (percentages.some((value) => value >= 3)) {
            fail(`存在 3%–8% 的差异，必须查看 diff 图并修复或记录人工结论：${percentages.join('、')}%。`);
          } else {
            console.log(
              `[PASS] ui-verify — ${percentages.length} 页均小于 3%，`
              + `diff 图 ${diffImages.length} 张；报告 ${path.relative(root, reportPath)}。`,
            );
          }
        }
      }
    } catch (error) {
      fail(error.message);
    }
  }
}

if (require.main === module) {
  main().catch((error) => fail(error.message));
}

module.exports = {
  compareNormalizedScreenshots,
  extractPixelDiffPercentages,
  readVerificationConfig,
};
