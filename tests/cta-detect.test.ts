import { describe, expect, it } from "vitest";
import { extractBlocks } from "@/lib/workflow/blocks";
import { detectCtas } from "@/lib/workflow/capture";

describe("CTA detection", () => {
  it("skips menu toggles, prefers linked duplicates, puts in-page CTAs first", () => {
    const html = `<html><body>
      <header><nav>
        <button aria-haspopup="true" aria-expanded="false">Products</button>
        <a href="/login">Log In</a>
        <button>Contact Us</button>
      </nav></header>
      <section><h1>Automate lead qualification</h1>
        <button class="btn">Build an agent</button>
        <a class="btn" href="https://app.example/home">Build an agent</a>
        <a class="btn" href="/contact-us">Contact us</a>
      </section></body></html>`;
    const ctas = detectCtas(extractBlocks(html).blocks);
    expect(ctas.map((c) => c.text)).not.toContain("Products");
    expect(ctas[0]).toMatchObject({ text: "Build an agent", href: "https://app.example/home" });
    expect(ctas.find((c) => /contact/i.test(c.text))?.href).toBe("/contact-us");
  });
});
