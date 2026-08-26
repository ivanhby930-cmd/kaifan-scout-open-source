const { createMedia } = require("../domain/record");
const env = require("../env");
const { wxPromise } = require("../utils/wx-promises");
const { assertSafeFileToken } = require("../utils/file-token");

const MAX_IMAGES = 9;

function imageCount(media) {
  return (media || []).filter((item) => item.kind === "image").length;
}

function safeExtension(filePath) {
  const match = String(filePath || "").match(/\.([a-zA-Z0-9]{1,8})(?:\?|$)/);
  return match ? match[1].toLowerCase() : "jpg";
}

function displayPath(media, thumbnail = false) {
  if (!media) return "";
  return thumbnail
    ? media.localThumbnailPath || media.thumbnailFileID || media.localPath || media.fileID || ""
    : media.localPath || media.fileID || "";
}

function uploadFile(cloudPath, filePath) {
  if (env.DEMO_MODE) {
    return Promise.reject(new Error("本地模式禁止上传云存储"));
  }
  if (!wx.cloud || typeof wx.cloud.uploadFile !== "function") {
    return Promise.reject(new Error("当前微信环境不支持云存储"));
  }
  return wx.cloud.uploadFile({ cloudPath, filePath });
}

async function uploadRecordMedia(record) {
  const next = JSON.parse(JSON.stringify(record));
  for (const media of next.media || []) {
    if (!media || String(media.localPath || "").startsWith("sample://")) continue;
    if (!media.fileID) {
      if (!media.localPath) throw new Error("媒体缺少可上传的原文件");
      const extension = safeExtension(media.localPath);
      const result = await uploadFile(
        `kfcd/records/${assertSafeFileToken(next.recordNo, "记录编号")}/${assertSafeFileToken(media.mediaId, "媒体编号")}.${extension}`,
        media.localPath,
      );
      media.fileID = result.fileID;
    }
    if (media.kind === "image" && media.localThumbnailPath && !media.thumbnailFileID) {
      const extension = safeExtension(media.localThumbnailPath);
      const result = await uploadFile(
        `kfcd/records/${assertSafeFileToken(next.recordNo, "记录编号")}/${assertSafeFileToken(media.mediaId, "媒体编号")}-thumb.${extension}`,
        media.localThumbnailPath,
      );
      media.thumbnailFileID = result.fileID;
    }
    media.saveStatus = "saved";
  }
  return next;
}

async function downloadCloudFile(fileID) {
  if (env.DEMO_MODE) throw new Error("本地模式禁止下载云存储");
  if (!fileID || !wx.cloud || typeof wx.cloud.downloadFile !== "function") {
    throw new Error("云端原文件暂不可读取");
  }
  const result = await wx.cloud.downloadFile({ fileID });
  return result.tempFilePath;
}

function saveTempFile(tempFilePath, mediaId) {
  if (typeof wx === "undefined" || !wx.getFileSystemManager || !wx.env) {
    return Promise.resolve(tempFilePath);
  }
  const fs = wx.getFileSystemManager();
  const target = `${wx.env.USER_DATA_PATH}/${assertSafeFileToken(mediaId, "媒体编号")}.${safeExtension(tempFilePath)}`;
  return new Promise((resolve, reject) => {
    fs.saveFile({
      tempFilePath,
      filePath: target,
      success: (result) => resolve(result.savedFilePath || target),
      fail: reject,
    });
  });
}

async function createThumbnail(localPath, mediaId) {
  if (typeof wx === "undefined" || typeof wx.compressImage !== "function") return "";
  const result = await wxPromise("compressImage", {
    src: localPath,
    quality: 35,
    compressedWidth: 480,
  });
  return saveTempFile(result.tempFilePath, `${mediaId}-thumb`);
}

async function chooseImages(existingMedia = [], sourceType = ["camera", "album"]) {
  const remaining = MAX_IMAGES - imageCount(existingMedia);
  if (remaining <= 0) {
    const error = new Error("单条记录最多保存 9 张图片");
    error.code = "IMAGE_LIMIT";
    throw error;
  }
  const result = await wxPromise("chooseMedia", {
    count: remaining,
    mediaType: ["image"],
    sourceType,
    sizeType: ["original"],
  });
  const additions = [];
  for (const file of result.tempFiles || []) {
    const pending = createMedia("image", {
      localPath: file.tempFilePath,
      saveStatus: "saving",
    });
    try {
      pending.localPath = await saveTempFile(file.tempFilePath, pending.mediaId);
      try {
        pending.localThumbnailPath = await createThumbnail(pending.localPath, pending.mediaId);
      } catch (_thumbnailError) {
        pending.localThumbnailPath = "";
      }
      pending.saveStatus = "saved";
    } catch (_error) {
      pending.saveStatus = "failed";
    }
    additions.push(pending);
  }
  return additions;
}

function reorderMedia(media, fromIndex, toIndex) {
  const next = [...(media || [])];
  const from = Number(fromIndex);
  const to = Number(toIndex);
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < 0 || from >= next.length || to >= next.length) {
    return next;
  }
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

function removeMedia(media, mediaId) {
  return (media || []).filter((item) => item.mediaId !== mediaId);
}

function previewImages(media, mediaId) {
  const selected = (media || []).find((item) => item && item.mediaId === mediaId);
  const selectedPath = displayPath(selected);
  if (
    !selected
    || selected.kind !== "image"
    || !selectedPath
    || String(selectedPath).startsWith("sample://")
  ) {
    return Promise.reject(new Error("这张示例图片没有真实文件"));
  }
  const urls = (media || [])
    .filter((item) => item.kind === "image")
    .map((item) => displayPath(item))
    .filter((item) => item && !item.startsWith("sample://"));
  return wxPromise("previewImage", { urls, current: selectedPath });
}

function cleanupUnreferenced(paths, referencedPaths = new Set()) {
  if (typeof wx === "undefined" || !wx.getFileSystemManager || !wx.env) return [];
  const prefix = `${wx.env.USER_DATA_PATH}/`;
  const fs = wx.getFileSystemManager();
  return [...new Set(paths || [])].filter((filePath) => {
    const value = String(filePath || "");
    const relative = value.startsWith(prefix) ? value.slice(prefix.length) : "";
    if (
      !relative
      || relative.split(/[\\/]/).some((segment) => segment === "." || segment === "..")
      || referencedPaths.has(filePath)
    ) return false;
    try {
      fs.unlinkSync(value);
      return true;
    } catch (_error) {
      return false;
    }
  });
}

module.exports = {
  MAX_IMAGES,
  imageCount,
  chooseImages,
  reorderMedia,
  removeMedia,
  previewImages,
  saveTempFile,
  createThumbnail,
  displayPath,
  uploadRecordMedia,
  downloadCloudFile,
  cleanupUnreferenced,
};
