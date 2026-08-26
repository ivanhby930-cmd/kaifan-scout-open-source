const { RECORD_TYPES } = require("../../domain/record-schema");

const COPY = {
  site: {
    summary: "记录铺位条件、人流样本、竞品与二看判断",
    prompt: "适合走访商圈和看铺现场",
  },
  mode: {
    summary: "拆解点单、计价、动线、服务和效率细节",
    prompt: "适合观察一家店如何运转",
  },
  product: {
    summary: "留下菜品做法、价格、欢迎度证据与借鉴边界",
    prompt: "适合试菜、看菜单和聊顾客",
  },
  object: {
    summary: "收集餐具、桌椅、灯光、设备与空间材料",
    prompt: "适合记录耐用度、采购与氛围",
  },
  idea: {
    summary: "先保留原话、录音和图片，再决定归到哪里",
    prompt: "适合不想被表单打断的瞬间",
  },
};

Page({
  data: {
    types: RECORD_TYPES.map((item) => ({ ...item, ...COPY[item.value] })),
    lastType: "",
  },

  async onShow() {
    const repository = getApp().globalData.repository;
    let lastType = "";
    let types = RECORD_TYPES.map((item) => ({ ...item, ...COPY[item.value], hasDraft: false }));
    try {
      lastType = wx.getStorageSync("kaifan-scout:last-type") || "";
    } catch (_error) {
      // Non-critical preference: the five creation paths must stay available.
    }
    try {
      if (typeof repository.ready === "function") await repository.ready();
      types = types.map((item) => ({
        ...item,
        hasDraft: Boolean(repository.latestDraft(item.value)),
      }));
    } catch (_error) {
      // A draft hint failure must not block creating a fresh record.
    }
    this.setData({
      lastType,
      types,
    });
  },

  chooseType(event) {
    const type = event.currentTarget.dataset.type;
    try {
      wx.setStorageSync("kaifan-scout:last-type", type);
    } catch (_error) {
      // Continue: remembering the preference is less important than opening the editor.
    }
    wx.redirectTo({ url: `/pages/editor/index?type=${type}` });
  },

  openEstimator() {
    wx.navigateTo({ url: "/pages/estimator/index" });
  },
});
