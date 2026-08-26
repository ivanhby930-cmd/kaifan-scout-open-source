const crypto = require("node:crypto");
const cloud = require("wx-server-sdk");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const COLLECTIONS = {
  owners: "appOwners",
  records: "records",
  profiles: "storeProfiles",
  estimates: "businessEstimates",
  settings: "userSettings",
};
const RECORD_TYPES = new Set(["site", "mode", "product", "object", "idea"]);
const STATUSES = new Set(["inbox", "to_verify", "organized", "archived"]);
const SAFE_ERROR_CODES = new Set([
  "DATASET_TOO_LARGE",
  "INVALID_INPUT",
  "MEDIA_NOT_UPLOADED",
  "NOT_FOUND",
  "OWNER_ONLY",
  "OWNER_SETUP_REQUIRED",
  "PAYLOAD_TOO_LARGE",
  "TYPE_CHANGE_REQUIRES_CONVERSION",
]);
function failure(code, message) {
  return { ok: false, code, message };
}

function id(value) {
  return crypto.createHash("sha256").update(value).digest("hex").slice(0, 32);
}

function sameSecret(expected, received) {
  const left = Buffer.from(String(expected || ""));
  const right = Buffer.from(String(received || ""));
  return left.length >= 32 && left.length === right.length && crypto.timingSafeEqual(left, right);
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function documentData(result) {
  if (!result || !result.data) return null;
  return Array.isArray(result.data) ? result.data[0] || null : result.data;
}

function publicDocument(document) {
  if (!document) return null;
  const result = plain(document);
  result._cloudId = result._id || "";
  delete result._id;
  delete result._openid;
  return result;
}

function assertObject(value, label, maxBytes = 850000) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    const error = new Error(`${label}无效`);
    error.code = "INVALID_INPUT";
    throw error;
  }
  if (Buffer.byteLength(JSON.stringify(value), "utf8") > maxBytes) {
    const error = new Error(`${label}超过安全大小`);
    error.code = "PAYLOAD_TOO_LARGE";
    throw error;
  }
}

function assertString(value, label, maximum, options = {}) {
  if (typeof value !== "string" || (options.required && !value.trim())) {
    const error = new Error(`${label}无效`);
    error.code = "INVALID_INPUT";
    throw error;
  }
  if (value.length > maximum) {
    const error = new Error(`${label}超过安全长度`);
    error.code = "PAYLOAD_TOO_LARGE";
    throw error;
  }
}

function assertDate(value, label) {
  assertString(value, label, 64, { required: true });
  if (!Number.isFinite(new Date(value).getTime())) {
    const error = new Error(`${label}无效`);
    error.code = "INVALID_INPUT";
    throw error;
  }
}

