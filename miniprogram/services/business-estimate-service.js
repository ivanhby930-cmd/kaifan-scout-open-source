const { estimateBusiness } = require("../domain/business-estimator");

function present(value) {
  return value !== "" && value !== null && value !== undefined;
}

function midpoint(minimum, maximum) {
  const values = [minimum, maximum].filter(present).map(Number).filter(Number.isFinite);
  if (!values.length) return "";
  if (values.length === 2 && values[0] > values[1]) return "";
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function staffTotal(operations = {}) {
  if (!present(operations.frontStaff) || !present(operations.kitchenStaff)) return "";
  return Number(operations.frontStaff) + Number(operations.kitchenStaff);
}

function profileInput(profile) {
  const menu = profile.menu || {};
  const operations = profile.operations || {};
  const space = profile.space || {};
  return {
    averageTicket: menu.averageSpend,
    signatureDishPrices: [
      menu.signatureDish1Price,
      menu.signatureDish2Price,
      menu.signatureDish3Price,
    ].filter(present),
    dailyCustomerCount: operations.dailyCustomers,
    operatingDaysPerMonth: operations.businessDays,
    areaSqm: midpoint(space.areaMinSqm, space.areaMaxSqm),
    employeeCount: staffTotal(operations),
    monthlyLaborCost: operations.monthlyPayroll,
    monthlyRent: operations.monthlyRent,
  };
}

function calculateFromProfile(profile) {
  const result = estimateBusiness(profileInput(profile));
  const space = profile.space || {};
  const minimum = Number(space.areaMinSqm);
  const maximum = Number(space.areaMaxSqm);
  if (
    present(space.areaMinSqm)
    && present(space.areaMaxSqm)
    && Number.isFinite(minimum)
    && Number.isFinite(maximum)
    && minimum > maximum
  ) {
    result.validationErrors.push({
      field: "areaSqm",
      code: "INVALID_RANGE",
      message: "营业面积最小值不能大于最大值，面积相关指标未参与计算",
    });
  }
  return result;
}

async function requestAiEstimate(profile, env) {
  if (env.DEMO_MODE) {
    const error = new Error("本地模式禁止调用 AI 经营测算");
    error.code = "BLOCKED_EXTERNAL";
    throw error;
  }
  if (!env.CLOUD_ENABLED || !env.ESTIMATOR_AI_ENABLED) {
    const error = new Error("AI 经营测算尚未在正式云环境启用");
    error.code = "BLOCKED_EXTERNAL";
    throw error;
  }
  if (!wx.cloud || !wx.cloud.callFunction) {
    throw new Error("当前微信环境不支持云函数调用");
  }
  const response = await wx.cloud.callFunction({
    name: "estimateBusiness",
    data: {
      schemaVersion: "1.0",
      profile: {
        storeName: profile.storeName,
        locationText: profile.locationText,
        classification: profile.classification,
        space: profile.space,
        menu: profile.menu,
        operations: profile.operations,
      },
    },
  });
  const payload = response.result || {};
  if (!payload.ok) {
    const error = new Error(payload.message || "AI 补充估算失败");
    error.code = payload.code || "AI_REQUEST_FAILED";
    throw error;
  }
  return {
    formulaResult: calculateFromProfile(profile),
    aiSupplement: payload.aiSupplement,
    model: payload.model,
    promptVersion: payload.promptVersion,
  };
}

module.exports = {
  profileInput,
  calculateFromProfile,
  requestAiEstimate,
};
