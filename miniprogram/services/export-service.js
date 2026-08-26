const { buildExport, mediaManifest } = require("../domain/export-builder");
const { buildZip, crc32, utf8 } = require("./zip-store");
const { wxPromise } = require("../utils/wx-promises");
const { EXPORT_MEDIA_LIMIT_BYTES } = require("../config");

function safeTimestamp(now) {
  return new Date(now).toISOString().replace(/[:.]/g, "-");
}

function ensureDirectory(fs, path) {
  return new Promise((resolve, reject) => {
    fs.mkdir({
      dirPath: path,
      recursive: true,
      success: resolve,
      fail: (error) => {
        if (/already exists|file exists/i.test(String(error && error.errMsg))) resolve();
        else reject(error);
      },
    });
  });
}

function write(fs, filePath, data, encoding) {
  const fileData = ArrayBuffer.isView(data)
    ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
    : data;
  return new Promise((resolve, reject) => {
    fs.writeFile({
      filePath,
      data: fileData,
      encoding,
      success: resolve,
      fail: reject,
    });
  });
}

function readBinary(fs, filePath) {
  return new Promise((resolve, reject) => {
    fs.readFile({
      filePath,
      success: (result) => resolve(new Uint8Array(result.data)),
      fail: reject,
    });
  });
}

function fileSize(fs, filePath) {
  if (typeof fs.stat !== "function") return Promise.resolve(null);
  return new Promise((resolve) => {
    fs.stat({
      path: filePath,
      success: (result) => resolve(Number(result.stats && result.stats.size || 0)),
      fail: () => resolve(null),
    });
  });
}

async function collectMedia(fs, manifest, packageType, mediaMode) {
  const binaries = {};
  let includedBytes = 0;
  let missingCount = 0;
  for (const item of manifest) {
    const selectedPath = packageType === "full_backup"
      ? item.localPath
      : item.selectedLocalPath;
    const expectsOriginal = packageType === "full_backup" || mediaMode === "all";
    const expectsThumbnail = packageType !== "full_backup"
      && mediaMode === "thumbnails"
      && item.kind === "image";
    if (!selectedPath || String(selectedPath).startsWith("sample://")) {
      if (expectsOriginal) {
        item.inclusionStatus = !selectedPath && item.fileID
          ? "cloud_download_required"
          : "missing_local_file";
        missingCount += 1;
      } else if (expectsThumbnail) {
        item.inclusionStatus = "thumbnail_unavailable";
        missingCount += 1;
      } else {
        item.inclusionStatus = "manifest_only";
      }
      continue;
    }
    if (mediaMode === "thumbnails" && item.kind === "audio" && packageType !== "full_backup") {
      item.inclusionStatus = "manifest_only";
      continue;
    }
    try {
      const size = await fileSize(fs, selectedPath);
      if (size !== null && includedBytes + size > EXPORT_MEDIA_LIMIT_BYTES) {
        throw mediaLimitError(packageType);
      }
      const bytes = await readBinary(fs, selectedPath);
      if (includedBytes + bytes.length > EXPORT_MEDIA_LIMIT_BYTES) {
        throw mediaLimitError(packageType);
      }
      item.inclusionStatus = "included";
      item.checksum = crc32(bytes).toString(16).padStart(8, "0");
      binaries[`media/${item.fileName}`] = bytes;
      includedBytes += bytes.length;
    } catch (error) {
      if (["EXPORT_MEDIA_TOO_LARGE", "FULL_BACKUP_REQUIRES_CLOUD"].includes(error.code)) throw error;
      item.inclusionStatus = "read_failed";
      missingCount += 1;
    }
  }
  return { binaries, includedBytes, missingCount };
}

function mediaLimitError(packageType) {
  if (packageType === "full_backup") {
    const error = new Error("完整备份媒体超过本机 32 MB 安全上限；本地不会省略原媒体或伪装完整。请先使用 AI 轻量包分批导出，正式 CloudBase 接入后再生成云端完整备份");
    error.code = "FULL_BACKUP_REQUIRES_CLOUD";
    return error;
  }
  const error = new Error("本次媒体超过 32 MB 本地打包上限，请缩小筛选范围或改用仅文字/缩略图");
  error.code = "EXPORT_MEDIA_TOO_LARGE";
  return error;
}

function buildChecksumManifest(files) {
  return `${JSON.stringify({
    algorithm: "CRC32",
    excluded: ["checksums.json"],
    files: Object.keys(files).sort().map((relativePath) => {
      const value = files[relativePath];
      const bytes = value instanceof Uint8Array ? value : utf8(value);
      return {
        relativePath,
        byteLength: bytes.length,
        checksum: crc32(bytes).toString(16).padStart(8, "0"),
      };
    }),
  }, null, 2)}\n`;
}

