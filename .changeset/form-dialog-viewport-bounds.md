---
"@lykomi/web-ui": patch
---

Keep dialogs inside the viewport. `DialogContent` is bounded by the window height and scrolls inside its frame. `FormDialog` scrolls only its body, so the title and actions stay visible with long content, such as a long access list, on small windows too.
