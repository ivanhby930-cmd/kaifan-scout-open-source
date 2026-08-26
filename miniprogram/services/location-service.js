const { wxPromise, friendlyError } = require("../utils/wx-promises");

async function chooseLocation(current = {}) {
  try {
    const latitude = current.latitude === "" || current.latitude == null
      ? undefined
      : Number(current.latitude);
    const longitude = current.longitude === "" || current.longitude == null
      ? undefined
      : Number(current.longitude);
    const result = await wxPromise("chooseLocation", {
      latitude: Number.isFinite(latitude) ? latitude : undefined,
      longitude: Number.isFinite(longitude) ? longitude : undefined,
    });
    return {
      name: result.name || current.name || "",
      address: result.address || current.address || "",
      latitude: result.latitude === undefined ? current.latitude || "" : String(result.latitude),
      longitude: result.longitude === undefined ? current.longitude || "" : String(result.longitude),
    };
  } catch (error) {
    const wrapped = new Error(friendlyError(error, "定位失败，原有地点已保留"));
    wrapped.code = /cancel/i.test(String(error && error.errMsg)) ? "LOCATION_CANCELLED" : "LOCATION_UNAVAILABLE";
    wrapped.cause = error;
    throw wrapped;
  }
}

async function currentCoordinates() {
  try {
    const result = await wxPromise("getLocation", { type: "gcj02", isHighAccuracy: true });
    return {
      latitude: String(result.latitude),
      longitude: String(result.longitude),
    };
  } catch (error) {
    const wrapped = new Error(friendlyError(error, "无法取得当前位置，可继续手工填写"));
    wrapped.code = "LOCATION_UNAVAILABLE";
    wrapped.cause = error;
    throw wrapped;
  }
}

module.exports = {
  chooseLocation,
  currentCoordinates,
};
