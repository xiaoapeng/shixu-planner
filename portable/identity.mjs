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
  if (process.env.SHIXU_AUTH && process.env.SHIXU_AUTH !== "local") return null;
  return { id: "standalone-owner", name: "本地用户" };
}