function sanitizeRecord(value) {
  assertObject(value, "记录");
  const record = plain(value);
  delete record._id;
  delete record._openid;
  delete record._cloudId;
  if (!/^REC-\d{8}-\d{4,}$/.test(String(record.recordNo || ""))) {
    const error = new Error("记录编号无效");
    error.code = "INVALID_INPUT";
    throw error;
  }
  if (!RECORD_TYPES.has(record.type) || !STATUSES.has(record.status)) {
    const error = new Error("记录类型或状态无效");
    error.code = "INVALID_INPUT";
    throw error;
  }
  if (!Number.isInteger(Number(record.schemaVersion)) || Number(record.schemaVersion) < 1) {
    const error = new Error("记录结构版本无效");
    error.code = "INVALID_INPUT";
    throw error;
  }
  ["media", "tags", "questions", "relatedRecordIds"].forEach((key) => {
    if (!Array.isArray(record[key])) {
      const error = new Error(`记录字段 ${key} 无效`);
      error.code = "INVALID_INPUT";
      throw error;
    }
  });
  assertDate(record.observedAt, "观察时间");
  for (const [key, maximum] of [
    ["title", 500],
    ["facts", 100000],
    ["judgement", 100000],
  ]) {
    assertString(record[key] || "", `记录字段 ${key}`, maximum);
  }
  for (const [key, maximum, itemMaximum] of [
    ["tags", 100, 100],
    ["questions", 100, 2000],
    ["relatedRecordIds", 200, 64],
  ]) {
    if (record[key].length > maximum || record[key].some((item) => (
      typeof item !== "string" || item.length > itemMaximum
    ))) {
      const error = new Error(`记录字段 ${key} 无效或超过安全上限`);
      error.code = "INVALID_INPUT";
      throw error;
    }
  }
  if (record.media.length > 20) {
    const error = new Error("单条记录媒体数量超过安全上限");
    error.code = "INVALID_INPUT";
    throw error;
  }
  if (record.media.filter((media) => media && media.kind === "image").length > 9) {
    const error = new Error("单条记录最多保存 9 张图片");
    error.code = "INVALID_INPUT";
    throw error;
  }
  record.media.forEach((media) => {
    if (
      !media
      || typeof media !== "object"
      || Array.isArray(media)
      || !/^[A-Za-z0-9_-]{1,100}$/.test(String(media.mediaId || ""))
      || !["image", "audio"].includes(media.kind)
      || !/^cloud:\/\//.test(String(media.fileID || ""))
      || (
        media.thumbnailFileID
        && !/^cloud:\/\//.test(String(media.thumbnailFileID))
      )
    ) {
      const error = new Error("媒体必须先完成云端保存");
      error.code = "MEDIA_NOT_UPLOADED";
      throw error;
    }
    assertString(media.caption || "", "媒体说明", 10000);
    assertString(media.transcript || "", "媒体转写", 100000);
    media.localPath = "";
    media.localThumbnailPath = "";
  });
  return record;
}

async function page(collection, where, orderBy) {
  const rows = [];
  for (let skip = 0; ; skip += 100) {
    let query = collection.where(where).skip(skip).limit(100);
    if (orderBy) query = query.orderBy(orderBy.field, orderBy.direction);
    const result = await query.get();
    rows.push(...(result.data || []));
    if (!result.data || result.data.length < 100) return rows;
    if (rows.length >= 5000) {
      const error = new Error("云端记录超过单次安全读取上限，请先归档导出");
      error.code = "DATASET_TOO_LARGE";
      throw error;
    }
  }
}

async function owner(db, openid, event) {
  const reference = db.collection(COLLECTIONS.owners).doc("primary");
  let current = null;
  try {
    const result = await reference.get();
    current = documentData(result);
  } catch (error) {
    if (!/not exist|not found|DATABASE_DOCUMENT_NOT_EXIST/i.test(String(error.errMsg || error.message))) {
      throw error;
    }
  }
  if (!current) {
    const expectedOpenid = String(process.env.KFCD_OWNER_OPENID || "").trim();
    const pairingToken = String(process.env.KFCD_OWNER_PAIRING_TOKEN || "").trim();
    const paired = event.action === "claimOwner"
      && sameSecret(pairingToken, event.pairingToken);
    if (!expectedOpenid && !paired) {
      const error = new Error("唯一所有者尚未在云函数环境中完成绑定");
      error.code = "OWNER_SETUP_REQUIRED";
      throw error;
    }
    if (!paired && openid !== expectedOpenid) {
      const error = new Error("此小程序仅供档案所有者使用");
      error.code = "OWNER_ONLY";
      throw error;
    }
    await reference.set({
      data: {
        _openid: openid,
        role: "primary",
        createdAt: new Date().toISOString(),
      },
    });
    return;
  }
  if (current._openid !== openid) {
    const error = new Error("此小程序仅供档案所有者使用");
    error.code = "OWNER_ONLY";
    throw error;
  }
}

