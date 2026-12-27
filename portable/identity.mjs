// Only trust a corporate gateway which overwrites these headers and blocks direct access.
export function identity(headers) {
  if (process.env.SHIXU_AUTH === "proxy") {
    const id = headers["x-employee-id"];
    if (!id || typeof id !== "string" || id.length > 160) return null;
    return {
      id,
      name: decodeURIComponent(headers["x-employee-name"] || id).slice(0, 120),
    };
  }
  // Independent installations use the session adapter in access.mjs.
  return null;
}
