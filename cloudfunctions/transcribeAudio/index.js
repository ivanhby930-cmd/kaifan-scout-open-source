const cloud = require("wx-server-sdk");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

function safeFailure(code, message) {
  return { ok: false, code, message };
}

function documentData(result) {
  if (!result || !result.data) return null;
  return Array.isArray(result.data) ? result.data[0] || null : result.data;
}

async function assertOwner(db, openid) {
  const result = await db.collection("appOwners").doc("primary").get();
  const owner = documentData(result);
  if (!owner || owner._openid !== openid) {
    const error = new Error("仅档案所有者可调用语音转写");
    error.code = "OWNER_ONLY";
    throw error;
  }
}

exports.main = async (event = {}) => {
  const { OPENID } = cloud.getWXContext();
  if (!OPENID) return safeFailure("UNAUTHENTICATED", "无法确认当前微信身份");
  const recordNo = String(event.recordNo || "").trim();
  const mediaId = String(event.mediaId || "").trim();
  if (!recordNo || !mediaId) return safeFailure("INVALID_INPUT", "缺少记录或音频编号");

  try {
    const db = cloud.database();
    await assertOwner(db, OPENID);
    const result = await db.collection("records").where({
      _openid: OPENID,
      recordNo,
      deletedAt: null,
    }).limit(1).get();
    const record = result.data && result.data[0];
    if (!record) return safeFailure("NOT_FOUND", "没有找到可转写的记录");
    const media = (Array.isArray(record.media) ? record.media : [])
      .find((item) => item && item.mediaId === mediaId && item.kind === "audio");
    if (!media || !media.fileID) return safeFailure("AUDIO_NOT_FOUND", "没有找到可转写的原音频");

    if (!process.env.TRANSCRIBE_API_URL || !process.env.TRANSCRIBE_API_TOKEN) {
      return safeFailure("PROVIDER_NOT_CONFIGURED", "语音服务尚未配置，可先人工补录");
    }

    // ponytail: provider contract is intentionally deferred until a service is selected;
    // keeping the audio ownership check here prevents a future adapter from trusting client identity.
    return safeFailure("PROVIDER_ADAPTER_REQUIRED", "语音服务适配器尚未完成联调");
  } catch (error) {
    return safeFailure(
      error.code === "OWNER_ONLY" ? error.code : "TRANSCRIBE_FAILED",
      error.code === "OWNER_ONLY" ? error.message : "语音转写失败",
    );
  }
};
