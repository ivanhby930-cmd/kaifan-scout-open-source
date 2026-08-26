function wxPromise(method, options = {}) {
  if (typeof wx === "undefined" || typeof wx[method] !== "function") {
    const error = new Error(`当前环境不支持 wx.${method}`);
    error.code = "WX_API_UNAVAILABLE";
    return Promise.reject(error);
  }
  return new Promise((resolve, reject) => {
    wx[method]({
      ...options,
      success: resolve,
      fail: reject,
    });
  });
}

function friendlyError(error, fallback) {
  const message = String((error && error.errMsg) || (error && error.message) || "");
  if (/auth deny|auth denied|authorize:fail|permission/i.test(message)) return "权限未开启，原有内容已保留";
  if (/cancel/i.test(message)) return "已取消操作，原有内容已保留";
  return fallback;
}

module.exports = {
  wxPromise,
  friendlyError,
};

