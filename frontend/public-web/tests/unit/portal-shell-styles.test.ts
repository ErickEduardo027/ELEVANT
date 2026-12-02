import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * CN-59: jsdom applies no CSS module, so these checks read PortalShell.module.css as text. The computed result
 * (group gap, focus ring) is measured in a browser by tests/e2e/portal.spec.ts.
 */
const css = readFileSync(resolve(__dirname, "../../src/components/portal/PortalShell.module.css"), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "");

interface Block { selector: string; body: string; media: string | null }

function blocks(text: string, media: string | null = null): Block[] {
  const found: Block[] = [];
  let depth = 0;
  let start = 0;
  let selector = "";
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === "{") {
      if (depth === 0) { selector = text.slice(start, index).trim(); start = index + 1; }
      depth += 1;
    } else if (text[index] === "}") {
      depth -= 1;
      if (depth !== 0) continue;
      const body = text.slice(start, index);
      if (selector.startsWith("@media")) found.push(...blocks(body, selector));
      else found.push({ selector, body, media });
      start = index + 1;
    }
  }
  return found;
}

const rules = blocks(css);
const declarations = (body: string) => body.split(";").map(item => item.trim().replace(/\s+/g, " ")).filter(Boolean);

describe("PortalShell styles (CN-59)", () => {
  it("keeps the navigation groups together at the top of the sidebar", () => {
    const navigation = rules.find(rule => rule.selector === ".navigation" && rule.media === null);
    expect(navigation && declarations(navigation.body)).toContain("align-content: start");
  });

  it("paints the hover of a menu link only on devices with a real pointer", () => {
    const hovers = rules.filter(rule => rule.selector.split(",").some(part => part.trim() === ".navigationLink:hover"));
    expect(hovers.length).toBeGreaterThan(0);
    for (const rule of hovers) expect(rule.media).toBe("@media (hover: hover)");
  });

  it("hides the ring of the content only for the focus set after navigating, never for a keyboard focus", () => {
    const content = rules.filter(rule => /\.content(?![\w-])[^,]*:focus/.test(rule.selector));
    for (const rule of content) {
      if (declarations(rule.body).some(item => /^outline: (none|0)$/.test(item))) {
        expect(rule.selector).toContain(":not(:focus-visible)");
      }
    }
  });
});
