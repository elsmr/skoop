// Failures are values here: return err(...) or wrap in attempt(...) instead.
// User-facing prose lives in packages/web/messages; JSX carries none of its own.
// Two words separated by a space, or one lowercase word, is prose; single tokens
// (product names, "CC", "vlc://{url}") and anything in <code>/<kbd>/<option> are not.
const PROSE = /[A-Za-z]{2,}\s+[A-Za-z]{2,}|^\s*[a-z]{3,}\s*$/;
const TEXT_ATTRS = new Set(["aria-label", "placeholder", "title", "label", "hint", "heading", "description", "alt"]);
const VERBATIM = new Set(["code", "kbd", "option", "pre"]);

const tag = (node) =>
  node?.type === "JSXElement" && node.openingElement.name.type === "JSXIdentifier"
    ? node.openingElement.name.name
    : undefined;

export default {
  meta: { name: "skoop" },
  rules: {
    "no-throw": {
      create: (context) => ({
        ThrowStatement: (node) => context.report({ node, message: "return err(...) instead of throwing" }),
      }),
    },
    "no-jsx-literals": {
      create: (context) => ({
        JSXText: (node) => {
          if (VERBATIM.has(tag(node.parent))) return;
          if (PROSE.test(node.value)) context.report({ node, message: "text in JSX goes through messages/en.json" });
        },
        JSXAttribute: (node) => {
          const name = node.name.type === "JSXIdentifier" ? node.name.name : undefined;
          if (!name || !TEXT_ATTRS.has(name)) return;
          if (node.value?.type === "Literal" && typeof node.value.value === "string" && PROSE.test(node.value.value))
            context.report({ node: node.value, message: `${name} text goes through messages/en.json` });
        },
      }),
    },
  },
};