async function bootstrap(db, openid) {
  const [records, profiles, estimates, settings] = await Promise.all([
    page(db.collection(COLLECTIONS.records), { _openid: openid }, {
      field: "observedAt",
      direction: "desc",
    }),
    page(db.collection(COLLECTIONS.profiles), { _openid: openid }),
    page(db.collection(COLLECTIONS.estimates), { _openid: openid }, {
      field: "createdAt",
      direction: "desc",
    }),
    db.collection(COLLECTIONS.settings).doc(id(openid)).get().catch(() => ({ data: [] })),
  ]);
  return {
    ok: true,
    records: records.map(publicDocument),
    storeProfiles: profiles.map(publicDocument),
    businessEstimates: estimates.map(publicDocument),
    hiddenTags: (documentData(settings) && documentData(settings).hiddenTags) || [],
  };
}

async function saveRecord(db, openid, event) {
  const record = sanitizeRecord(event.record);
  const now = new Date().toISOString();
  let cloudId = String(event.cloudId || "");
  let existing = null;
  if (cloudId) {
    const result = await db.collection(COLLECTIONS.records).doc(cloudId).get();
    existing = documentData(result);
    if (!existing || existing._openid !== openid) {
      const error = new Error("没有找到可修改的本人记录");
      error.code = "NOT_FOUND";
      throw error;
    }
  } else {
    const duplicate = await db.collection(COLLECTIONS.records)
      .where({ _openid: openid, recordNo: record.recordNo })
      .limit(1)
      .get();
    if (duplicate.data && duplicate.data.length) {
      existing = duplicate.data[0];
      cloudId = existing._id;
    }
  }
  if (
    existing
    && existing.type !== record.type
    && (
      event.allowTypeChange !== true
      || existing.type !== "idea"
      || !record.origin
      || record.origin.type !== "idea"
    )
  ) {
    const error = new Error("已保存记录不能直接改类型");
    error.code = "TYPE_CHANGE_REQUIRES_CONVERSION";
    throw error;
  }
  const saved = {
    ...record,
    _openid: openid,
    createdAt: existing && existing.createdAt ? existing.createdAt : now,
    updatedAt: now,
    deletedAt: existing && existing.deletedAt ? existing.deletedAt : null,
  };
  if (existing) {
    await db.collection(COLLECTIONS.records).doc(cloudId).set({ data: saved });
  } else {
    const result = await db.collection(COLLECTIONS.records).add({ data: saved });
    cloudId = result._id;
  }
  return { ok: true, cloudId, record: publicDocument({ ...saved, _id: cloudId }) };
}

async function setDeleted(db, openid, recordNo, deleted) {
  const result = await db.collection(COLLECTIONS.records)
    .where({ _openid: openid, recordNo: String(recordNo || "") })
    .limit(1)
    .get();
  const record = result.data && result.data[0];
  if (!record) {
    const error = new Error("记录不存在");
    error.code = "NOT_FOUND";
    throw error;
  }
  const now = new Date().toISOString();
  await db.collection(COLLECTIONS.records).doc(record._id).update({
    data: { deletedAt: deleted ? now : null, updatedAt: now },
  });
  return {
    ok: true,
    record: { deletedAt: deleted ? now : null, updatedAt: now },
  };
}

async function saveProfile(db, openid, value) {
  assertObject(value, "店铺档案", 200000);
  const profile = plain(value);
  delete profile._id;
  delete profile._openid;
  assertString(profile.storeKey, "店铺归档键", 300, { required: true });
  assertString(profile.storeName, "店铺名称", 200, { required: true });
  ["classification", "space", "menu", "operations"].forEach((key) => {
    assertObject(profile[key], `店铺档案字段 ${key}`, 100000);
  });
  const reference = db.collection(COLLECTIONS.profiles).doc(id(`${openid}|${profile.storeKey}`));
  let createdAt = profile.createdAt || new Date().toISOString();
  let currentProfile = null;
  try {
    const current = await reference.get();
    currentProfile = documentData(current);
    if (currentProfile && currentProfile.createdAt) createdAt = currentProfile.createdAt;
  } catch (error) {
    if (!/not exist|not found|DATABASE_DOCUMENT_NOT_EXIST/i.test(String(error.errMsg || error.message))) {
      throw error;
    }
  }
  assertDate(createdAt, "店铺档案创建时间");
  const saved = {
    ...(currentProfile || {}),
    ...profile,
    classification: { ...((currentProfile && currentProfile.classification) || {}), ...profile.classification },
    space: { ...((currentProfile && currentProfile.space) || {}), ...profile.space },
    menu: { ...((currentProfile && currentProfile.menu) || {}), ...profile.menu },
    operations: { ...((currentProfile && currentProfile.operations) || {}), ...profile.operations },
    _openid: openid,
    createdAt,
    updatedAt: new Date().toISOString(),
  };
  delete saved._id;
  await reference.set({ data: saved });
  return { ok: true, profile: publicDocument(saved) };
}

