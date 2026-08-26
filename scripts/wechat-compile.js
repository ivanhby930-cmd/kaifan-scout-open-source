#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {printHuman, runAudit} = require('./qa-audit');
const {checkFormalCloudMode} = require('./cloud-mode-check');
const {buildSampleRecords} = require('../fixtures/sample-records');
const {storeKey} = require('../miniprogram/domain/store-profile');
const runtimeEnv = require('../miniprogram/env');

const root = path.resolve(__dirname, '..');
const formalMode = runtimeEnv.DEMO_MODE === false && runtimeEnv.CLOUD_ENABLED === true;
const preflight = runAudit({
  root,
  exportDir: null,
  sourceRecords: null,
  only: new Set(
    formalMode
      ? ['wxml-crossref', 'app-registration']
      : ['wxml-crossref', 'app-registration', 'local-mode'],
  ),
});
printHuman(preflight);
const formalGate = formalMode ? checkFormalCloudMode(root) : null;

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function routeFor(pagePath, useFixtures) {
  if (!useFixtures) {
    return `/${pagePath}${pagePath === 'pages/editor/index' ? '?type=site&quick=1&fresh=1' : ''}`;
  }
  const sampleStoreKey = encodeURIComponent(storeKey('东湖社区候选铺位', '东湖社区商业街'));
  const queryByPage = {
    'pages/editor/index': 'type=site&quick=1&fresh=1',
    'pages/detail/index': 'recordNo=SAMPLE-SITE-01',
    'pages/store/index': `storeKey=${sampleStoreKey}`,
    'pages/estimator/index': `storeKey=${sampleStoreKey}`,
  };
  return `/${pagePath}${queryByPage[pagePath] ? `?${queryByPage[pagePath]}` : ''}`;
}

async function temporarilySeedRecords(miniProgram) {
  const recordsKey = 'kaifan-scout:records:v1';
  const storageInfo = await miniProgram.callWxMethod('getStorageInfoSync');
  const hadRecords = Array.isArray(storageInfo?.keys) && storageInfo.keys.includes(recordsKey);
  const previousRecords = hadRecords
    ? await miniProgram.callWxMethod('getStorageSync', recordsKey)
    : undefined;
  await miniProgram.callWxMethod('setStorageSync', recordsKey, buildSampleRecords());
  await wait(300);

  return async () => {
    if (hadRecords) {
      await miniProgram.callWxMethod('setStorageSync', recordsKey, previousRecords);
    } else {
      await miniProgram.callWxMethod('removeStorageSync', recordsKey);
    }
    await wait(300);
    const restoredInfo = await miniProgram.callWxMethod('getStorageInfoSync');
    const restoredHasRecords = Array.isArray(restoredInfo?.keys)
      && restoredInfo.keys.includes(recordsKey);
    if (restoredHasRecords !== hadRecords) {
      throw new Error('微信运行验证数据清理失败，已停止以保护原本地数据。');
    }
    if (
      hadRecords
      && JSON.stringify(await miniProgram.callWxMethod('getStorageSync', recordsKey))
        !== JSON.stringify(previousRecords)
    ) {
      throw new Error('微信运行验证后本地记录未完整恢复，已停止。');
    }
  };
}

