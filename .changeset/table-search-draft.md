---
"@lykomi/web-ui": patch
---

The table search box keeps every character typed when the list's state lives in the URL. It used to show the table's search text directly, and a router that applies the URL change a render later put the old text back after each keystroke, so fast typing kept only the last character. The box now holds what was typed and takes the table's text only when something else changes it (Reset, the back button, an agent tool). `useDataTable` also reports a change back to a value its host has not caught up with yet, instead of treating it as no change.
