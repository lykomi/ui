import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { FormDialog } from "./form-dialog.tsx";
import { MermaidFullscreen } from "./mermaid-fullscreen.tsx";

// jsdom has no layout, so these tests pin the structural contract that keeps a
// long dialog inside the viewport: a bounded frame, a scrolling body between a
// fixed title and fixed actions. The browser behavior itself is verified by
// hand at desktop and narrow widths.
describe("FormDialog", () => {
  let container: HTMLDivElement;
  let root: Root;
  let originalActEnvironment: boolean | undefined;
  let originalMatchMedia: typeof window.matchMedia | undefined;

  beforeEach(() => {
    originalActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
    originalMatchMedia = window.matchMedia;
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    (globalThis as typeof globalThis & { React?: typeof React }).React = React;
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value:
        originalMatchMedia ||
        ((query: string) =>
          ({
            matches: false,
            media: query,
            onchange: null,
            addListener: () => {},
            removeListener: () => {},
            addEventListener: () => {},
            removeEventListener: () => {},
            dispatchEvent: () => false,
          }) as MediaQueryList),
    });
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    container.remove();
    document.body.innerHTML = "";
    globalThis.IS_REACT_ACT_ENVIRONMENT = originalActEnvironment;
    Reflect.deleteProperty(globalThis, "React");
    if (originalMatchMedia) {
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        writable: true,
        value: originalMatchMedia,
      });
    } else {
      Reflect.deleteProperty(window, "matchMedia");
    }
  });

  function render(element: React.ReactElement) {
    act(() => {
      root = createRoot(container);
      root.render(element);
    });
    const content = document.querySelector<HTMLElement>('[role="dialog"]');
    const body = document.querySelector<HTMLElement>('[data-slot="form-dialog-body"]');
    return { content, body };
  }

  const rows = Array.from({ length: 200 }, (_, index) => <p key={index}>Person {index}</p>);

  it("bounds the frame by the viewport and scrolls only the body", () => {
    const { content, body } = render(
      <FormDialog
        open
        onOpenChange={() => {}}
        title="Review access"
        footer={<button type="button">Apply</button>}
      >
        {rows}
      </FormDialog>,
    );

    const contentClasses = content?.className.split(/\s+/) ?? [];
    expect(contentClasses).toContain("max-h-[calc(100dvh-2rem)]");
    expect(contentClasses).toContain("overflow-hidden");
    expect(contentClasses).not.toContain("overflow-y-auto");
    expect(contentClasses).toContain("grid-rows-[auto_minmax(0,1fr)_auto]");

    const bodyClasses = body?.className.split(/\s+/) ?? [];
    expect(bodyClasses).toEqual(expect.arrayContaining(["min-h-0", "overflow-y-auto"]));
    // Controls at the body's edge keep their outer pixels: a gutter inside
    // the scroll box, cancelled outside so alignment does not move.
    expect(bodyClasses).toEqual(expect.arrayContaining(["p-1", "-m-1"]));

    // Title, body and actions are the three rows, in that order.
    const heading = content?.querySelector("h2");
    const action = content?.querySelector("button[type='button']:not([aria-label='Close'])");
    expect(heading?.textContent).toBe("Review access");
    expect(body?.contains(heading ?? null)).toBe(false);
    expect(body?.contains(action ?? null)).toBe(false);
  });

  it("uses two rows when there are no actions", () => {
    const { content } = render(
      <FormDialog open onOpenChange={() => {}} title="Details">
        {rows}
      </FormDialog>,
    );

    const contentClasses = content?.className.split(/\s+/) ?? [];
    expect(contentClasses).toContain("grid-rows-[auto_minmax(0,1fr)]");
    expect(contentClasses).not.toContain("grid-rows-[auto_minmax(0,1fr)_auto]");
  });

  it("leaves a fullscreen dialog at the full viewport height", () => {
    render(
      <MermaidFullscreen title="Diagram" disabled={false}>
        <p>Diagram</p>
      </MermaidFullscreen>,
    );
    act(() => {
      document.querySelector<HTMLButtonElement>('[aria-label="Open diagram fullscreen"]')?.click();
    });

    const classes = document.querySelector('[role="dialog"]')?.className.split(/\s+/) ?? [];
    expect(classes).toEqual(expect.arrayContaining(["h-dvh", "max-h-dvh"]));
    expect(classes).not.toContain("max-h-[calc(100dvh-2rem)]");
  });

  it("lets a caller take over the body's scrolling", () => {
    const { body } = render(
      <FormDialog open onOpenChange={() => {}} title="Editor" bodyClassName="p-0 overflow-hidden">
        {rows}
      </FormDialog>,
    );

    const bodyClasses = body?.className.split(/\s+/) ?? [];
    expect(bodyClasses).toContain("overflow-hidden");
    expect(bodyClasses).not.toContain("overflow-y-auto");
  });
});