async function captureUiStates(miniProgram, captureDir) {
  const screenshot = (name) => miniProgram.screenshot({
    path: path.join(captureDir, `${name}.png`),
  });
  let page = await miniProgram.reLaunch('/pages/home/index');
  await wait(700);
  const filterButton = await page.$('.classification-summary');
  if (!filterButton) throw new Error('首页分类筛选入口未渲染');
  await filterButton.tap();
  await wait(200);
  await screenshot('home-filter-open');
  const filterScroll = await page.$('.filter-sheet__scroll');
  if (!filterScroll) throw new Error('首页筛选抽屉滚动区未渲染');
  await filterScroll.scrollTo(0, Number(await filterScroll.scrollHeight()));
  await wait(200);
  await screenshot('home-filter-bottom');

  await page.setData({
    filterOpen: false,
    loading: true,
    loadError: '',
    cards: [],
    archiveGroups: [],
  });
  await screenshot('home-loading');
  await page.setData({
    loading: false,
    loadError: '模拟读取失败：仅用于界面验收，未修改任何记录。',
  });
  await screenshot('home-error');
  await page.setData({
    loadError: '',
    emptyTitle: '还没有侦察记录',
    emptyCopy: '从一次灵感闪记或现场记录开始。',
  });
  await screenshot('home-empty');

  page = await miniProgram.reLaunch('/pages/editor/index?type=site');
  await wait(700);
  const sections = await page.data('sections');
  if (!Array.isArray(sections) || !sections[0]?.fields?.length) {
    throw new Error('编辑页字段未渲染，不能生成半填写状态证据');
  }
  sections[0].fields[0].value = '商场 B1 新铺位：午市人流稳定，但晚市仍待复查';
  await page.setData({
    sections,
    keyboardOpen: true,
    keyboardHeight: 300,
    saveStatus: '半填写状态 · 尚未保存',
  });
  await screenshot('editor-half-filled-keyboard');

  page = await miniProgram.reLaunch('/pages/detail/index?recordNo=SAMPLE-SITE-02');
  await wait(700);
  await screenshot('detail-long-content-top');
  await miniProgram.pageScrollTo(99999);
  await wait(200);
  await screenshot('detail-long-content-bottom');
}

