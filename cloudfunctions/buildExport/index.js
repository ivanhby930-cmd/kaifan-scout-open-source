const crypto = require("node:crypto");
const cloud = require("wx-server-sdk");
const { buildZip } = require("./zip-store");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const SAFE_ERROR_CODES = new Set(["DATASET_TOO_LARGE", "OWNER_ONLY"]);

function failure(code, message) {
  return { ok: false, code, message };
}

function documentData(result) {
  if (!result || !result.data) return null;
  return Array.isArray(result.data) ? result.data[0] || null : result.data;
}

function filters(value = {}) {
  const list = (key, maximum) => (
    Array.isArray(value[key])
      ? [...new Set(value[key].map((item) => String(item || "").trim()).filter(Boolean))].slice(0, maximum)
      : []
  );
  return {
    types: list("types", 5),
    statuses: list("statuses", 4),
    tags: list("tags", 30),
    majorCategories: list("majorCategories", 12),
    minorCategories: list("minorCategories", 60),
    venueTypes: list("venueTypes", 12),
    floorLevels: list("floorLevels", 24),
    startAt: String(value.startAt || ""),
    endAt: String(value.endAt || ""),
    keyword: String(value.keyword || "").trim().slice(0, 100),
    location: String(value.location || "").trim().slice(0, 100),
    includeDeleted: value.includeDeleted === true,
    deletedOnly: value.deletedOnly === true,
  };
}

function includes(haystack, needle) {
  return String(haystack || "").toLowerCase().includes(String(needle || "").toLowerCase());
}

function searchable(record) {
  return [
    record.recordNo,
    record.title,
    record.facts,
    record.judgement,
    record.location && record.location.name,
    record.location && record.location.address,
    record.classification && record.classification.storeName,
    record.classification && record.classification.majorCategory,
    record.classification && record.classification.minorCategory,
    record.classification && record.classification.venueType,
    record.classification && record.classification.floorLevel,
    ...(record.tags || []),
    ...(record.questions || []),
    ...(record.media || []).flatMap((media) => [media.caption, media.transcript]),
  ].filter(Boolean).join(" ");
}

function matches(record, selected) {
  if (selected.deletedOnly ? !record.deletedAt : (!selected.includeDeleted && record.deletedAt)) return false;
  const classification = record.classification || {};
  const checks = [
    ["types", record.type],
    ["statuses", record.status],
    ["majorCategories", classification.majorCategory],
    ["minorCategories", classification.minorCategory],
    ["venueTypes", classification.venueType],
    ["floorLevels", classification.floorLevel],
  ];
  if (checks.some(([key, value]) => selected[key].length && !selected[key].includes(value))) return false;
  if (selected.tags.length && !selected.tags.every((tag) => (record.tags || []).includes(tag))) return false;
  const observed = new Date(record.observedAt || 0).getTime();
  if (selected.startAt && observed < new Date(selected.startAt).getTime()) return false;
  if (selected.endAt && observed > new Date(selected.endAt).getTime()) return false;
  if (selected.keyword && !includes(searchable(record), selected.keyword)) return false;
  if (selected.location && !includes([
    record.location && record.location.name,
    record.location && record.location.address,
  ].join(" "), selected.location)) return false;
  return true;
}

async function allRecords(db, openid) {
  const rows = [];
  for (let skip = 0; ; skip += 100) {
    const result = await db.collection("records")
      .where({ _openid: openid })
      .orderBy("observedAt", "desc")
      .skip(skip)
      .limit(100)
      .get();
    rows.push(...(result.data || []));
    if (!result.data || result.data.length < 100) return rows;
    if (rows.length >= 5000) throw Object.assign(new Error("记录超过单次导出上限，请缩小筛选范围"), {
      code: "DATASET_TOO_LARGE",
    });
  }
}

function markdown(records, meta) {
  const sections = records.map((record) => {
    const classification = record.classification || {};
    const media = (record.media || []).map((item) => (
      `- ${item.kind === "audio" ? "录音" : "图片"} ${item.mediaId}：${item.caption || item.transcript || "无说明"}；fileID=${item.fileID || "无"}`
    )).join("\n");
    return [
      `## ${record.title || "未命名记录"}`,
      "",
      `- 编号：${record.recordNo}`,
      `- 类型：${record.type}`,
      `- 状态：${record.status}`,
      `- 时间：${record.observedAt}`,
      `- 分类：${[
        classification.majorCategory,
        classification.minorCategory,
        classification.venueType,
        classification.floorLevel,
      ].filter(Boolean).join(" → ") || "待补"}`,
      `- 店铺：${classification.storeName || "待补"}`,
      `- 标签：${(record.tags || []).join("、") || "无"}`,
      "",
      "### 观察事实",
      "",
      record.facts || "未填写",
      "",
      "### 个人判断",
      "",
      record.judgement || "未填写",
      "",
      "### 媒体",
      "",
      media || "无",
      "",
      "### 完整字段",
      "",
      "```json",
      JSON.stringify(record, null, 2),
      "```",
    ].join("\n");
  });
  return [
    "# KFCD（开饭成功）餐饮创业档案导出",
    "",
    `- 导出时间：${meta.exportedAt}`,
    `- 记录数量：${records.length}`,
    `- 数据结构版本：${meta.schemaVersion}`,
    "",
    ...sections,
    "",
  ].join("\n");
}

function mediaManifest(records) {
  return records.flatMap((record) => (record.media || []).map((media) => ({
    recordNo: record.recordNo,
    mediaId: media.mediaId,
    kind: media.kind,
    fileID: media.fileID || "",
    thumbnailFileID: media.thumbnailFileID || "",
    caption: media.caption || "",
    transcript: media.transcript || "",
  })));
}

