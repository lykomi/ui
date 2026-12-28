# Form preset verification

Use [the form example](../examples/form-ux/main.tsx) to exercise View, Edit,
Save, Cancel and simulated read-only access. The consuming app enforces
permissions. At 1200 px in light mode and 390 px in dark mode, compare all
three field rectangles before and after switching modes. Verify that long
text remains visible and zero and false values survive the transition.

Check that Edit focuses the first control, Save and Cancel return focus to
Edit, and Escape discards the draft. Inspect both required controls and the
help and error associations. Run `pnpm test` and `pnpm pack:check`.

![Themed reading form](assets/form-ux/view.png)

![Editing the same field slots](assets/form-ux/edit.png)

This verifies the demonstrated flows, not every downstream application's
accessibility or usability. New exports require the Changesets/npm release
before downstream imports.

The final reading-value regressions retain custom components' boolean props and detect empty intrinsic text wrappers. Field identifies controls through internal metadata without importing their implementations. A bundled Input/Field entry contains no Radix checkbox or Lucide glyph code (eight retained modules; 9,655 gzip bytes in the local external-React probe).
