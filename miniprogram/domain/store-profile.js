const { clone, mergeDefaults } = require("./value-utils");
const {
  CONFIDENCE_LEVELS,
  ESTIMATE_SOURCES,
  minorCategoriesFor,
} = require("./record-schema");

const STORE_PROFILE_VERSION = 1;

function timestamp(value) {
  const date = new Date(value || Date.now());
  return Number.isFinite(date.getTime()) ? date.toISOString() : new Date().toISOString();
}

function text(value) {
  return String(value == null ? "" : value).replace(/\s+/g, " ").trim();
}

function storeKey(storeName, locationText = "") {
  const name = text(storeName);
  if (!name) return "";
  // ponytail: name + location is enough for the private first version; add immutable IDs if rename collisions appear.
  return `store:v1:${encodeURIComponent(name)}|${encodeURIComponent(text(locationText))}`;
}

function recordLocationText(record) {
  const location = record && record.location && typeof record.location === "object"
    ? record.location
    : {};
  return text(location.name || location.address);
}

function emptyStoreObservation() {
  return {
    space: {
      areaMinSqm: "",
      areaMaxSqm: "",
      frontageWidthM: "",
      depthM: "",
      ceilingHeightM: "",
      source: "个人观察估算",
      confidence: "低",
    },
    menu: {
      priceMin: "",
      priceMax: "",
      signatureDish1Name: "",
      signatureDish1Price: "",
      signatureDish2Name: "",
      signatureDish2Price: "",
      signatureDish3Name: "",
      signatureDish3Price: "",
      averageSpend: "",
      source: "菜单推算",
      confidence: "低",
    },
  };
}

function createStoreProfile(source = {}, now = new Date()) {
  const updatedAt = timestamp(now);
  const storeName = text(source.storeName);
  const locationText = text(source.locationText);
  return mergeDefaults({
    profileVersion: STORE_PROFILE_VERSION,
    storeKey: storeKey(storeName, locationText),
    storeName,
    locationText,
    classification: {
      majorCategory: "",
      minorCategory: "",
      venueType: "",
      floorLevel: "",
    },
    location: {
      name: "",
      address: "",
      latitude: "",
      longitude: "",
    },
    ...emptyStoreObservation(),
    operations: {
      seats: "",
      frontStaff: "",
      kitchenStaff: "",
      businessDays: "",
      dailyCustomers: "",
      monthlyRent: "",
      monthlyPayroll: "",
      foodCostRate: "",
      source: "个人观察估算",
      confidence: "低",
    },
    latestEstimateId: "",
    createdAt: updatedAt,
    updatedAt,
  }, source);
}

function hasObservationValues(observation) {
  if (!observation || typeof observation !== "object") return false;
  return [
    observation.space && observation.space.areaMinSqm,
    observation.space && observation.space.areaMaxSqm,
    observation.space && observation.space.frontageWidthM,
    observation.space && observation.space.depthM,
    observation.space && observation.space.ceilingHeightM,
    observation.menu && observation.menu.priceMin,
    observation.menu && observation.menu.priceMax,
    observation.menu && observation.menu.signatureDish1Name,
    observation.menu && observation.menu.signatureDish1Price,
    observation.menu && observation.menu.signatureDish2Name,
    observation.menu && observation.menu.signatureDish2Price,
    observation.menu && observation.menu.signatureDish3Name,
    observation.menu && observation.menu.signatureDish3Price,
    observation.menu && observation.menu.averageSpend,
  ].some((value) => text(value));
}

function mergeObservationGroup(target, source, fields) {
  if (!source || typeof source !== "object" || Array.isArray(source)) return;
  let changed = false;
  fields.forEach((field) => {
    if (!hasValue(source[field])) return;
    target[field] = clone(source[field]);
    changed = true;
  });
  if (changed) {
    if (hasValue(source.source)) target.source = text(source.source);
    if (hasValue(source.confidence)) target.confidence = text(source.confidence);
  }
}

function profileFromRecord(record, existing = null, now = new Date()) {
  const classification = record && record.classification && typeof record.classification === "object"
    ? record.classification
    : {};
  const locationText = recordLocationText(record);
  const incoming = createStoreProfile({
    storeName: text(classification.storeName),
    locationText,
    classification: {
      majorCategory: text(classification.majorCategory),
      minorCategory: text(classification.minorCategory),
      venueType: text(classification.venueType),
      floorLevel: text(classification.floorLevel),
    },
    location: clone(record.location || {}),
    ...(hasObservationValues(record.storeSnapshot)
      ? clone(record.storeSnapshot)
      : {}),
  }, now);
  if (!existing) return incoming;
  const result = createStoreProfile(existing, now);
  ["majorCategory", "minorCategory", "venueType", "floorLevel"].forEach((key) => {
    if (incoming.classification[key]) result.classification[key] = incoming.classification[key];
  });
  ["name", "address", "latitude", "longitude"].forEach((key) => {
    if (incoming.location[key] !== "" && incoming.location[key] != null) {
      result.location[key] = incoming.location[key];
    }
  });
  if (hasObservationValues(record.storeSnapshot)) {
    const snapshot = record.storeSnapshot || {};
    mergeObservationGroup(result.space, snapshot.space, [
      "areaMinSqm",
      "areaMaxSqm",
      "frontageWidthM",
      "depthM",
      "ceilingHeightM",
    ]);
    mergeObservationGroup(result.menu, snapshot.menu, [
      "priceMin",
      "priceMax",
      "signatureDish1Name",
      "signatureDish1Price",
      "signatureDish2Name",
      "signatureDish2Price",
      "signatureDish3Name",
      "signatureDish3Price",
      "averageSpend",
    ]);
  }
  result.storeName = incoming.storeName;
  result.locationText = incoming.locationText;
  result.storeKey = incoming.storeKey;
  result.updatedAt = timestamp(now);
  return result;
}

