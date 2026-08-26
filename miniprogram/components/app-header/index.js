Component({
  properties: {
    title: { type: String, value: "KFCD" },
    eyebrow: { type: String, value: "" },
    back: { type: Boolean, value: false },
  },

  data: {
    layout: {
      headerHeight: 88,
      statusBarHeight: 44,
      navContentHeight: 44,
      rightInset: 104,
    },
  },

  lifetimes: {
    attached() {
      const app = getApp();
      this.setData({ layout: app.globalData.layout || app.runtimeLayout() });
    },
  },

  methods: {
    goBack() {
      if (getCurrentPages().length > 1) wx.navigateBack();
      else wx.reLaunch({ url: "/pages/home/index" });
    },
  },
});