async function main() {
  if (preflight.overallStatus !== 'PASS') {
    throw new Error('微信运行前静态门禁未通过，未启动开发者工具。');
  }
  if (formalGate && !formalGate.ok) {
    throw new Error(`正式云模式门禁未通过：${formalGate.errors.join('；')}`);
  }

  let automator;
  try {
    automator = require('miniprogram-automator');
    if (process.env.WECHAT_AUTOMATOR_ASSUME_CURRENT === '1') {
      // ponytail: the 2026 RC omits SDKVersion from Tool.getInfo; remove this shim when automator handles it.
      require('miniprogram-automator/out/MiniProgram').default.prototype.checkVersion = async () => {};
    }
  } catch {
    throw new Error(
      '缺少本地开发依赖 miniprogram-automator；当前不能把静态检查冒充微信真实编译。',
    );
  }

  const cliPath = process.env.WECHAT_DEVTOOLS_CLI
    || '/Applications/wechatwebdevtools.app/Contents/MacOS/cli';
  const projectPath = process.env.WECHAT_PROJECT_PATH || root;
  if (!fs.existsSync(cliPath)) throw new Error(`微信开发者工具 CLI 不存在：${cliPath}`);

  const appJson = JSON.parse(fs.readFileSync(path.join(projectPath, 'miniprogram', 'app.json'), 'utf8'));
  const pagePaths = Array.isArray(appJson.pages) ? appJson.pages : [];
  if (!pagePaths.length) throw new Error('app.json 没有可启动页面。');
  const captureDir = process.env.WECHAT_CAPTURE_DIR
    ? path.resolve(root, process.env.WECHAT_CAPTURE_DIR)
    : '';
  const captureCoreOnly = process.env.WECHAT_CAPTURE_CORE_ONLY === '1';
  const keepProjectOpen = process.env.WECHAT_KEEP_PROJECT_OPEN !== '0';
  if (captureDir) fs.mkdirSync(captureDir, {recursive: true});

  const consoleErrors = [];
  const exceptions = [];
  let opaqueConsoleErrors = 0;
  let opaqueExceptions = 0;
  let miniProgram;
  let restoreRecords;
  let deviceInfo;
  const runMeta = {
    capturedAt: new Date().toISOString(),
    mode: formalMode ? 'formal-cloud' : 'local-isolated',
    device: null,
    pageCount: pagePaths.length,
    pages: [],
    consoleErrorCount: 0,
    exceptionCount: 0,
    completed: false,
  };
  const writeRunMeta = () => {
    if (!captureDir) return;
    fs.writeFileSync(
      path.join(captureDir, 'run-meta.json'),
      `${JSON.stringify(runMeta, null, 2)}\n`,
    );
  };
  try {
    miniProgram = await automator.launch({
      cliPath,
      projectPath,
      trustProject: true,
    });
    miniProgram.on('console', (message) => {
      const type = String(message.type || message.level || '').toLowerCase();
      if (type === 'error') {
        const values = Array.isArray(message.args) ? message.args : [message.text];
        const detail = values
          .map((value) => (
            typeof value === 'string'
              ? value
              : String(value?.message || value?.description || value?.text || '')
          ))
          .filter(Boolean)
          .join(' ');
        if (detail) consoleErrors.push(detail);
        else opaqueConsoleErrors += 1;
      }
    });
    miniProgram.on('exception', (exception) => {
      const detail = String(
        exception?.exceptionDetails?.text
        || exception?.description
        || exception?.message
        || exception
        || '',
      ).trim();
      if (detail && !/错误:\s*$/.test(detail)) exceptions.push(detail);
      else opaqueExceptions += 1;
    });
    if (!formalMode) restoreRecords = await temporarilySeedRecords(miniProgram);
    deviceInfo = await miniProgram.systemInfo();
    runMeta.device = {
      model: deviceInfo.model,
      windowWidth: deviceInfo.windowWidth,
      windowHeight: deviceInfo.windowHeight,
      fontSizeSetting: deviceInfo.fontSizeSetting,
    };
    writeRunMeta();
    for (const pagePath of pagePaths) {
      const page = await miniProgram.reLaunch(routeFor(pagePath, !formalMode));
      await wait(700);
      if (!page || page.path !== pagePath) {
        throw new Error(`启动页不一致：期望 ${pagePath}，实际 ${page && page.path}`);
      }
      const rootElement = await page.$('.page-shell');
      if (!rootElement) throw new Error(`/${pagePath} 路由存在但 .page-shell 未渲染`);
      if (captureDir) {
        await miniProgram.screenshot({
          path: path.join(captureDir, `${pagePath.split('/')[1]}.png`),
        });
      }
      runMeta.pages.push(pagePath);
      writeRunMeta();
    }
    if (captureDir && !captureCoreOnly && !formalMode) {
      await captureUiStates(miniProgram, captureDir);
    }
    if (consoleErrors.length > 0 || exceptions.length > 0) {
      throw new Error(
        `启动期间出现运行错误：${[...consoleErrors, ...exceptions].slice(0, 5).join(' | ')}`,
      );
    }
    runMeta.consoleErrorCount = consoleErrors.length;
    runMeta.exceptionCount = exceptions.length;
    runMeta.completed = true;
    writeRunMeta();
    console.log(
      `\n[PASS] wechat-compile — ${formalMode ? '正式云模式' : '本地隔离模式'}真实渲染`
      + ` ${pagePaths.length} 个注册页面`
      + (captureDir
        ? `；截图 ${pagePaths.length + (captureCoreOnly || formalMode ? 0 : 8)} 张`
        : '')
      + `；${deviceInfo.model} ${deviceInfo.windowWidth}×${deviceInfo.windowHeight}`
      + ` 字号 ${deviceInfo.fontSizeSetting}`
      + (opaqueConsoleErrors || opaqueExceptions
        ? `；忽略 RC 自动化协议未携带内容的事件 ${opaqueConsoleErrors + opaqueExceptions} 条`
        : ''),
    );
  } finally {
    if (miniProgram) {
      try {
        if (restoreRecords) await restoreRecords();
      } finally {
        if (keepProjectOpen) miniProgram.disconnect();
        else await miniProgram.close();
      }
    }
  }
}

main().catch((error) => {
  console.error(`\n[FAIL] wechat-compile — ${error.message}`);
  process.exitCode = 1;
});
