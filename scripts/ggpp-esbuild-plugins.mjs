import { readFileSync } from "node:fs";

/** CSS-as-text loader for GG++ plugins under sites/gemini. */
export function ggppPlugins() {
  return [
    {
      name: "ggpp-css-text",
      setup(b) {
        b.onLoad({ filter: /\.css$/ }, (args) => {
          const css = readFileSync(args.path, "utf8");
          return { contents: `export default ${JSON.stringify(css)};`, loader: "js" };
        });
      },
    },
  ];
}
