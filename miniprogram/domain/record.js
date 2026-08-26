const {
  RECORD_TYPES,
  TRANSCRIPT_STATUSES,
  COMMON_SECTIONS,
  minorCategoriesFor,
  venueTypeFromProperty,
  schemaFor,
} = require("./record-schema");
const { clone, getByPath, mergeDefaults } = require("./value-utils");
const { emptyStoreObservation } = require("./store-profile");
const { isSafeFileToken } = require("../utils/file-token");

const SCHEMA_VERSION = 3;
const COMMON_RECORD_KEYS = [
  "title",
  "status",
  "observedAt",
  "classification",
  "storeSnapshot",
  "location",
  "sourceType",
  "facts",
  "judgement",
  "questions",
  "confidence",
  "tags",
  "media",
  "relatedRecordIds",
  "createdAt",
  "updatedAt",
  "origin",
];
const ARRAY_FIELDS = [
  ["questions", "待验证问题"],
  ["tags", "标签"],
  ["media", "媒体"],
  ["relatedRecordIds", "关联记录"],
  ["site.trafficSamples", "人流样本"],
  ["site.competitorRecordIds", "周边竞品记录"],
  ["site.propertyQuestions", "物业确认问题"],
  ["mode.dimensions", "观察维度"],
  ["product.presentation", "呈现方式"],
  ["object.purchaseQuestions", "采购确认问题"],
  ["idea.temporaryTags", "临时标签"],
];
const OBJECT_ARRAY_FIELDS = [
  ["media", "媒体"],
  ["site.trafficSamples", "人流样本"],
];
const STRING_ARRAY_FIELDS = ARRAY_FIELDS.filter(([path]) => (
  !OBJECT_ARRAY_FIELDS.some(([objectPath]) => objectPath === path)
));
const OBJECT_FIELDS = [
  ["classification", "餐饮分类"],
  ["storeSnapshot", "店铺空间与菜单估算"],
  ["storeSnapshot.space", "店铺空间估算"],
  ["storeSnapshot.menu", "店铺菜单估算"],
  ["location", "位置"],
  ["site.area", "面积"],
  ["site.rent", "租金条件"],
  ["site.utilities", "经营条件"],
  ["product.popularityEvidence", "欢迎度证据"],
  ["object.price", "器物价格"],
  ["idea.source", "公开内容来源"],
];

