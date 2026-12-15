---
"@lykomi/web-ui": patch
---

DataTable: the trailing spacer exists only where the columns leave room. When the columns fill the pane (a growing column, the legacy fill, or a table wider than the pane), the last column is the table's edge and its resize target stays inside it. Before, a default `spacer` table whose columns filled the pane kept a zero-width spacer, so the last resize target stuck out 5 px and the pane scrolled sideways with a "Scroll to see more columns" hint.
