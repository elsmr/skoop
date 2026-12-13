// One literal path per target: `bun build --compile` folds process.platform and
// process.arch for the target it builds and embeds only that target's addon,
// which `bun run build:rqbit` must have produced.
module.exports =
  process.platform === "darwin" && process.arch === "arm64"
    ? require("./rqbit.darwin-arm64.node")
    : process.platform === "darwin" && process.arch === "x64"
      ? require("./rqbit.darwin-x64.node")
      : process.platform === "linux" && process.arch === "x64"
        ? require("./rqbit.linux-x64-gnu.node")
        : process.platform === "linux" && process.arch === "arm64"
          ? require("./rqbit.linux-arm64-gnu.node")
          : process.platform === "win32" && process.arch === "x64"
            ? require("./rqbit.win32-x64.node")
            : require(`./rqbit.${process.platform}-${process.arch}.node`);