async function estimateMediaBytes(records, packageType, mediaMode) {
  const effectiveMode = packageType === "full_backup" ? "all" : mediaMode;
  if (effectiveMode === "text") return { bytes: 0, unknownCount: 0 };
  const media = mediaManifest(records || [], { mediaMode: effectiveMode });
  if (typeof wx === "undefined" || !wx.getFileSystemManager) {
    return { bytes: 0, unknownCount: media.length };
  }
  const fs = wx.getFileSystemManager();
  let bytes = 0;
  let unknownCount = 0;
  for (const item of media) {
    if (effectiveMode === "thumbnails" && item.kind === "audio") continue;
    const filePath = effectiveMode === "thumbnails"
      ? item.selectedLocalPath
      : item.localPath;
    if (!filePath || String(filePath).startsWith("sample://")) {
      unknownCount += 1;
      continue;
    }
    const size = await fileSize(fs, filePath);
    if (size === null) unknownCount += 1;
    else bytes += size;
  }
  return { bytes, unknownCount };
}

async function writeExportPackage(records, filters = {}, options = {}, now = new Date()) {
  if (typeof wx === "undefined" || !wx.getFileSystemManager || !wx.env) {
    const error = new Error("当前环境不支持写入小程序用户文件");
    error.code = "WX_API_UNAVAILABLE";
    throw error;
  }
  const fs = wx.getFileSystemManager();
  const packageType = options.packageType || "ai_light";
  const mediaMode = packageType === "full_backup" ? "all" : options.mediaMode || "text";
  const extraData = {
    storeProfiles: options.storeProfiles || [],
    businessEstimates: options.businessEstimates || [],
  };
  const initial = buildExport(records, filters, now, {
    packageType,
    mediaMode,
    ...extraData,
  });
  const manifest = JSON.parse(initial["media-manifest.json"]);
  const media = await collectMedia(fs, manifest, packageType, mediaMode);
  const files = buildExport(records, filters, now, {
    packageType,
    mediaMode,
    manifest,
    ...extraData,
  });
  if (packageType === "full_backup") {
    files["checksums.json"] = buildChecksumManifest({ ...files, ...media.binaries });
  }
  const name = `kaifan-export-${safeTimestamp(now)}`;
  const directory = `${wx.env.USER_DATA_PATH}/${name}`;
  const zipPath = `${wx.env.USER_DATA_PATH}/${name}.zip`;
  try {
    await ensureDirectory(fs, directory);
    for (const filename of Object.keys(files)) {
      await write(fs, `${directory}/${filename}`, files[filename], "utf8");
    }
    const mediaPaths = Object.keys(media.binaries);
    if (mediaPaths.length) {
      await ensureDirectory(fs, `${directory}/media`);
      for (const relativePath of mediaPaths) {
        await write(fs, `${directory}/${relativePath}`, media.binaries[relativePath]);
      }
    }
    const zip = buildZip({ ...files, ...media.binaries }, now);
    const buffer = zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength);
    await write(fs, zipPath, buffer);
    return {
      directory,
      zipPath,
      files: Object.keys(files).map((filename) => `${directory}/${filename}`),
      recordCount: records.length,
      mediaCount: JSON.parse(files["media-manifest.json"]).length,
      includedMediaCount: mediaPaths.length,
      includedBytes: media.includedBytes,
      missingMediaCount: media.missingCount,
      packageType,
      mediaMode,
    };
  } catch (error) {
    await removeExportPackage({ directory, zipPath });
    throw error;
  }
}

async function shareExport(zipPath) {
  if (typeof wx === "undefined" || typeof wx.shareFileMessage !== "function") {
    const error = new Error("当前微信环境不支持文件分享，请在真机或新版微信中重试");
    error.code = "BLOCKED_EXTERNAL";
    throw error;
  }
  return wxPromise("shareFileMessage", { filePath: zipPath, fileName: zipPath.split("/").pop() });
}

async function removeExportPackage(result) {
  if (typeof wx === "undefined" || !wx.getFileSystemManager || !wx.env || !result) return false;
  const root = String(wx.env.USER_DATA_PATH || "").replace(/\/+$/, "");
  const directory = String(result.directory || "");
  const zipPath = String(result.zipPath || "");
  const prefix = `${root}/`;
  const name = directory.startsWith(prefix) ? directory.slice(prefix.length) : "";
  const safeName = /^kaifan-export-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/.test(name);
  if (!root || !safeName || directory !== `${root}/${name}` || zipPath !== `${directory}.zip`) {
    return false;
  }
  const fs = wx.getFileSystemManager();
  const remove = (method, options) => new Promise((resolve) => {
    if (typeof fs[method] !== "function") {
      resolve();
      return;
    }
    fs[method]({ ...options, success: resolve, fail: resolve });
  });
  if (result.directory) {
    await remove("rmdir", { dirPath: result.directory, recursive: true });
  }
  if (result.zipPath) {
    await remove("unlink", { filePath: result.zipPath });
  }
  return true;
}

module.exports = {
  estimateMediaBytes,
  writeExportPackage,
  shareExport,
  removeExportPackage,
};
