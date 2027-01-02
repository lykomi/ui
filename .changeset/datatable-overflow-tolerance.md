---
"@lykomi/web-ui": patch
---

`DataTableOverflow` no longer offers column navigation for a table that is only a couple of px wider than its pane. Overflow narrower than a cell's inline padding (8 px) is ignored at both edges, in either text direction, so rounding and border width no longer show a "Next columns" button that scrolls nowhere.
