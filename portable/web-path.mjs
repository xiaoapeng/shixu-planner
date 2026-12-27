// Isolate validation builds from the running desktop and mobile entry points.
const stage = process.env.SHIXU_STAGE;
if (stage && !/^(1|0|[a-z][a-z0-9-]{0,30})$/.test(stage))
  throw Error("Invalid SHIXU_STAGE");
export const webPath =
  !stage || stage === "0"
    ? "web/"
    : "../work/" + (stage === "1" ? "planning" : stage) + "-web/";
