// Failures are values here: return err(...) or wrap in attempt(...) instead.
export default {
  meta: { name: "skoop" },
  rules: {
    "no-throw": {
      create: (context) => ({
        ThrowStatement: (node) => context.report({ node, message: "return err(...) instead of throwing" }),
      }),
    },
  },
};