async function saveEstimate(db, openid, value) {
  assertObject(value, "经营测算", 300000);
  const estimate = plain(value);
  delete estimate._id;
  delete estimate._openid;
  assertString(estimate.estimateId, "经营测算编号", 100, { required: true });
  assertString(estimate.storeKey, "经营测算店铺键", 300, { required: true });
  assertString(estimate.formulaVersion, "经营测算公式版本", 100, { required: true });
  assertDate(estimate.createdAt, "经营测算创建时间");
  if (!["formula_only", "ai_assisted"].includes(estimate.source)) {
    const error = new Error("经营测算来源无效");
    error.code = "INVALID_INPUT";
    throw error;
  }
  assertObject(estimate.input, "经营测算输入", 150000);
  assertObject(estimate.result, "经营测算结果", 150000);
  const saved = { ...estimate, _openid: openid };
  await db.collection(COLLECTIONS.estimates)
    .doc(id(`${openid}|${estimate.estimateId}`))
    .set({ data: saved });
  return { ok: true, estimate: publicDocument(saved) };
}

async function saveSettings(db, openid, value) {
  assertObject(value, "个人设置", 20000);
  if (!Array.isArray(value.hiddenTags) || value.hiddenTags.some((tag) => typeof tag !== "string")) {
    const error = new Error("隐藏标签无效");
    error.code = "INVALID_INPUT";
    throw error;
  }
  const hiddenTags = [...new Set(value.hiddenTags)]
    .map((tag) => tag.trim())
    .filter(Boolean)
    .slice(0, 200);
  const settings = {
    _openid: openid,
    hiddenTags,
    updatedAt: new Date().toISOString(),
  };
  await db.collection(COLLECTIONS.settings).doc(id(openid)).set({ data: settings });
  return { ok: true, settings: publicDocument(settings) };
}

exports.main = async (event = {}) => {
  const { OPENID } = cloud.getWXContext();
  if (!OPENID) return failure("UNAUTHENTICATED", "无法确认当前微信身份");
  const db = cloud.database();
  try {
    await owner(db, OPENID, event);
    switch (event.action) {
      case "claimOwner": return { ok: true, ownerReady: true };
      case "bootstrap": return await bootstrap(db, OPENID);
      case "saveRecord": return await saveRecord(db, OPENID, event);
      case "softDeleteRecord": return await setDeleted(db, OPENID, event.recordNo, true);
      case "restoreRecord": return await setDeleted(db, OPENID, event.recordNo, false);
      case "saveStoreProfile": return await saveProfile(db, OPENID, event.profile);
      case "saveBusinessEstimate": return await saveEstimate(db, OPENID, event.estimate);
      case "saveSettings": return await saveSettings(db, OPENID, event.settings);
      case "health": return { ok: true, ownerReady: true };
      default: return failure("INVALID_ACTION", "不支持的云端操作");
    }
  } catch (error) {
    const missingCollection = /collection.*not exist|DATABASE_COLLECTION_NOT_EXIST/i
      .test(String(error.errMsg || error.message));
    const safeCode = SAFE_ERROR_CODES.has(error.code) ? error.code : "CLOUD_REQUEST_FAILED";
    return failure(
      missingCollection ? "CLOUD_SETUP_REQUIRED" : safeCode,
      missingCollection
        ? "CloudBase 集合尚未完成初始化"
        : SAFE_ERROR_CODES.has(error.code) ? error.message : "云端请求失败",
    );
  }
};