function hasValue(value) {
  return value !== null && value !== undefined && text(value) !== "";
}

function validateNumber(value, label, errors, options = {}) {
  if (!hasValue(value)) return;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    errors.push(`${label}必须是大于或等于 0 的数字`);
    return;
  }
  if (options.integer && !Number.isInteger(number)) errors.push(`${label}必须是整数`);
  if (options.max !== undefined && number > options.max) errors.push(`${label}不能大于 ${options.max}`);
}

function validateSourceGroup(group, label, errors) {
  if (!group || typeof group !== "object" || Array.isArray(group)) {
    errors.push(`${label}必须为对象`);
    return;
  }
  if (!ESTIMATE_SOURCES.includes(group.source)) errors.push(`${label}信息来源无效`);
  if (!CONFIDENCE_LEVELS.includes(group.confidence)) errors.push(`${label}可信度无效`);
}

function validateStoreProfile(profile) {
  const errors = [];
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) return ["店铺档案无效"];
  if (!text(profile.storeName)) errors.push("保存店铺档案前请填写店铺 / 铺位名称");
  if (!Number.isInteger(Number(profile.profileVersion)) || Number(profile.profileVersion) < 1) {
    errors.push("店铺档案结构版本无效");
  }
  ["classification", "location", "space", "menu", "operations"].forEach((key) => {
    if (!profile[key] || typeof profile[key] !== "object" || Array.isArray(profile[key])) {
      errors.push(`${key} 必须为对象`);
    }
  });
  if (errors.length) return errors;
  const major = text(profile.classification.majorCategory);
  const minor = text(profile.classification.minorCategory);
  if (minor && !minorCategoriesFor(major).includes(minor)) errors.push("店铺小品类不属于所选大品类");
  validateSourceGroup(profile.space, "空间信息", errors);
  validateSourceGroup(profile.menu, "菜单信息", errors);
  validateSourceGroup(profile.operations, "经营信息", errors);
  [
    [profile.space.areaMinSqm, "预估面积最小值"],
    [profile.space.areaMaxSqm, "预估面积最大值"],
    [profile.space.frontageWidthM, "门头展示面宽"],
    [profile.space.depthM, "预估纵深"],
    [profile.space.ceilingHeightM, "预估层高"],
    [profile.menu.priceMin, "菜单最低价"],
    [profile.menu.priceMax, "菜单最高价"],
    [profile.menu.signatureDish1Price, "招牌菜一价格"],
    [profile.menu.signatureDish2Price, "招牌菜二价格"],
    [profile.menu.signatureDish3Price, "招牌菜三价格"],
    [profile.menu.averageSpend, "预估客单价"],
    [profile.operations.monthlyRent, "月租"],
    [profile.operations.monthlyPayroll, "月人工成本"],
  ].forEach(([value, label]) => validateNumber(value, label, errors));
  [
    [profile.operations.seats, "座位数"],
    [profile.operations.frontStaff, "前厅人数"],
    [profile.operations.kitchenStaff, "后厨人数"],
    [profile.operations.businessDays, "每月营业天数", 31],
    [profile.operations.dailyCustomers, "每日顾客数"],
  ].forEach(([value, label, max]) => validateNumber(value, label, errors, { integer: true, max }));
  validateNumber(profile.operations.foodCostRate, "食材成本率", errors, { max: 100 });
  const areaMin = Number(profile.space.areaMinSqm);
  const areaMax = Number(profile.space.areaMaxSqm);
  if (
    hasValue(profile.space.areaMinSqm)
    && hasValue(profile.space.areaMaxSqm)
    && areaMin > areaMax
  ) errors.push("预估面积最小值不能大于最大值");
  const priceMin = Number(profile.menu.priceMin);
  const priceMax = Number(profile.menu.priceMax);
  if (
    hasValue(profile.menu.priceMin)
    && hasValue(profile.menu.priceMax)
    && priceMin > priceMax
  ) errors.push("菜单最低价不能大于最高价");
  return errors;
}

function normalizeStoreProfile(profile, now = new Date()) {
  const normalized = createStoreProfile(profile, now);
  normalized.storeName = text(normalized.storeName);
  normalized.locationText = text(normalized.locationText);
  normalized.storeKey = storeKey(normalized.storeName, normalized.locationText);
  normalized.updatedAt = timestamp(now);
  const errors = validateStoreProfile(normalized);
  if (errors.length) {
    const error = new Error(errors[0]);
    error.validationErrors = errors;
    throw error;
  }
  return normalized;
}

module.exports = {
  STORE_PROFILE_VERSION,
  storeKey,
  recordLocationText,
  emptyStoreObservation,
  createStoreProfile,
  hasObservationValues,
  profileFromRecord,
  validateStoreProfile,
  normalizeStoreProfile,
};