function readme() {
  return [
    "# KFCD（开饭成功）AI 侦察包",
    "",
    "1. records.json 是记录权威数据源，store-profiles.json 和 business-estimates.json 分别保存店铺档案与经营测算历史。",
    "2. facts、judgement、questions 分别代表观察事实、个人判断和待验证问题，不得混写。",
    "3. storeSnapshot 和经营测算中的估算值必须连同来源、可信度和公式版本解释。",
    "4. media-manifest.json 通过 fileID 映射图片和原音频；临时链接不视为永久数据。",
    "5. 任何结论必须引用 recordNo；缺少证据时明确标为假设。",
    "",
  ].join("\n");
}

function safeDocuments(rows) {
  return rows.map((document) => {
    const value = JSON.parse(JSON.stringify(document));
    delete value._id;
    delete value._openid;
    return value;
  });
}

async function allOwnerDocuments(db, collectionName, openid, orderBy = null) {
  const rows = [];
  for (let skip = 0; ; skip += 100) {
    let query = db.collection(collectionName).where({ _openid: openid });
    if (orderBy) query = query.orderBy(orderBy.field, orderBy.direction);
    const result = await query.skip(skip).limit(100).get();
    rows.push(...(result.data || []));
    if (!result.data || result.data.length < 100) return rows;
    if (rows.length >= 5000) throw Object.assign(new Error(`${collectionName} 超过单次导出上限`), {
      code: "DATASET_TOO_LARGE",
    });
  }
}

async function assertOwner(db, openid) {
  const result = await db.collection("appOwners").doc("primary").get();
  const owner = documentData(result);
  if (!owner || owner._openid !== openid) throw Object.assign(new Error("仅档案所有者可导出"), {
    code: "OWNER_ONLY",
  });
}

exports.main = async (event = {}) => {
  const { OPENID } = cloud.getWXContext();
  if (!OPENID) return failure("UNAUTHENTICATED", "无法确认当前微信身份");
  try {
    const db = cloud.database();
    await assertOwner(db, OPENID);
    const selected = filters(event.filters);
    const [recordRows, profileRows, estimateRows] = await Promise.all([
      allRecords(db, OPENID),
      allOwnerDocuments(db, "storeProfiles", OPENID),
      allOwnerDocuments(db, "businessEstimates", OPENID, {
        field: "createdAt",
        direction: "desc",
      }),
    ]);
    const records = recordRows
      .filter((record) => matches(record, selected))
      .map((record) => safeDocuments([record])[0]);
    if (!records.length) return failure("EMPTY_EXPORT", "当前筛选没有可导出的记录");
    const exportedAt = new Date().toISOString();
    const token = crypto.randomBytes(6).toString("hex");
    const base = `kfcd/exports/${exportedAt.replace(/\D/g, "").slice(0, 14)}-${token}`;
    const storeProfiles = safeDocuments(profileRows);
    const businessEstimates = safeDocuments(estimateRows);
    const manifest = mediaManifest(records);
    const meta = {
      product: "KFCD",
      productChineseName: "开饭成功",
      exportedAt,
      schemaVersion: Math.max(...records.map((record) => Number(record.schemaVersion) || 1)),
      filters: selected,
      recordCount: records.length,
      storeProfileCount: storeProfiles.length,
      businessEstimateCount: businessEstimates.length,
      mediaCount: manifest.length,
      authority: "records.json",
    };
    const packageFiles = {
      "README_AI.md": readme(),
      "export-meta.json": `${JSON.stringify(meta, null, 2)}\n`,
      "records.json": `${JSON.stringify(records, null, 2)}\n`,
      "records.md": markdown(records, meta),
      "media-manifest.json": `${JSON.stringify(manifest, null, 2)}\n`,
      "store-profiles.json": `${JSON.stringify(storeProfiles, null, 2)}\n`,
      "business-estimates.json": `${JSON.stringify(businessEstimates, null, 2)}\n`,
    };
    const packageBytes = Object.values(packageFiles)
      .reduce((sum, value) => sum + Buffer.byteLength(value, "utf8"), 0);
    if (packageBytes > 12 * 1024 * 1024) {
      return failure("EXPORT_TOO_LARGE", "当前导出超过 12 MB，请缩小筛选范围后重试");
    }
    const zip = buildZip(packageFiles, new Date(exportedAt));
    const uploadFiles = {
      "KFCD-records.zip": Buffer.from(zip),
      ...Object.fromEntries(Object.entries(packageFiles).map(([name, value]) => [
        name,
        Buffer.from(value, "utf8"),
      ])),
    };
    const uploaded = await Promise.all(Object.entries(uploadFiles).map(([name, fileContent]) => (
      cloud.uploadFile({
        cloudPath: `${base}/${name}`,
        fileContent,
      })
    )));
    const urls = await cloud.getTempFileURL({
      fileList: uploaded.map((item) => item.fileID),
    });
    return {
      ok: true,
      exportedAt,
      recordCount: records.length,
      files: uploaded.map((item, index) => ({
        fileID: item.fileID,
        name: Object.keys(uploadFiles)[index],
        tempFileURL: urls.fileList[index] && urls.fileList[index].tempFileURL || "",
      })),
    };
  } catch (error) {
    return failure(
      SAFE_ERROR_CODES.has(error.code) ? error.code : "EXPORT_FAILED",
      SAFE_ERROR_CODES.has(error.code) ? error.message : "云端导出失败",
    );
  }
};