function iso(value) {
  const date = value instanceof Date ? value : new Date(value || Date.now());
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

function datePart(value) {
  const date = new Date(value || Date.now());
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}${month}${day}`;
}

function generateRecordNo(value, sequence) {
  const safeSequence = Number(sequence);
  if (!Number.isSafeInteger(safeSequence) || safeSequence < 1) {
    throw new Error("记录编号序号必须为正安全整数");
  }
  return `REC-${datePart(value)}-${String(safeSequence).padStart(4, "0")}`;
}

function baseDefaults(type, now, recordNo) {
  const timestamp = iso(now);
  return {
    recordNo,
    type,
    title: "",
    status: "inbox",
    observedAt: timestamp,
    classification: {
      storeName: "",
      majorCategory: "",
      minorCategory: "",
      venueType: "",
      floorLevel: "",
    },
    storeSnapshot: emptyStoreObservation(),
    location: { name: "", address: "", latitude: "", longitude: "" },
    sourceType: "",
    facts: "",
    judgement: "",
    questions: [],
    confidence: "中",
    tags: [],
    media: [],
    relatedRecordIds: [],
    createdAt: timestamp,
    updatedAt: timestamp,
    schemaVersion: SCHEMA_VERSION,
    deletedAt: null,
    origin: null,
  };
}

function createEmptyRecord(type, options = {}) {
  const typeSchema = schemaFor(type);
  if (!typeSchema) throw new Error(`不支持的记录类型：${type}`);
  const now = options.now || new Date();
  const recordNo = options.recordNo || generateRecordNo(now, options.sequence || 1);
  return mergeDefaults(
    { ...baseDefaults(type, now, recordNo), ...clone(typeSchema.defaults) },
    options.record,
  );
}

function mediaText(record) {
  return (record.media || [])
    .map((item) => item.transcript || item.caption || "")
    .filter(Boolean)
    .join(" ");
}

function deriveTitle(record) {
  const candidates = [
    record.site && record.site.name,
    record.mode && record.mode.storeName,
    record.product && record.product.name,
    record.object && record.object.category,
    record.classification && record.classification.storeName,
    record.location && record.location.name,
    record.idea && record.idea.source && record.idea.source.title,
    record.idea && record.idea.text,
    record.facts,
    mediaText(record),
  ];
  const source = candidates.find((value) => String(value || "").trim());
  return String(source || "未命名侦察")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 32);
}

function hasMinimumContent(record) {
  if (Array.isArray(record.media) && record.media.length > 0) return true;
  const typeSchema = schemaFor(record.type);
  if (!typeSchema) return false;
  const ignoredPaths = new Set([
    "title",
    "status",
    "observedAt",
    "sourceType",
    "confidence",
    "tags",
    "relatedRecordIds",
  ]);
  const ignoredControls = new Set(["datetime", "tags", "relations", "relation-one"]);
  const defaults = createEmptyRecord(record.type, {
    recordNo: record.recordNo,
    now: record.createdAt,
  });
  return [...COMMON_SECTIONS, ...typeSchema.sections]
    .flatMap((section) => section.fields)
    .filter((field) => (
      !field.path.startsWith("classification.")
      && !ignoredPaths.has(field.path)
      && !ignoredControls.has(field.control)
    ))
    .some((field) => {
      const value = getByPath(record, field.path);
      if (field.control === "traffic-samples") {
        return Array.isArray(value) && value.some((sample) => (
          sample
          && typeof sample === "object"
          && (
            ["weather", "description", "audience"]
              .some((key) => String(sample[key] || "").trim())
            || sample.counted === true
          )
        ));
      }
      const baseline = getByPath(defaults, field.path);
      return JSON.stringify(value) !== JSON.stringify(baseline);
    });
}

function validateMedia(media) {
  const errors = [];
  const images = media.filter((item) => item && item.kind === "image");
  const mediaIds = new Set();
  if (images.length > 9) errors.push("单条记录最多保存 9 张图片");
  media.forEach((item, index) => {
    if (!item || typeof item !== "object") {
      errors.push(`第 ${index + 1} 个媒体对象无效`);
      return;
    }
    [
      ["mediaId", "编号"],
      ["kind", "类型"],
      ["fileID", "云文件标识"],
      ["localPath", "本地路径"],
      ["thumbnailFileID", "缩略图云文件标识"],
      ["localThumbnailPath", "缩略图本地路径"],
      ["caption", "说明"],
      ["transcript", "转写"],
      ["transcriptStatus", "转写状态"],
      ["saveStatus", "保存状态"],
      ["createdAt", "创建时间"],
    ].forEach(([key, label]) => {
      if (item[key] !== undefined && typeof item[key] !== "string") {
        errors.push(`第 ${index + 1} 个媒体${label}必须为文本`);
      }
    });
    if (!item.mediaId) errors.push(`第 ${index + 1} 个媒体缺少 mediaId`);
    else if (!isSafeFileToken(item.mediaId)) errors.push(`第 ${index + 1} 个媒体编号含无效字符`);
    else if (mediaIds.has(item.mediaId)) errors.push(`第 ${index + 1} 个媒体编号重复`);
    else mediaIds.add(item.mediaId);
    if (!["image", "audio"].includes(item.kind)) errors.push(`第 ${index + 1} 个媒体类型无效`);
    if (!hasValue(item.localPath) && !hasValue(item.fileID)) {
      errors.push(`第 ${index + 1} 个媒体缺少原文件引用`);
    }
    if (!["saving", "saved", "failed"].includes(item.saveStatus)) {
      errors.push(`第 ${index + 1} 个媒体保存状态无效`);
    }
    if (
      hasValue(item.duration)
      && (!Number.isFinite(Number(item.duration)) || Number(item.duration) < 0)
    ) {
      errors.push(`第 ${index + 1} 个媒体时长无效`);
    }
    if (item.kind === "audio" && !TRANSCRIPT_STATUSES.includes(item.transcriptStatus)) {
      errors.push(`第 ${index + 1} 个音频转写状态无效`);
    }
    if (hasValue(item.createdAt) && !Number.isFinite(new Date(item.createdAt).getTime())) {
      errors.push(`第 ${index + 1} 个媒体创建时间无效`);
    }
  });
  return errors;
}

function hasValue(value) {
  return value !== null
    && value !== undefined
    && String(value).trim() !== "";
}

function validateNonNegative(value, label, errors) {
  if (!hasValue(value)) return;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) errors.push(`${label}必须是大于或等于 0 的数字`);
}

function validateCoordinate(value, min, max, label, errors) {
  if (!hasValue(value)) return;
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) {
    errors.push(`${label}必须在 ${min} 到 ${max} 之间`);
  }
}

function validateSchemaOptions(record, errors) {
  const typeSchema = schemaFor(record.type);
  const sections = [...COMMON_SECTIONS, ...((typeSchema && typeSchema.sections) || [])];
  sections.flatMap((section) => section.fields).forEach((field) => {
    if (!["select", "multi-select"].includes(field.control)) return;
    const value = getByPath(record, field.path);
    const options = field.options || [];
    if (field.control === "select") {
      if (hasValue(value) && !options.includes(value)) errors.push(`${field.label}无效`);
      return;
    }
    if (Array.isArray(value) && value.some((item) => !options.includes(item))) {
      errors.push(`${field.label}含无效选项`);
    }
  });
}

function schemaValueErrors(record) {
  const typeSchema = schemaFor(record.type);
  const sections = [...COMMON_SECTIONS, ...((typeSchema && typeSchema.sections) || [])];
  return sections.flatMap((section) => section.fields).flatMap((field) => {
    const value = getByPath(record, field.path);
    if (value === undefined || value === null) return [];
    if (["text", "textarea", "datetime", "select", "relation-one"].includes(field.control)) {
      return typeof value === "string"
        ? []
        : [`${field.label}必须为文本，已停止覆盖以防数据丢失`];
    }
    if (["number", "money"].includes(field.control)) {
      return ["string", "number"].includes(typeof value)
        ? []
        : [`${field.label}必须为数字或数字文本，已停止覆盖以防数据丢失`];
    }
    return [];
  });
}

function metadataErrors(record) {
  const errors = [];
  ["createdAt", "updatedAt"].forEach((key) => {
    if (
      record[key] !== undefined
      && (
        typeof record[key] !== "string"
        || !Number.isFinite(new Date(record[key]).getTime())
      )
    ) {
      errors.push(`${key} 必须为有效时间文本，已停止覆盖以防数据丢失`);
    }
  });
  if (
    record.deletedAt !== undefined
    && record.deletedAt !== null
    && record.deletedAt !== ""
    && (
      typeof record.deletedAt !== "string"
      || !Number.isFinite(new Date(record.deletedAt).getTime())
    )
  ) {
    errors.push("deletedAt 必须为空或有效时间文本，已停止覆盖以防数据丢失");
  }
  if (record.origin !== undefined && record.origin !== null) {
    if (!record.origin || typeof record.origin !== "object" || Array.isArray(record.origin)) {
      errors.push("原始转换记录必须为对象，已停止覆盖以防数据丢失");
    } else {
      if (record.origin.type !== "idea") errors.push("原始转换记录类型无效");
      if (record.origin.text !== undefined && typeof record.origin.text !== "string") {
        errors.push("原始闪记文本必须为文本，已停止覆盖以防数据丢失");
      }
      if (
        typeof record.origin.convertedAt !== "string"
        || !Number.isFinite(new Date(record.origin.convertedAt).getTime())
      ) {
        errors.push("原始转换时间无效");
      }
      if (
        !record.origin.originalContent
        || typeof record.origin.originalContent !== "object"
        || Array.isArray(record.origin.originalContent)
      ) {
        errors.push("原始转换内容必须为对象，已停止覆盖以防数据丢失");
      }
    }
  }
  return errors;
}

function collectionShapeErrors(record) {
  const errors = ARRAY_FIELDS.flatMap(([path, label]) => {
    const value = getByPath(record, path);
    return value !== undefined && !Array.isArray(value)
      ? [`${label}必须为数组，已停止覆盖以防数据丢失`]
      : [];
  });
  OBJECT_FIELDS.forEach(([path, label]) => {
    const value = getByPath(record, path);
    if (value !== undefined && (!value || typeof value !== "object" || Array.isArray(value))) {
      errors.push(`${label}必须为对象，已停止覆盖以防数据丢失`);
    }
  });
  OBJECT_ARRAY_FIELDS.forEach(([path, label]) => {
    const value = getByPath(record, path);
    if (Array.isArray(value) && value.some((item) => !item || typeof item !== "object" || Array.isArray(item))) {
      errors.push(`${label}中的每一项都必须为对象，已停止覆盖以防数据丢失`);
    }
  });
  STRING_ARRAY_FIELDS.forEach(([path, label]) => {
    const value = getByPath(record, path);
    if (Array.isArray(value) && value.some((item) => typeof item !== "string")) {
      errors.push(`${label}中的每一项都必须为文本，已停止覆盖以防数据丢失`);
    }
  });
  if (schemaFor(record.type)) {
    const value = record[record.type];
    if (value !== undefined && (!value || typeof value !== "object" || Array.isArray(value))) {
      errors.push(`${schemaFor(record.type).label}字段必须为对象，已停止覆盖以防数据丢失`);
    }
  }
  const trafficSamples = getByPath(record, "site.trafficSamples");
  if (Array.isArray(trafficSamples)) {
    trafficSamples.forEach((sample, index) => {
      if (!sample || typeof sample !== "object" || Array.isArray(sample)) return;
      [
        ["sampleId", "编号"],
        ["observedAt", "观察时间"],
        ["timeSlot", "观察时段"],
        ["dayType", "日期类型"],
        ["weather", "天气"],
        ["description", "描述"],
        ["audience", "主要人群"],
      ].forEach(([key, label]) => {
        if (sample[key] !== undefined && typeof sample[key] !== "string") {
          errors.push(`第 ${index + 1} 条人流样本${label}必须为文本，已停止覆盖以防数据丢失`);
        }
      });
      if (sample.counted !== undefined && typeof sample.counted !== "boolean") {
        errors.push(`第 ${index + 1} 条人流样本计数状态必须为布尔值，已停止覆盖以防数据丢失`);
      }
      ["durationMinutes", "peopleCount"].forEach((key) => {
        if (
          sample[key] !== undefined
          && !["string", "number"].includes(typeof sample[key])
        ) {
          errors.push(`第 ${index + 1} 条人流样本计数字段必须为数字或数字文本，已停止覆盖以防数据丢失`);
        }
      });
    });
  }
  return errors;
}

function validateRecord(record, options = {}) {
  const errors = [];
  if (!record || typeof record !== "object") return ["记录数据无效"];
  if (!RECORD_TYPES.some((item) => item.value === record.type)) errors.push("记录类型无效");
  if (!record.recordNo) errors.push("记录编号不能为空");
  else if (!isSafeFileToken(record.recordNo)) errors.push("记录编号含无效字符");
  if (!Number.isInteger(Number(record.schemaVersion)) || Number(record.schemaVersion) < 1) {
    errors.push("数据结构版本无效");
  }
  if (!Number.isFinite(new Date(record.observedAt).getTime())) errors.push("实际观察时间无效");
  if (record.location && typeof record.location === "object") {
    validateCoordinate(record.location.latitude, -90, 90, "纬度", errors);
    validateCoordinate(record.location.longitude, -180, 180, "经度", errors);
  }
  errors.push(
    ...collectionShapeErrors(record),
    ...schemaValueErrors(record),
    ...metadataErrors(record),
  );
  validateSchemaOptions(record, errors);
  if (record.classification) {
    const majorCategory = String(record.classification.majorCategory || "");
    const minorCategory = String(record.classification.minorCategory || "");
    if (minorCategory && !majorCategory) {
      errors.push("选择小品类前请先选择大品类");
    } else if (
      minorCategory
      && !minorCategoriesFor(majorCategory).includes(minorCategory)
    ) {
      errors.push("小品类不属于所选大品类");
    }
  }
  if (record.storeSnapshot) {
    const space = record.storeSnapshot.space || {};
    const menu = record.storeSnapshot.menu || {};
    [
      [space.areaMinSqm, "预估营业面积最小值"],
      [space.areaMaxSqm, "预估营业面积最大值"],
      [space.frontageWidthM, "门头展示面宽"],
      [space.depthM, "预估纵深"],
      [space.ceilingHeightM, "预估层高"],
      [menu.priceMin, "菜单最低价"],
      [menu.priceMax, "菜单最高价"],
      [menu.signatureDish1Price, "招牌菜一价位"],
      [menu.signatureDish2Price, "招牌菜二价位"],
      [menu.signatureDish3Price, "招牌菜三价位"],
      [menu.averageSpend, "预估客单价"],
    ].forEach(([value, label]) => validateNonNegative(value, label, errors));
    if (
      hasValue(space.areaMinSqm)
      && hasValue(space.areaMaxSqm)
      && Number(space.areaMinSqm) > Number(space.areaMaxSqm)
    ) errors.push("预估营业面积最小值不能大于最大值");
    if (
      hasValue(menu.priceMin)
      && hasValue(menu.priceMax)
      && Number(menu.priceMin) > Number(menu.priceMax)
    ) errors.push("菜单最低价不能大于最高价");
  }
  if (!options.allowEmpty && !hasMinimumContent(record)) {
    errors.push("请至少填写一段文字、添加一张照片或保留一段录音");
  }
  if (record.product && record.product.claim && !String(record.product.claimBasis || "").trim()) {
    errors.push("填写菜品判断标签时必须同时记录判断依据");
  }
  if (record.site) {
    const areaMinRaw = record.site.area && record.site.area.min;
    const areaMaxRaw = record.site.area && record.site.area.max;
    const areaMin = Number(areaMinRaw);
    const areaMax = Number(areaMaxRaw);
    validateNonNegative(areaMinRaw, "面积最小值", errors);
    validateNonNegative(areaMaxRaw, "面积最大值", errors);
    if (record.site.rent) {
      validateNonNegative(record.site.rent.monthly, "月租", errors);
      validateNonNegative(record.site.rent.transferFee, "转让费", errors);
      validateNonNegative(record.site.rent.propertyFee, "物业费", errors);
    }
    if (areaMinRaw !== "" && areaMaxRaw !== "" && Number.isFinite(areaMin) && Number.isFinite(areaMax) && areaMin > areaMax) {
      errors.push("面积最小值不能大于最大值");
    }
    const trafficSamples = Array.isArray(record.site.trafficSamples)
      ? record.site.trafficSamples
      : [];
    trafficSamples.forEach((sample, index) => {
      if (!sample || typeof sample !== "object") {
        errors.push(`第 ${index + 1} 条人流样本无效`);
        return;
      }
      if (!Number.isFinite(new Date(sample.observedAt).getTime())) {
        errors.push(`第 ${index + 1} 条人流样本的观察时间无效`);
      }
      if (!["工作日", "周末", "节假日"].includes(sample.dayType)) {
        errors.push(`第 ${index + 1} 条人流样本的日期类型无效`);
      }
      if (sample.counted) {
        if (
          !hasValue(sample.durationMinutes)
          || !Number.isFinite(Number(sample.durationMinutes))
          || !Number.isInteger(Number(sample.durationMinutes))
          || Number(sample.durationMinutes) <= 0
        ) {
          errors.push(`第 ${index + 1} 条人流样本缺少有效观察分钟数`);
        }
        if (
          !hasValue(sample.peopleCount)
          || !Number.isInteger(Number(sample.peopleCount))
          || Number(sample.peopleCount) < 0
        ) {
          errors.push(`第 ${index + 1} 条人流样本缺少有效整数人数`);
        }
      }
    });
  }
  if (record.product) validateNonNegative(record.product.price, "菜品售价", errors);
  if (record.object && record.object.price) {
    const priceMinRaw = record.object.price.min;
    const priceMaxRaw = record.object.price.max;
    const priceMin = Number(priceMinRaw);
    const priceMax = Number(priceMaxRaw);
    validateNonNegative(priceMinRaw, "器物最低价", errors);
    validateNonNegative(priceMaxRaw, "器物最高价", errors);
    if (priceMinRaw !== "" && priceMaxRaw !== "" && Number.isFinite(priceMin) && Number.isFinite(priceMax) && priceMin > priceMax) {
      errors.push("器物最低价不能大于最高价");
    }
  }
  if (Array.isArray(record.media)) errors.push(...validateMedia(record.media));
  return errors;
}

function normalizeStringArray(value) {
  const source = Array.isArray(value) ? value : String(value || "").split(/[,，\n]/);
  return [...new Set(source.map((item) => String(item || "").trim()).filter(Boolean))];
}

function normalizeRecord(record, options = {}) {
  if (!record || typeof record !== "object") throw new Error("记录数据无效");
  const shapeErrors = [
    ...collectionShapeErrors(record),
    ...schemaValueErrors(record),
    ...metadataErrors(record),
  ];
  validateSchemaOptions(record, shapeErrors);
  if (shapeErrors.length) {
    const error = new Error(shapeErrors[0]);
    error.code = "INVALID_RECORD_SHAPE";
    error.validationErrors = shapeErrors;
    throw error;
  }
  const incomingVersion = record.schemaVersion === undefined
    ? 1
    : Number(record.schemaVersion);
  if (!Number.isInteger(incomingVersion) || incomingVersion < 1) {
    const error = new Error("记录结构版本无效，已停止覆盖以防数据丢失");
    error.code = "SCHEMA_VERSION_INVALID";
    throw error;
  }
  if (incomingVersion > SCHEMA_VERSION) {
    const error = new Error(`记录结构版本 ${incomingVersion} 高于当前支持的 ${SCHEMA_VERSION}，已停止覆盖以防数据丢失`);
    error.code = "SCHEMA_VERSION_UNSUPPORTED";
    throw error;
  }
  const normalized = createEmptyRecord(record.type, {
    now: record.createdAt || options.now,
    recordNo: record.recordNo,
    record,
  });
  normalized.title = String(normalized.title || "").trim() || deriveTitle(normalized);
  normalized.questions = normalizeStringArray(normalized.questions);
  normalized.tags = normalizeStringArray(normalized.tags);
  normalized.relatedRecordIds = normalizeStringArray(normalized.relatedRecordIds)
    .filter((recordNo) => recordNo !== normalized.recordNo);
  if (!String(normalized.classification.storeName || "").trim()) {
    normalized.classification.storeName = String(
      (normalized.mode && normalized.mode.storeName)
      || "",
    ).trim();
  }
  if (!String(normalized.classification.venueType || "").trim() && normalized.site) {
    normalized.classification.venueType = venueTypeFromProperty(normalized.site.propertyType);
  }
  if (normalized.site) {
    const address = String(normalized.location.address || normalized.site.address || "");
    normalized.location.address = address;
    normalized.site.address = address;
    normalized.site.trafficSamples = normalized.site.trafficSamples.map((sample, index) => ({
      ...sample,
      sampleId: sample.sampleId || `${normalized.recordNo}-TRAFFIC-${String(index + 1).padStart(2, "0")}`,
    }));
  }
  normalized.updatedAt = iso(options.now || Date.now());
  normalized.schemaVersion = SCHEMA_VERSION;
  return normalized;
}

function createMedia(kind, source = {}, now = new Date()) {
  const timestamp = iso(now);
  const suffix = Math.random().toString(36).slice(2, 8);
  const media = {
    mediaId: source.mediaId || `MED-${Date.now()}-${suffix}`,
    kind,
    fileID: source.fileID || "",
    localPath: source.localPath || "",
    thumbnailFileID: source.thumbnailFileID || "",
    localThumbnailPath: source.localThumbnailPath || "",
    caption: source.caption || "",
    transcript: source.transcript || "",
    transcriptStatus: kind === "audio" ? source.transcriptStatus || "pending" : "",
    duration: Number(source.duration || 0),
    saveStatus: source.saveStatus || "saved",
    createdAt: source.createdAt || timestamp,
  };
  return media;
}

function convertIdeaRecord(record, targetType, now = new Date()) {
  if (!record || record.type !== "idea") throw new Error("只有灵感闪记可以转换类型");
  if (!schemaFor(targetType) || targetType === "idea") throw new Error("目标类型无效");
  const original = clone(record);
  const converted = createEmptyRecord(targetType, {
    now: original.createdAt,
    recordNo: original.recordNo,
  });
  converted.title = original.title;
  converted.status = original.status;
  converted.observedAt = original.observedAt;
  converted.classification = clone(original.classification || converted.classification);
  converted.location = clone(original.location);
  converted.sourceType = original.sourceType;
  converted.facts = original.facts || (original.idea && original.idea.text) || "";
  converted.judgement = original.judgement;
  converted.questions = clone(original.questions);
  converted.confidence = original.confidence;
  converted.tags = normalizeStringArray([...(original.tags || []), ...((original.idea && original.idea.temporaryTags) || [])]);
  converted.media = clone(original.media);
  converted.relatedRecordIds = clone(original.relatedRecordIds);
  converted.createdAt = original.createdAt;
  converted.updatedAt = iso(now);
  converted.origin = {
    type: "idea",
    text: original.idea && original.idea.text,
    originalContent: original,
    convertedAt: iso(now),
  };
  return converted;
}

function switchRecordType(record, targetType) {
  if (!record || !schemaFor(targetType)) throw new Error("目标类型无效");
  const next = createEmptyRecord(targetType, {
    recordNo: record.recordNo,
    now: record.createdAt,
  });
  COMMON_RECORD_KEYS.forEach((key) => {
    if (record[key] !== undefined) next[key] = clone(record[key]);
  });
  return next;
}

module.exports = {
  SCHEMA_VERSION,
  generateRecordNo,
  createEmptyRecord,
  deriveTitle,
  hasMinimumContent,
  validateRecord,
  normalizeRecord,
  normalizeStringArray,
  createMedia,
  convertIdeaRecord,
  switchRecordType,
};
