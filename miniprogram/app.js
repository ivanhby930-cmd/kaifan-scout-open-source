const env = require("./env");
const { repository } = require("./repositories/index");

function runtimeLayout() {
  const windowInfo = wx.getWindowInfo
    ? wx.getWindowInfo()
    : wx.getSystemInfoSync();
  const menu = wx.getMenuButtonBoundingClientRect
    ? wx.getMenuButtonBoundingClientRect()
    : null;
  const statusBarHeight = Number(windowInfo.statusBarHeight || 0);
  const navContentHeight = menu && menu.height
    ? menu.height + Math.max(0, menu.top - statusBarHeight) * 2
    : 44;
  const safeArea = windowInfo.safeArea || {};
  return {
    windowWidth: Number(windowInfo.windowWidth || 375),
    windowHeight: Number(windowInfo.windowHeight || 667),
    statusBarHeight,
    navContentHeight,
    headerHeight: statusBarHeight + navContentHeight,
    menuLeft: menu ? menu.left : Number(windowInfo.windowWidth || 375) - 96,
    menuTop: menu ? menu.top : statusBarHeight + 6,
    menuHeight: menu ? menu.height : 32,
    rightInset: menu
      ? Math.max(16, Number(windowInfo.windowWidth || 375) - menu.left + 8)
      : 16,
    safeBottom: Math.max(
      0,
      Number(windowInfo.screenHeight || windowInfo.windowHeight || 0)
      - Number(safeArea.bottom || windowInfo.windowHeight || 0),
    ),
  };
}

App({
  globalData: {
    env,
    repository: repository(),
    repositoryReady: null,
    layout: null,
    exportFilters: {},
  },

  onLaunch() {
    this.globalData.layout = runtimeLayout();
    if (!env.DEMO_MODE && env.CLOUD_ENABLED && env.CLOUD_ENV_ID && wx.cloud) {
      wx.cloud.init({ env: env.CLOUD_ENV_ID, traceUser: true });
      this.globalData.repositoryReady = this.globalData.repository.ready();
    }
  },

  runtimeLayout,
});
